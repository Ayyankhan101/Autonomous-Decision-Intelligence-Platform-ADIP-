#!/usr/bin/env python3
from __future__ import annotations

import argparse
import hashlib
import json
import math
import statistics
import sys
import time
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO_ROOT))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from evals.jevcity_dataset import load_manifest  # noqa: E402
from evals.run_jevcity_eval import (  # noqa: E402
    ACC_GATE,
    CHECKPOINT,
    CHECKPOINT_REVISION,
    DTYPE,
    ECE_GATE,
    QUESTION_KEYS,
    questions_for_variant,
)
from jevcity.decision_engine.laya_adapter.normalize import normalize, to_raw  # noqa: E402
from jevcity.decision_engine.laya_adapter.state_text import render_state  # noqa: E402
from jevcity.schemas import ChoiceAnswer, LayaRequest, LayaState, NoulAnswer  # noqa: E402
from run_eval import ece  # noqa: E402

Example = tuple[dict[str, float], str, str]
Observation = dict[str, Example] | None
# The first fit (2026-12-08) used (0.25 ... 4.0) and landed on both edges, so the grid is wider now.
TEMPERATURES = (0.1, 0.15, 0.25, 0.35, 0.5, 0.7, 1.0, 1.5, 2.0, 3.0, 4.0, 6.0, 8.0, 12.0)
EPSILON = 1e-12


def scale(probabilities: dict[str, float], temperature: float) -> dict[str, float]:
    if temperature <= 0 or not probabilities:
        raise ValueError("temperature must be positive and probabilities nonempty")
    weights = {key: max(EPSILON, value) ** (1.0 / temperature)
               for key, value in probabilities.items()}
    total = sum(weights.values())
    return {key: value / total for key, value in weights.items()}


def fit_temperature(examples: list[Example]) -> float:
    if not examples:
        raise ValueError("cannot fit temperature without valid predictions")
    return min(
        TEMPERATURES,
        key=lambda temperature: statistics.fmean(
            -math.log(max(EPSILON, scale(probabilities, temperature).get(expected, 0.0)))
            for probabilities, expected, _ in examples
        ),
    )


def summarize(observations: list[Observation], temperatures: dict[str, float]) -> dict:
    if not observations:
        raise ValueError("cannot score an empty dataset")
    per_question = {}
    pooled_conf: list[float] = []
    pooled_ok: list[bool] = []
    pooled_nll: list[float] = []
    for key in QUESTION_KEYS:
        conf = []
        correct = []
        nll = []
        for observation in observations:
            if observation is None:
                conf.append(0.0)
                correct.append(False)
                nll.append(-math.log(EPSILON))
                continue
            probabilities, expected, predicted = observation[key]
            adjusted = scale(probabilities, temperatures[key])
            conf.append(adjusted.get(predicted, 0.0))
            correct.append(predicted == expected)
            nll.append(-math.log(max(EPSILON, adjusted.get(expected, 0.0))))
        per_question[key] = {
            "accuracy": round(statistics.fmean(correct), 4),
            "ece": ece(conf, correct),
            "nll": round(statistics.fmean(nll), 4),
            "n": len(observations),
        }
        pooled_conf.extend(conf)
        pooled_ok.extend(correct)
        pooled_nll.extend(nll)
    return {
        "n": len(observations),
        "invalid_responses": sum(observation is None for observation in observations),
        "accuracy": round(statistics.fmean(pooled_ok), 4),
        "ece": ece(pooled_conf, pooled_ok),
        "nll": round(statistics.fmean(pooled_nll), 4),
        "per_question": per_question,
    }


