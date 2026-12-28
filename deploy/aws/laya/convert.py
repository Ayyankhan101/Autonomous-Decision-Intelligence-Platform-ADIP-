#!/usr/bin/env python3
"""Turn a Laya checkpoint for Apple computers (MLX) into an ONNX file with 8-bit weights for AWS Lambda.

The network is the one of `laya_mlx/model.py`, written again in PyTorch with the same parameter names,
because PyTorch can write ONNX files. `evals/run_jevcity_eval.py --served` scores the result where it runs.

Usage: python deploy/aws/laya/convert.py <checkpoint folder> <output folder>
Needs torch, onnx, onnxruntime, onnx-ir, safetensors.
"""
from __future__ import annotations

import json
import math
import shutil
import sys
import tempfile
from pathlib import Path

import onnx
import torch
import torch.nn.functional as F
from onnxruntime.quantization.matmul_nbits_quantizer import DefaultWeightOnlyQuantConfig, MatMulNBitsQuantizer
from safetensors.torch import load_file
from torch import nn


def rotate(x: torch.Tensor, angles: torch.Tensor) -> torch.Tensor:
    """Rotary positions, on the two halves of each head."""
    first, second = x.chunk(2, dim=-1)
    cos, sin = angles.cos(), angles.sin()
    return torch.cat([first * cos - second * sin, first * sin + second * cos], dim=-1)


def attend(q, k, v, mask):
    scores = q @ k.transpose(-1, -2) / math.sqrt(q.shape[-1])
    return scores.masked_fill(~mask, -1e9).softmax(dim=-1) @ v


