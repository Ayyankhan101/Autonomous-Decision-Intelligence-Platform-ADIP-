"""Laya on AWS Lambda: questions about one case in, answers out.

It runs the ONNX file that `convert.py` made, with the prompt code of the `laya-mlx` package, so the
same text reaches the model as on a Mac. The result has the form of `laya_mlx`'s `predict`.

Only the JevCity server may start this function (AWS checks the signature before it runs). It keeps
nothing: no case is stored or logged here.
"""
import json
import os
import time
from pathlib import Path

import numpy as np
import onnxruntime

from laya_text.common import (  # two files of laya-mlx, copied by the Dockerfile
    QTYPES, build_sequence, clamp_temperature, confidence_from_probs, temp_bucket,
)
from laya_text.tokenizer import Tokenizer

FOLDER = Path(__file__).resolve().parent / "model"
CONFIG = json.loads((FOLDER / "rl_agent_config.json").read_text())
SERVED_BY = {
    "checkpoint": json.loads((FOLDER / "source.json").read_text())["checkpoint"],
    "runtime": f"onnxruntime {onnxruntime.__version__} int8",
    "device": "aws-lambda-cpu",
}
loaded = {}


def load():
    """The model needs seconds to load. Lambda keeps it in memory for the next requests."""
    if not loaded:
        options = onnxruntime.SessionOptions()
        options.intra_op_num_threads = len(os.sched_getaffinity(0))
        loaded["tokenizer"] = Tokenizer(FOLDER / "tokenizer")
        loaded["session"] = onnxruntime.InferenceSession(
            str(FOLDER / "laya.onnx"), options, providers=["CPUExecutionProvider"])
    return loaded["tokenizer"], loaded["session"]


def answer(state: str, questions: dict) -> dict:
    tokenizer, session = load()
    items = []
    for question in questions.values():
        internal = {"t": question["type"], "ins": question["instructions"], "crit": question.get("criteria")}
        items.append(build_sequence(
            tokenizer, state, internal, CONFIG.get("max_len", 512), CONFIG.get("head_max_len", 192)))
    length, options = max(len(ids) for ids, _ in items), max(len(places) for _, places in items)
    tokens = np.full((len(items), length), tokenizer.pad_token_id, dtype=np.int64)
    mask = np.zeros((len(items), length), dtype=bool)
    markers = np.zeros((len(items), options), dtype=np.int64)
    for row, (ids, places) in enumerate(items):
        tokens[row, :len(ids)], mask[row, :len(ids)] = ids, True
        markers[row, :len(places)] = places
    kinds = np.array([QTYPES[question["type"]] for question in questions.values()], dtype=np.int64)
    logits = session.run(
        ["logits"], {"input_ids": tokens, "attention_mask": mask, "marker_pos": markers, "qtype": kinds})[0]
    if not np.isfinite(logits).all():
        raise FloatingPointError("the model gave a value that is not a number")

    answers = {}
    for row, (name, question) in enumerate(questions.items()):
        count, kind = len(items[row][1]), int(kinds[row])
        fitted = CONFIG.get("temperature_by_options", {}).get(
            temp_bucket(kind, count), CONFIG.get("temperature", [1.0, 1.0, 1.0])[kind])
        z = logits[row, :count] / clamp_temperature(fitted)
        p = np.exp(z - z.max())
        p /= p.sum()
        if question["type"] == "choice":
            labels = list(question["criteria"])
            answers[name] = {
                "type": "choice", "choice": labels[int(p.argmax())],
                "confidence": round(confidence_from_probs(p, count), 4),
                "probabilities": {label: round(float(v), 4) for label, v in zip(labels, p)},
            }
        else:
            yes = float(p[1])
            answers[name] = {"type": "noul", "noul": round(yes, 4), "confidence": round(max(yes, 1 - yes), 4)}
    return answers


def handler(event, _context):
    began = time.perf_counter()
    if "warm" in event:  # the server asks for this before it needs an answer
        load()
        # Several of these at once must reach as many copies, so each one keeps its copy busy for a moment.
        time.sleep(min(float(event["warm"]), 2))
        return {"served_by": SERVED_BY, "ready": True}
    answers = answer(event["state"], event["questions"])
    return {"served_by": SERVED_BY, "answers": answers, "ms": round((time.perf_counter() - began) * 1000)}
