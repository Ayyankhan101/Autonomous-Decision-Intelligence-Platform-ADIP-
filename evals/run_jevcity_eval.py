#!/usr/bin/env python3
"""JevCity fixture eval for the laya-typed-decisions checkpoint (plan Phase 2).

Gates (ERRATA C4, frozen): accuracy >= 0.70, ECE <= 0.15.
accuracy = mean of the three per-question accuracies over fixtures.
ECE (15 bins) pooled over all three answers: confidence = answer_confidence
(derived top-of-distribution, ERRATA C2), paired with that answer's correctness.
The gate is this pooled number, not the largest per-question ECE; both are in the report.

Usage:
  uv run python evals/run_jevcity_eval.py --selftest
  uv run python evals/run_jevcity_eval.py --file fixtures/jevcity_decisions.jsonl --strict --repeats 2
  ... --checkpoint ~/.jevcity/laya-ft-v1   a model folder of evals/finetune_laya.py, not the pinned checkpoint
  ... --served   the model on AWS that the public demo asks (the four JEVCITY_LAYA_* settings name it)
"""
from __future__ import annotations

import argparse
import hashlib
import json
import statistics
import sys
import time
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO_ROOT))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from run_eval import ece  # noqa: E402

from jevcity.decision_engine.laya_adapter.normalize import (  # noqa: E402
    CHECKPOINT,
    CHECKPOINT_REVISION,
    normalize,
    to_raw,
)
from jevcity.decision_engine.laya_adapter.questions import (  # noqa: E402
    QUESTIONS,
    QUESTIONS_VERSION,
)
from jevcity.decision_engine.laya_adapter.remote import remote_laya  # noqa: E402
from jevcity.decision_engine.laya_adapter.state_text import render_state  # noqa: E402
from jevcity.schemas import LayaRequest, LayaState  # noqa: E402

ACC_GATE = 0.70
ECE_GATE = 0.15
DTYPE = "float16"
QUESTION_KEYS = ("priority", "needs_human_review", "recommended_resource_type")
QUESTION_VARIANTS = ("baseline", "review_clarified")


def _repo_path(path: Path) -> str:
    """The path inside the repository; the result files are public."""
    path = path.resolve()
    return str(path.relative_to(REPO_ROOT)) if path.is_relative_to(REPO_ROOT) else path.name


def questions_for_variant(variant: str) -> dict:
    if variant == "baseline":
        return dict(QUESTIONS)
    if variant == "review_clarified":
        out = dict(QUESTIONS)
        out["needs_human_review"] = QUESTIONS["needs_human_review"].model_copy(update={
            "instructions": (
                "Does this structured incident state show unreliable data or low model "
                "confidence that requires a human review before automation? "
                "If neither is present, answer no. High priority alone is not a reason to hold."
            )
        })
        return out
    raise ValueError(f"unknown question variant: {variant}")


def score_answers(normalized: dict, expected: dict) -> dict[str, tuple[float, bool]]:
    out: dict[str, tuple[float, bool]] = {}
    priority = normalized.get("priority")
    if priority is None:
        out["priority"] = (0.0, False)
    else:
        out["priority"] = (
            priority.answer_confidence,
            priority.choice == expected["priority"],
        )
    review = normalized.get("needs_human_review")
    if review is None:
        out["needs_human_review"] = (0.0, False)
    else:
        predicted = review.noul >= 0.5
        out["needs_human_review"] = (
            review.answer_confidence,
            predicted == bool(expected["needs_human_review"]),
        )
    resource = normalized.get("recommended_resource_type")
    if resource is None:
        out["recommended_resource_type"] = (0.0, False)
    else:
        out["recommended_resource_type"] = (
            resource.answer_confidence,
            resource.choice == expected["recommended_resource_type"],
        )
    return out


def score_pass(predictions: list[dict | None]) -> tuple[dict, dict]:
    """Per-question accuracy and ECE, and the overall numbers that the gate reads.

    `predictions` holds one `score_answers` result per fixture, or None when the model gave
    no usable answer (counted as wrong at confidence 0). Overall accuracy is the mean of the
    per-question accuracies; overall ECE is pooled over all answers."""
    per_question: dict[str, dict] = {}
    pooled_conf: list[float] = []
    pooled_ok: list[bool] = []
    for key in QUESTION_KEYS:
        pairs = [p[key] for p in predictions if p is not None]
        missing = sum(1 for p in predictions if p is None)
        conf = [c for c, _ in pairs] + [0.0] * missing
        ok = [o for _, o in pairs] + [False] * missing
        per_question[key] = {
            "accuracy": round(statistics.fmean(1.0 if o else 0.0 for o in ok), 4),
            "ece": ece(conf, ok),
            "n": len(ok),
        }
        pooled_conf.extend(conf)
        pooled_ok.extend(ok)
    overall = {
        "accuracy": round(
            statistics.fmean(q["accuracy"] for q in per_question.values()), 4),
        "ece": ece(pooled_conf, pooled_ok),
    }
    return per_question, overall