class Attention(nn.Module):
    def __init__(self, dims: int, heads: int, names: tuple[str, str], bias: bool):
        super().__init__()
        self.heads, self.names = heads, names
        setattr(self, names[0], nn.Linear(dims, 3 * dims, bias=bias))
        setattr(self, names[1], nn.Linear(dims, dims, bias=bias))

    def forward(self, x, mask, angles=None):
        n, length, dims = x.shape
        qkv = getattr(self, self.names[0])(x).reshape(n, length, 3, self.heads, dims // self.heads)
        q, k, v = (part.transpose(1, 2) for part in qkv.unbind(dim=2))
        if angles is not None:
            q, k = rotate(q, angles), rotate(k, angles)
        return getattr(self, self.names[1])(attend(q, k, v, mask).transpose(1, 2).reshape(n, length, dims))


class Gated(nn.Module):
    def __init__(self, dims: int, inner: int):
        super().__init__()
        self.Wi, self.Wo = nn.Linear(dims, 2 * inner, bias=False), nn.Linear(inner, dims, bias=False)

    def forward(self, x):
        value, gate = self.Wi(x).chunk(2, dim=-1)
        return self.Wo(F.gelu(value) * gate)


class EncoderLayer(nn.Module):
    def __init__(self, cfg: dict, index: int):
        super().__init__()
        dims, eps = cfg["hidden_size"], cfg["norm_eps"]
        self.kind = cfg["layer_types"][index]
        self.attn_norm = nn.LayerNorm(dims, eps=eps, bias=False) if index else nn.Identity()
        self.attn = Attention(dims, cfg["num_attention_heads"], ("Wqkv", "Wo"), bias=False)
        self.mlp_norm = nn.LayerNorm(dims, eps=eps, bias=False)
        self.mlp = Gated(dims, cfg["intermediate_size"])

    def forward(self, x, mask, angles):
        x = x + self.attn(self.attn_norm(x), mask, angles)
        return x + self.mlp(self.mlp_norm(x))


class HeadLayer(nn.Module):
    def __init__(self, dims: int):
        super().__init__()
        self.self_attn = Attention(dims, max(1, dims // 64), ("in_proj", "out_proj"), bias=True)
        self.norm1, self.norm2 = nn.LayerNorm(dims), nn.LayerNorm(dims)
        self.linear1, self.linear2 = nn.Linear(dims, 4 * dims), nn.Linear(4 * dims, dims)

    def forward(self, x, mask):
        x = x + self.self_attn(self.norm1(x), mask)
        return x + self.linear2(F.relu(self.linear1(self.norm2(x))))


class Laya(nn.Module):
    """From the tokens and the places of the options to one number for each option."""

    def __init__(self, cfg: dict, head_layers: int):
        super().__init__()
        for name in ("attention_bias", "mlp_bias", "norm_bias"):
            if cfg.get(name):
                raise ValueError(f"not supported: {name}")
        dims = cfg["hidden_size"]
        self.window = cfg["local_attention"] // 2
        self.encoder = nn.Module()
        self.encoder.embeddings = nn.Module()
        self.encoder.embeddings.tok_embeddings = nn.Embedding(cfg["vocab_size"], dims)
        self.encoder.embeddings.norm = nn.LayerNorm(dims, eps=cfg["norm_eps"], bias=False)
        self.encoder.layers = nn.ModuleList(EncoderLayer(cfg, i) for i in range(cfg["num_hidden_layers"]))
        self.encoder.final_norm = nn.LayerNorm(dims, eps=cfg["norm_eps"], bias=False)
        self.head = nn.Module()
        self.head.layers = nn.ModuleList(HeadLayer(dims) for _ in range(head_layers))
        self.type_emb = nn.Embedding(3, dims)
        self.scorer = nn.Module()
        self.scorer.layers = nn.Sequential(nn.LayerNorm(dims), nn.Linear(dims, dims), nn.GELU(), nn.Linear(dims, 1))
        half = dims // cfg["num_attention_heads"] // 2
        for kind, params in cfg["rope_parameters"].items():
            steps = params["rope_theta"] ** (-torch.arange(half, dtype=torch.float32) / half)
            self.register_buffer(f"steps_{kind}", steps, persistent=False)

    def forward(self, input_ids, attention_mask, marker_pos, qtype):
        places = torch.arange(input_ids.shape[1], device=input_ids.device)
        full = attention_mask[:, None, None, :]
        near = (places[:, None] - places[None, :]).abs() <= self.window
        # A row that is only padding sees every real token, so that no row is empty.
        masks = {
            "full_attention": full,
            "sliding_attention": (near[None, None] | ~attention_mask[:, None, :, None]) & full,
        }
        x = self.encoder.embeddings.norm(self.encoder.embeddings.tok_embeddings(input_ids))
        for layer in self.encoder.layers:
            angles = places[:, None].float() * getattr(self, f"steps_{layer.kind}")[None, :]
            x = layer(x, masks[layer.kind], angles)
        x = self.encoder.final_norm(x) + self.type_emb(qtype)[:, None, :]
        for layer in self.head.layers:
            x = layer(x, full)
        markers = x.gather(1, marker_pos[:, :, None].expand(-1, -1, x.shape[-1]))
        return self.scorer.layers(markers).squeeze(-1)


def main() -> int:
    source, out = Path(sys.argv[1]).expanduser(), Path(sys.argv[2]).expanduser()
    cfg = json.loads((source / "encoder/config.json").read_text())
    agent = json.loads((source / "rl_agent_config.json").read_text())
    model = Laya(cfg, agent["head_layers"]).eval()
    weights = {
        name: value.float() for name, value in load_file(source / "model.safetensors").items()
        if not name.startswith("act_head.") and name != "temperature"  # the app does not use the action
    }
    model.load_state_dict(weights, strict=True)
    del weights
    out.mkdir(parents=True, exist_ok=True)
    ids = torch.randint(5, 1000, (3, 48))
    mask = torch.ones(3, 48, dtype=torch.bool)
    mask[1, 40:] = False
    with tempfile.TemporaryDirectory(dir=out.parent) as folder:
        plain = Path(folder) / "laya.onnx"
        with torch.no_grad():
            torch.onnx.export(
                model, (ids, mask, torch.tensor([[3, 9, 14, 20, 25]] * 3), torch.tensor([0, 2, 0])), str(plain),
                input_names=["input_ids", "attention_mask", "marker_pos", "qtype"], output_names=["logits"],
                dynamic_axes={
                    "input_ids": {0: "n", 1: "length"}, "attention_mask": {0: "n", 1: "length"},
                    "marker_pos": {0: "n", 1: "options"}, "qtype": {0: "n"}, "logits": {0: "n", 1: "options"},
                },
                opset_version=17, dynamo=False,
            )
        del model
        # 8-bit weights with a scale for each block of 128, and 8-bit sums (accuracy level 4). The usual
        # `quantize_dynamic` has one scale for a whole input: it is faster, but on 28 of the fixtures it lost
        # 14 points of the priority accuracy and 32 of the unit type. This way lost nothing there.
        config = DefaultWeightOnlyQuantConfig(block_size=128, is_symmetric=True, accuracy_level=4, bits=8)
        smaller = MatMulNBitsQuantizer(onnx.load(plain), bits=8, algo_config=config)
        smaller.process()
        smaller.model.save_model_to_file(str(out / "laya.onnx"), False)
    shutil.copytree(source / "tokenizer", out / "tokenizer", dirs_exist_ok=True)
    shutil.copyfile(source / "rl_agent_config.json", out / "rl_agent_config.json")
    # The name that every decision record will carry. A folder of `evals/finetune_laya.py` has the notes of
    # its training; the original one is a folder of the Hugging Face cache, named after its revision.
    name = f"aac6fef/laya-typed-decisions-mlx@{source.name[:8]}"
    if (source / "training.json").exists():
        training = json.loads((source / "training.json").read_text())
        name = f"{source.name}, fine-tuned from {training['base']}@{training['base_revision'][:8]}"
    (out / "source.json").write_text(json.dumps({"checkpoint": name}) + "\n")
    print(f"{out / 'laya.onnx'}: {(out / 'laya.onnx').stat().st_size / 1e6:.0f} MB")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
