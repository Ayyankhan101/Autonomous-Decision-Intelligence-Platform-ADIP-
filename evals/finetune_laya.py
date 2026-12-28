#!/usr/bin/env python3
"""Fine-tune the Laya checkpoint on policy-labelled JevCity cases, on an Apple GPU.

The last encoder layers and the decision heads learn; the rest stays as it was published. The frozen
layers run once, and their output waits on disk, so the training fits in 16 GB of memory. The labels
are the decisions of the JevCity policy (`gen_finetune_data.py`), so the result agrees with the policy
more often. It is not proof of anything about real incidents.

One temperature per kind of question is then fitted on the calibration split. The test splits are read
only by `run_jevcity_eval.py --checkpoint`, after the training.

Usage: uv run python evals/finetune_laya.py --out ~/.jevcity/laya-ft-v1
"""
from __future__ import annotations

import argparse
import json
import random
import shutil
import sys
import tempfile
import time
from pathlib import Path

import mlx.core as mx
import mlx.nn as nn
import mlx.optimizers as optim
import numpy as np
from mlx.utils import tree_flatten, tree_map

REPO_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO_ROOT))

import laya_mlx as laya  # noqa: E402
from laya_mlx.agent import collate_items  # noqa: E402
from laya_mlx.common import TEMP_MAX, TEMP_MIN, temp_bucket  # noqa: E402
from laya_mlx.model import attention_masks  # noqa: E402

from jevcity.decision_engine.laya_adapter.normalize import CHECKPOINT, CHECKPOINT_REVISION  # noqa: E402
from jevcity.decision_engine.laya_adapter.questions import QUESTIONS  # noqa: E402
from jevcity.decision_engine.laya_adapter.state_text import render_state  # noqa: E402
from jevcity.schemas import LayaState  # noqa: E402

DATA = REPO_ROOT / "datasets/jevcity/laya-finetune-v1"
QUESTIONS_JSON = {k: v.model_dump(mode="json") for k, v in QUESTIONS.items()}


def items_of(agent, path: Path) -> list[dict]:
    """One item for each case and question: the tokens, the option places and the right option."""
    items = []
    for line in path.read_text().splitlines():
        row = json.loads(line)
        prepared, _ = agent.prepare(render_state(LayaState.model_validate(row["state"])), QUESTIONS_JSON)
        for (name, question), item in zip(QUESTIONS.items(), prepared):
            wanted = row["expected"][name]
            # The library puts "false" first for a yes-or-no question.
            item["label"] = int(wanted) if question.type == "noul" else list(question.criteria).index(wanted)
            items.append(item)
    return items


class Learner(nn.Module):
    """The part of the model that learns. It starts from the output of the frozen layers."""

    def __init__(self, model, layers: int):
        super().__init__()
        self.layers = model.encoder.layers[-layers:]
        self.final_norm = model.encoder.final_norm
        self.head, self.type_emb, self.scorer = model.head, model.type_emb, model.scorer
        self._window = model.encoder.config.local_attention

    def __call__(self, x, attention_mask, marker_pos, marker_mask, qtype):
        masks = attention_masks(attention_mask, self._window)
        for layer in self.layers:
            x = layer(x, masks[layer.attention_type])
        # From here on the same steps as `DecisionModel` in the library, without its action head.
        x = self.final_norm(x) + self.type_emb(qtype)[:, None, :]
        x = self.head(x, attention_mask[:, None, None, :].astype(mx.bool_))
        markers = x[mx.arange(x.shape[0])[:, None], mx.maximum(marker_pos, 0)]
        return mx.where(marker_mask, self.scorer(markers).squeeze(-1).astype(mx.float32), -1e4)


def store_frozen(agent, items: list[dict], layers: int, path: Path) -> None:
    """Run the frozen layers once for every item. Each item remembers where its output is in the file."""
    encoder, start = agent.model.encoder, 0
    for item in items:
        item["start"], start = start, start + len(item["ids"])
    store = np.memmap(path, dtype=np.float16, mode="w+", shape=(start, encoder.config.hidden_size))
    for chunk in batches(items, 8):
        batch = collate_items(chunk, agent.tok.pad_token_id)
        mask = mx.array(batch["attention_mask"])
        x = encoder.embeddings(mx.array(batch["input_ids"]))
        masks = attention_masks(mask, encoder.config.local_attention)
        for layer in encoder.layers[:-layers]:
            x = layer(x, masks[layer.attention_type])
        for item, row in zip(chunk, np.asarray(x.astype(mx.float16))):
            store[item["start"]:item["start"] + len(item["ids"])] = row[:len(item["ids"])]
    store.flush()
    for item in items:
        item["store"] = store


def batches(items: list[dict], size: int, rng: random.Random | None = None):
    order = sorted(range(len(items)), key=lambda i: len(items[i]["ids"]) + (rng.random() * 40 if rng else 0))
    groups = [order[i:i + size] for i in range(0, len(order), size)]
    if rng:
        rng.shuffle(groups)
    for group in groups:
        yield [items[i] for i in group]


def tensors(chunk: list[dict]):
    batch = collate_items(chunk, 0, pad_to_multiple=32, max_length=1024)
    x = np.zeros((*batch.pop("input_ids").shape, chunk[0]["store"].shape[1]), dtype=np.float32)
    for i, item in enumerate(chunk):
        x[i, :len(item["ids"])] = item["store"][item["start"]:item["start"] + len(item["ids"])]
    inputs = {k: mx.array(v) for k, v in batch.items()}
    return {"x": mx.array(x), **inputs}, mx.array([item["label"] for item in chunk])


def logits_of(learner, items: list[dict]) -> list[np.ndarray]:
    found = {}
    for chunk in batches(items, 8):
        for item, row in zip(chunk, np.asarray(learner(**tensors(chunk)[0]))):
            found[id(item)] = row[:len(item["markers"])]
    return [found[id(item)] for item in items]