def gates_passed(overall: dict) -> bool:
    return overall["accuracy"] >= ACC_GATE and overall["ece"] <= ECE_GATE


def run_eval(
    path: Path,
    repeats: int,
    batch_size: int,
    strict: bool,
    *,
    rows: list[dict] | None = None,
    provenance: dict | None = None,
    variant: str = "baseline",
    checkpoint: Path | None = None,
    served: bool = False,
) -> int:
    if rows is None:
        rows = [json.loads(line) for line in path.read_text().splitlines() if line.strip()]
        known_fixture = path.resolve() == (REPO_ROOT / "fixtures/jevcity_decisions.jsonl").resolve()
        provenance = {
            "role": "regression",
            "label_provenance": "policy_agreement" if known_fixture else "unspecified",
            "source_kind": "synthetic" if known_fixture else "unspecified",
            "dataset_sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
        }
    if not rows:
        print(f"FAIL: no fixtures in {path}")
        return 1
    for row in rows:
        LayaState.model_validate(row["state"])

    if served:
        agent = remote_laya()
        if agent is None:
            print("FAIL: --served needs the JEVCITY_LAYA_* settings")
            return 1
        agent.warm()
    else:
        import laya_mlx as laya

        print(f"loading checkpoint (batch_size={batch_size}) ...", file=sys.stderr)
        if checkpoint is None:
            agent = laya.load(
                CHECKPOINT, revision=CHECKPOINT_REVISION, dtype=DTYPE, batch_size=batch_size
            )
        else:
            agent = laya.load(str(checkpoint), dtype=DTYPE, batch_size=batch_size)
    question_defs = questions_for_variant(variant)
    questions = {k: v.model_dump(mode="json") for k, v in question_defs.items()}

    for i in range(min(2, len(rows))):
        agent.predict(render_state(LayaState.model_validate(rows[i]["state"])),
                      questions)

    all_passes: list[list[dict]] = []
    latencies: list[float] = []
    for _ in range(repeats):
        predictions = []
        for row in rows:
            state = LayaState.model_validate(row["state"])
            t0 = time.perf_counter_ns()
            result = agent.predict(render_state(state), questions)
            latencies.append((time.perf_counter_ns() - t0) / 1e6)
            raw = to_raw(result)
            if raw is None:
                predictions.append(None)
                continue
            request = LayaRequest(state=state, questions=question_defs)
            normalized = normalize(
                request, raw,
                state_hash="sha256:fixture",
                questions_hash="sha256:fixture",
                latency_ms=latencies[-1],
            )
            predictions.append(
                score_answers(normalized.answers, row["expected"])
                if normalized.status.value == "ok" else None
            )
        all_passes.append(predictions)

    deterministic = (
        json.dumps(all_passes[0], sort_keys=True)
        == json.dumps(all_passes[-1], sort_keys=True)
    ) if repeats > 1 else None

    per_question, overall = score_pass(all_passes[0])
    passed = gates_passed(overall) and (deterministic is not False)
    report = {
        "schema": "jevcity.eval.v1",
        "file": _repo_path(path),
        "checkpoint": CHECKPOINT if checkpoint is None else checkpoint.name,
        "question_variant": variant,
        "dtype": DTYPE,
        "batch_size": batch_size,
        "questions_version": QUESTIONS_VERSION if variant == "baseline" else f"{QUESTIONS_VERSION}+{variant}",
        "questions_sha256": hashlib.sha256(
            json.dumps(questions, sort_keys=True).encode()
        ).hexdigest(),
        "state_renderer_sha256": hashlib.sha256(
            (REPO_ROOT / "jevcity/decision_engine/laya_adapter/state_text.py").read_bytes()
        ).hexdigest(),
        "provenance": provenance,
        "n": len(rows),
        "repeats": repeats,
        "accuracy": overall["accuracy"],
        "ece": overall["ece"],
        "per_question": per_question,
        "determinism": deterministic,
        "latency_ms": {
            "p50": round(statistics.median(latencies), 3),
            "max": round(max(latencies), 3),
        },
        "gates": {"accuracy": ACC_GATE, "ece": ECE_GATE},
        "gates_passed": passed,
    }
    if checkpoint is not None:
        report["training"] = json.loads((checkpoint / "training.json").read_text())
    if served:
        report.update(agent.served_by, dtype="int8")
    out = REPO_ROOT / "evals/results" / f"eval-jevcity-{int(time.time())}.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(report, indent=2, sort_keys=True) + "\n")
    print(f"report: {out.relative_to(REPO_ROOT)}")
    print(json.dumps({k: report[k] for k in
                      ("accuracy", "ece", "gates_passed", "n")}, indent=2))
    if strict and not passed:
        return 1
    return 0