def collect(agent: object, rows: list[dict], question_defs: dict) -> list[Observation]:
    questions = {key: value.model_dump(mode="json") for key, value in question_defs.items()}
    observations = []
    for row in rows:
        state = LayaState.model_validate(row["state"])
        raw = to_raw(agent.predict(render_state(state), questions))
        if raw is None:
            observations.append(None)
            continue
        response = normalize(
            LayaRequest(state=state, questions=question_defs), raw,
            state_hash="sha256:calibration", questions_hash="sha256:calibration",
            latency_ms=0.0,
        )
        if response.status.value != "ok":
            observations.append(None)
            continue
        priority = response.answers["priority"]
        review = response.answers["needs_human_review"]
        resource = response.answers["recommended_resource_type"]
        if not (isinstance(priority, ChoiceAnswer)
                and isinstance(review, NoulAnswer)
                and isinstance(resource, ChoiceAnswer)
                and priority.distribution and resource.distribution):
            observations.append(None)
            continue
        observations.append({
            "priority": (priority.distribution, row["expected"]["priority"], priority.choice),
            "needs_human_review": (
                {"true": review.noul, "false": 1.0 - review.noul},
                str(row["expected"]["needs_human_review"]).lower(),
                str(review.noul >= 0.5).lower(),
            ),
            "recommended_resource_type": (
                resource.distribution,
                row["expected"]["recommended_resource_type"],
                resource.choice,
            ),
        })
    return observations


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--manifest", type=Path, required=True)
    parser.add_argument("--variant", choices=("baseline", "review_clarified"),
                        default="review_clarified")
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    manifest = load_manifest(args.manifest)
    if not {"calibration", "test"} <= manifest["datasets"].keys():
        parser.error("manifest must contain calibration and test datasets")

    import laya_mlx as laya

    question_defs = questions_for_variant(args.variant)
    agent = laya.load(
        CHECKPOINT, revision=CHECKPOINT_REVISION, dtype=DTYPE, batch_size=8
    )
    calibration_rows = manifest["datasets"]["calibration"]["rows"]
    test_rows = manifest["datasets"]["test"]["rows"]
    questions = {key: value.model_dump(mode="json") for key, value in question_defs.items()}
    agent.predict(render_state(LayaState.model_validate(calibration_rows[0]["state"])), questions)
    calibration = collect(agent, calibration_rows, question_defs)
    fitted = {
        key: fit_temperature([observation[key] for observation in calibration
                              if observation is not None])
        for key in QUESTION_KEYS
    }
    test = collect(agent, test_rows, question_defs)
    identity = {key: 1.0 for key in QUESTION_KEYS}
    raw_calibration = summarize(calibration, identity)
    raw_test = summarize(test, identity)
    calibrated_test = summarize(test, fitted)
    if calibrated_test["accuracy"] != raw_test["accuracy"]:
        raise AssertionError("confidence calibration changed predictions")
    report = {
        "schema": "jevcity.calibration.v1",
        "checkpoint": CHECKPOINT,
        "dtype": DTYPE,
        "question_variant": args.variant,
        "questions_sha256": hashlib.sha256(
            json.dumps(questions, sort_keys=True).encode()
        ).hexdigest(),
        "manifest_sha256": manifest["manifest_sha256"],
        "split_sha256": {key: value["sha256"] for key, value in manifest["datasets"].items()},
        "label_provenance": {
            key: value["label_provenance"] for key, value in manifest["datasets"].items()
        },
        "source_kind": {
            key: value["source_kind"] for key, value in manifest["datasets"].items()
        },
        "temperature_grid": TEMPERATURES,
        "fitted_temperatures": fitted,
        "raw_calibration": raw_calibration,
        "raw_test": raw_test,
        "calibrated_test": calibrated_test,
        "gates": {"accuracy": ACC_GATE, "ece": ECE_GATE},
        "gates_passed": (calibrated_test["accuracy"] >= ACC_GATE
                         and calibrated_test["ece"] <= ECE_GATE),
    }
    output = args.output or REPO_ROOT / "evals/results" / f"calibration-jevcity-{int(time.time())}.json"
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(report, indent=2, sort_keys=True) + "\n")
    print(f"report: {output}")
    print(json.dumps({"raw_test": raw_test["accuracy"], "raw_ece": raw_test["ece"],
                      "calibrated_test": calibrated_test["accuracy"],
                      "calibrated_ece": calibrated_test["ece"],
                      "gates_passed": report["gates_passed"]}, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
