from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import subprocess
from pathlib import Path

import numpy as np

from evals.jevcity_dataset import _check_labels
from jevcity.decision_engine.laya_adapter.questions import QUESTIONS
from jevcity.decision_engine.laya_adapter.state_text import render_state
from jevcity.schemas import LayaState
from tools.gen_jevcity_fixtures import SESSIONS

ROOT = Path(__file__).resolve().parents[1]
FROZEN = ROOT / "fixtures/jevcity_decisions.jsonl"
BASE = "aac6fef/laya-mlx"
REVISION = "20aed815fc6acde75733882e7ec0e3f28aeb9717"
SPLITS = ("train", "validation", "calibration")
EPOCHS = 24
LEARNING_RATE = 0.0001
BATCH_SIZE = 36
SEED = 1200


def digest(path: Path) -> str:
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def read_rows(path: Path) -> list[dict]:
    return [json.loads(line) for line in path.read_text().splitlines() if line.strip()]


def validate_splits(paths: dict[str, Path], frozen: Path) -> dict[str, list[dict]]:
    groups = {f"sim-{session}-{scenario}": "C4" for session, scenario in SESSIONS}
    frozen_states = {render_state(LayaState.model_validate(row["state"])) for row in read_rows(frozen)}
    record_ids: set[str] = set()
    by_split: dict[str, dict[str, dict]] = {}
    collided: set[str] = set(frozen_states)
    owners: dict[str, str] = {}
    for split in SPLITS:
        rows = read_rows(paths[split])
        unique: dict[str, dict] = {}
        for row in rows:
            group, record_id = row["source_group"], row["record_id"]
            if not group.startswith("sim-") or not record_id.startswith(group + "-"):
                raise ValueError(f"Missing simulator session provenance: {record_id}")
            if group in groups and groups[group] != split:
                raise ValueError(f"Simulator session {group} overlaps {split} and {groups[group]}")
            groups[group] = split
            state_text = render_state(LayaState.model_validate(row["state"]))
            if record_id in record_ids:
                raise ValueError(f"Duplicate record ID: {record_id}")
            _check_labels(row["expected"], record_id)
            record_ids.add(record_id)
            previous = unique.get(state_text)
            if owners.setdefault(state_text, split) != split or (
                previous is not None and previous["expected"] != row["expected"]
            ):
                collided.add(state_text)
            unique.setdefault(state_text, row)
        by_split[split] = unique
    datasets = {
        split: [row for state, row in rows.items() if state not in collided]
        for split, rows in by_split.items()
    }
    for split, rows in datasets.items():
        if not rows:
            raise ValueError(f"No isolated examples remain in {split}")
    return datasets