def run_selftest() -> int:
    assert to_raw({"answers": {}}) is None
    sample = {
        "answers": {
            "priority": {"choice": "HIGH", "probabilities": {"HIGH": 0.7, "LOW": 0.3}},
            "needs_human_review": {"noul": 0.8},
            "recommended_resource_type": {
                "choice": "ambulance",
                "probabilities": {"ambulance": 0.9, "fire_truck": 0.1},
            },
        }
    }
    raw = to_raw(sample)
    assert raw is not None
    assert raw["priority"]["choice"] == "HIGH"
    assert abs(raw["needs_human_review"]["answer_confidence"] - 0.8) < 1e-9
    expected = {"priority": "HIGH", "needs_human_review": True,
                "recommended_resource_type": "ambulance"}
    state_dict = {
        "incident_id": "inc-1", "incident_type": "accident", "zone": "north",
        "simulated_time": "2026-09-27T10:00:01Z", "data_quality_score": 0.1,
        "available_ambulances": 2, "active_competing_incidents": 0,
    }
    request = LayaRequest(state=LayaState.model_validate(state_dict), questions=QUESTIONS)
    normalized = normalize(request, raw, state_hash="sha256:x",
                           questions_hash="sha256:y", latency_ms=1.0)
    scores = score_answers(normalized.answers, expected)
    assert scores["priority"][1] is True
    assert scores["needs_human_review"][1] is True
    # the same code as the real run, on a case where pooling and averaging differ
    rows = [{key: (0.8, ok) for key, ok in zip(QUESTION_KEYS, flags)} for flags in (
        (True, True, True), (True, True, True), (False, True, True), (False, True, False))]
    per_question, overall = score_pass(rows)
    assert [q["ece"] for q in per_question.values()] == [0.3, 0.2, 0.05]
    assert overall == {"accuracy": 0.75, "ece": 0.05}
    try:
        ece([1.0000001], [False])
    except ValueError:
        pass
    else:
        raise AssertionError("ece accepted a confidence above 1")
    assert gates_passed(overall) is True
    assert gates_passed({"accuracy": 0.69, "ece": 0.1}) is False
    assert gates_passed({"accuracy": 0.9, "ece": 0.16}) is False
    assert ACC_GATE == 0.70 and ECE_GATE == 0.15
    print("selftest OK")
    return 0


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--file", default="fixtures/jevcity_decisions.jsonl")
    ap.add_argument("--manifest", type=Path)
    ap.add_argument("--role", choices=("development", "calibration", "test"))
    ap.add_argument("--strict", action="store_true")
    ap.add_argument("--repeats", type=int, default=2)
    ap.add_argument("--batch-size", type=int, default=8)
    ap.add_argument("--variant", choices=QUESTION_VARIANTS, default="baseline")
    ap.add_argument("--checkpoint", type=lambda text: Path(text).expanduser())
    ap.add_argument("--served", action="store_true")
    ap.add_argument("--selftest", action="store_true")
    args = ap.parse_args()
    if args.selftest:
        return run_selftest()
    if args.strict and args.repeats < 2:
        ap.error("--strict requires --repeats >= 2")
    if bool(args.manifest) != bool(args.role):
        ap.error("--manifest and --role must be supplied together")
    if args.manifest:
        from jevcity_dataset import load_manifest

        try:
            manifest = load_manifest(args.manifest)
            dataset = manifest["datasets"][args.role]
        except (ValueError, KeyError) as exc:
            ap.error(str(exc))
        provenance = {
            "role": args.role,
            "label_provenance": dataset["label_provenance"],
            "source_kind": dataset["source_kind"],
            "dataset_sha256": dataset["sha256"],
            "split_sha256": {
                role: value["sha256"] for role, value in manifest["datasets"].items()
            },
            "manifest_sha256": manifest["manifest_sha256"],
        }
        return run_eval(
            dataset["path"], args.repeats, args.batch_size, args.strict,
            rows=dataset["rows"], provenance=provenance, variant=args.variant, checkpoint=args.checkpoint,
            served=args.served,
        )
    target = Path(args.file)
    if not target.is_absolute():
        target = REPO_ROOT / target
    return run_eval(
        target, args.repeats, args.batch_size, args.strict, variant=args.variant, checkpoint=args.checkpoint,
        served=args.served)


if __name__ == "__main__":
    raise SystemExit(main())