def negative_log_likelihood(logits: list[np.ndarray], labels: list[int], temperature: float) -> float:
    total = 0.0
    for z, label in zip(logits, labels):
        z = z / temperature
        total -= z[label] - z.max() - np.log(np.exp(z - z.max()).sum())
    return total / len(labels)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--layers", type=int, default=6, help="encoder layers that learn, counted from the end")
    ap.add_argument("--epochs", type=int, default=3)
    ap.add_argument("--batch-size", type=int, default=8)
    ap.add_argument("--lr", type=float, default=3e-5)
    ap.add_argument("--seed", type=int, default=7)
    ap.add_argument("--limit", type=int, default=0, help="use only the first N cases, for a quick trial")
    args = ap.parse_args()
    args.out = args.out.expanduser()

    mx.set_cache_limit(512 * 1024 * 1024)
    agent = laya.load(CHECKPOINT, revision=CHECKPOINT_REVISION, dtype="float16", batch_size=8)
    train = items_of(agent, DATA / "train.jsonl")[:args.limit * 3 or None]
    held = items_of(agent, DATA / "calibration.jsonl")
    print("items:", len(train), "longest:", max(len(i["ids"]) for i in train), flush=True)
    folder = tempfile.TemporaryDirectory(prefix="laya-ft-")
    began = time.time()
    store_frozen(agent, train, args.layers, Path(folder.name) / "train.bin")
    store_frozen(agent, held, args.layers, Path(folder.name) / "held.bin")
    print(f"frozen layers done in {time.time() - began:.0f}s", flush=True)

    learner, model_dir, config = Learner(agent.model, args.layers), agent.model_dir, dict(agent.cfg)
    first = len(agent.model.encoder.layers) - args.layers
    del agent  # the frozen layers are not needed in memory any more
    mx.clear_cache()
    learner.update(tree_map(lambda p: p.astype(mx.float32), learner.parameters()))
    print("learning parameters:", sum(v.size for _, v in tree_flatten(learner.trainable_parameters())), flush=True)

    steps = args.epochs * -(-len(train) // args.batch_size)
    warm = max(1, steps // 20)
    schedule = optim.join_schedules(
        [optim.linear_schedule(0.0, args.lr, warm), optim.linear_schedule(args.lr, args.lr / 20, steps - warm)], [warm])
    optimizer = optim.AdamW(learning_rate=schedule, weight_decay=0.01)

    def loss_of(learner, inputs, labels):
        return nn.losses.cross_entropy(learner(**inputs), labels, reduction="mean")

    step_of = nn.value_and_grad(learner, loss_of)
    rng = random.Random(args.seed)
    done, running, started = 0, [], time.time()
    for epoch in range(args.epochs):
        for chunk in batches(train, args.batch_size, rng):
            inputs, labels = tensors(chunk)
            loss, grads = step_of(learner, inputs, labels)
            grads, _ = optim.clip_grad_norm(grads, 1.0)
            optimizer.update(learner, grads)
            mx.eval(learner.parameters(), optimizer.state, loss)
            running.append(loss.item())
            done += 1
            if done % 25 == 0:
                print(f"step {done}/{steps} loss {np.mean(running[-25:]):.4f} {time.time() - started:.0f}s", flush=True)
        held_logits = logits_of(learner, held)
        right = [int(z.argmax()) == item["label"] for z, item in zip(held_logits, held)]
        print(f"epoch {epoch + 1}: calibration split accuracy "
              f"{[round(float(np.mean(right[i::3])), 4) for i in range(3)]}", flush=True)

    by_options = dict(config.get("temperature_by_options", {}))
    grid = [float(t) for t in np.exp(np.linspace(np.log(TEMP_MIN), np.log(TEMP_MAX), 200))]
    for bucket in sorted({temp_bucket(item["qtype"], len(item["markers"])) for item in held}):
        rows = [i for i, item in enumerate(held) if temp_bucket(item["qtype"], len(item["markers"])) == bucket]
        logits, labels = [held_logits[i] for i in rows], [held[i]["label"] for i in rows]
        best = min(grid, key=lambda t: negative_log_likelihood(logits, labels, t))
        by_options[bucket] = round(best, 4)
        print(f"temperature {bucket}: {best:.3f}", flush=True)
    config["temperature_by_options"] = by_options

    args.out.mkdir(parents=True, exist_ok=True)
    for name in ("encoder", "tokenizer"):
        shutil.copytree(model_dir / name, args.out / name, dirs_exist_ok=True)
    (args.out / "rl_agent_config.json").write_text(json.dumps(config, indent=2) + "\n")
    weights = mx.load(str(model_dir / "model.safetensors"))
    for name, value in tree_flatten(learner.parameters()):
        if name.startswith("layers."):
            _, number, rest = name.split(".", 2)
            name = f"encoder.layers.{first + int(number)}.{rest}"
        elif name.startswith("final_norm."):
            name = f"encoder.{name}"
        if name not in weights:
            raise KeyError(name)
        weights[name] = value.astype(weights[name].dtype)
    mx.save_safetensors(str(args.out / "model.safetensors"), weights)
    (args.out / "training.json").write_text(json.dumps({
        "base": CHECKPOINT, "base_revision": CHECKPOINT_REVISION, "cases": len(train) // 3,
        "encoder_layers": args.layers, "epochs": args.epochs, "batch_size": args.batch_size, "lr": args.lr,
        "seed": args.seed, "seconds": round(time.time() - started), "last_loss": round(float(np.mean(running[-50:])), 4),
        "temperature_by_options": by_options,
    }, indent=2) + "\n")
    print("saved", args.out)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