def run(data_dir: Path, output: Path) -> None:
    if output.exists():
        raise FileExistsError(output)
    os.environ["HF_HUB_OFFLINE"] = "1"
    os.environ["HF_HUB_DISABLE_IMPLICIT_TOKEN"] = "1"
    paths = {split: data_dir / f"{split}.jsonl" for split in SPLITS}
    datasets = validate_splits(paths, FROZEN)
    print("Verified split sizes:", {key: len(rows) for key, rows in datasets.items()}, flush=True)

    import laya_mlx
    import mlx.core as mx
    import mlx.nn as nn
    import mlx.optimizers as optim
    from laya_mlx.agent import collate_items
    from laya_mlx.common import TEMP_MAX, TEMP_MIN, temp_bucket
    from laya_mlx.model import sanitize_weights
    from mlx.utils import tree_flatten

    agent = laya_mlx.load(BASE, revision=REVISION, dtype="float16", batch_size=8)
    model = agent.model
    scorer = model.scorer
    questions = {key: question.model_dump(mode="json") for key, question in QUESTIONS.items()}

    def prepare(rows):
        items, targets, buckets = [], [], []
        for row in rows:
            state = render_state(LayaState.model_validate(row["state"]))
            prepared, _ = agent.prepare(state, questions)
            for key, item in zip(QUESTIONS, prepared, strict=True):
                question = QUESTIONS[key]
                label = row["expected"][key]
                targets.append(int(label) if question.type == "noul" else list(question.criteria).index(label))
                buckets.append(temp_bucket(item["qtype"], len(item["markers"])))
            items.extend(prepared)
        features, masks = [], []
        max_options = max(len(item["markers"]) for item in items)
        for start in range(0, len(items), 8):
            batch = collate_items(items[start:start + 8], agent.tok.pad_token_id)
            with mx.stream(agent.device):
                ids, mask, positions, marker_mask, qtype = (
                    mx.array(batch[key]) for key in (
                        "input_ids", "attention_mask", "marker_pos", "marker_mask", "qtype",
                    )
                )
                hidden = model.encoder(ids, mask) + model.type_emb(qtype)[:, None, :]
                hidden = model.head(hidden, mask[:, None, None, :])
                markers = hidden[mx.arange(hidden.shape[0])[:, None], mx.maximum(positions, 0)]
                if start == 0:
                    original, _ = agent.forward(batch)
                    candidate = mx.where(marker_mask, scorer(markers).squeeze(-1).astype(mx.float32), -1e4)
                    if not bool(mx.allclose(candidate, original)):
                        raise ValueError("Cached scorer features do not reproduce native logits")
                padding = max_options - markers.shape[1]
                features.append(mx.pad(markers, ((0, 0), (0, padding), (0, 0))))
                masks.append(mx.pad(marker_mask, ((0, 0), (0, padding))))
                mx.eval(features[-1], masks[-1])
        prepared = (mx.concatenate(features), mx.concatenate(masks), mx.array(targets))
        mx.eval(*prepared)
        return prepared, np.array(buckets)

    train, _ = prepare(datasets["train"])
    print("Cached train features", flush=True)
    validation, _ = prepare(datasets["validation"])
    print("Cached validation features", flush=True)
    calibration, buckets = prepare(datasets["calibration"])
    print("Cached calibration features", flush=True)

    def logits(head, features, mask):
        dtype = head.layers[1].weight.dtype
        return mx.where(mask, head(features.astype(dtype)).squeeze(-1).astype(mx.float32), -1e4)

    def loss(head, features, mask, target):
        return nn.losses.cross_entropy(logits(head, features, mask), target, reduction="mean")

    def metrics(head, split):
        features, mask, target = split
        scores = logits(head, features, mask)
        accuracy = (scores.argmax(axis=-1) == target).mean().item()
        nll = nn.losses.cross_entropy(scores, target, reduction="mean").item()
        if not np.isfinite(nll):
            raise ValueError("Non-finite scorer loss")
        return {"accuracy": accuracy, "nll": nll}

    before = metrics(scorer, validation)
    scorer.set_dtype(mx.float32)
    step = nn.value_and_grad(scorer, loss)
    optimizer = optim.AdamW(learning_rate=LEARNING_RATE, weight_decay=0.01)
    rng = np.random.default_rng(SEED)
    history = []
    best_key = (-1.0, float("-inf"))
    best_weights = []
    for epoch in range(1, EPOCHS + 1):
        order = rng.permutation(train[2].shape[0])
        for start in range(0, len(order), BATCH_SIZE):
            indices = mx.array(order[start:start + BATCH_SIZE])
            _, grads = step(scorer, *(part[indices] for part in train))
            optimizer.update(scorer, grads)
            mx.eval(scorer.parameters(), optimizer.state)
        current = metrics(scorer, validation)
        history.append({"epoch": epoch, **current})
        key = (current["accuracy"], -current["nll"])
        if key > best_key:
            best_key = key
            best_weights = [(name, value.astype(mx.float16)) for name, value in tree_flatten(scorer.parameters())]
            mx.eval(*(value for _, value in best_weights))
            best_epoch = epoch
        print(f"Epoch {epoch}: validation accuracy={current['accuracy']:.4f}", flush=True)
    scorer.set_dtype(mx.float16)
    scorer.load_weights(best_weights)
    after = metrics(scorer, validation)
    features, mask, target = calibration
    scores = logits(scorer, features, mask)
    temperature_grid = mx.array(np.geomspace(TEMP_MIN, TEMP_MAX, 81), dtype=mx.float32)
    temperatures = {}
    for bucket in np.unique(buckets):
        selection = mx.array(np.flatnonzero(buckets == bucket))
        values = scores[selection]
        labels = target[selection]
        scaled = values[None, :, :] / temperature_grid[:, None, None]
        losses = mx.logsumexp(scaled, axis=-1) - mx.take_along_axis(scaled, labels[None, :, None], axis=-1).squeeze(-1)
        temperatures[str(bucket)] = temperature_grid[losses.mean(axis=1).argmin()].item()

    output.mkdir(mode=0o700)
    base_weights = agent.model_dir / "model.safetensors"
    weights = sanitize_weights(mx.load(str(base_weights)))
    updated = {f"scorer.{key}": value for key, value in best_weights}
    if set(updated) != {key for key in weights if key.startswith("scorer.")}:
        raise ValueError("Saved scorer tensors do not match the base checkpoint layout")
    if all(bool(mx.array_equal(weights[key], value)) for key, value in updated.items()):
        raise ValueError("Training did not change scorer weights")
    weights.update(updated)
    trained_weights = output / "model.safetensors"
    mx.save_safetensors(str(trained_weights), weights)
    for folder in ("encoder", "tokenizer"):
        shutil.copytree(agent.model_dir / folder, output / folder)
    shutil.copy2(agent.model_dir / "mlx_config.json", output / "mlx_config.json")
    config = {**agent.cfg, "temperature_by_options": {**agent.cfg.get("temperature_by_options", {}), **temperatures}}
    (output / "rl_agent_config.json").write_text(json.dumps(config, indent=2) + "\n")
    manifest = {
        "schema": "jevcity.laya.scorer-finetune.v1",
        "base": BASE, "base_revision": REVISION, "base_weights_sha256": digest(base_weights),
        "weights_sha256": digest(trained_weights), "updated_tensors": sorted(updated),
        "trainer_commit": subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip(),
        "trainer_sha256": digest(Path(__file__)),
        "frozen_fixture_sha256": digest(FROZEN),
        "data": {
            key: {"file": str(path), "sha256": digest(path), "n": len(datasets[key]),
                  "groups": sorted({row["source_group"] for row in datasets[key]}),
                  "included_ids_sha256": hashlib.sha256("\n".join(
                      row["record_id"] for row in datasets[key]
                  ).encode()).hexdigest()}
            for key, path in paths.items()
        },
        "label_provenance": "jevcity_policy_generated",
        "deduplication": "Remove exact C4 and cross-split inputs, collapse agreeing repeats, drop conflicts",
        "seed": SEED, "epochs": EPOCHS, "batch_size": BATCH_SIZE, "learning_rate": LEARNING_RATE,
        "selected_epoch": best_epoch, "validation_before": before, "validation_after": after,
        "validation_history": history, "calibration_temperature_by_options": temperatures,
    }
    (output / "training_manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
    print(json.dumps({"checkpoint": str(output), "selected_epoch": best_epoch, "validation": after}), flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--data-dir", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    run(args.data_dir.resolve(), args.output.resolve())
