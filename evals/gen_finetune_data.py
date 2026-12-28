#!/usr/bin/env python3
"""Varied, seeded cases for the fine-tuning of Laya.

`tools/gen_jevcity_fixtures.py` makes the same 12 to 14 cases in every session. That is right for a
regression test and too little to learn from. This generator uses the same engine, the same
policy-only labels and the same capture of the model input. It varies the type, zone, severity,
counts, number of reports, bad data, free ambulances and open cases.

The labels are what the JevCity policy decides, not what experts said about real incidents. A model
that scores well here agrees with the policy. That says nothing about real emergencies.

Train, calibration and test come from separate seeds. A case whose model input (without its number
and time) is also in a fixed test file, or in another split, is dropped from the training side.

Usage: uv run python evals/gen_finetune_data.py --out datasets/jevcity/laya-finetune-v1
"""
from __future__ import annotations

import argparse
import json
import random
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO_ROOT))
sys.path.insert(0, str(REPO_ROOT / "tools"))

import gen_jevcity_fixtures as fixtures  # noqa: E402

import jevcity.decision_engine.engine as engine_mod  # noqa: E402
from jevcity.api.app import build_engine  # noqa: E402
from jevcity.decision_engine.guardrail.allocate import FALLBACK_RESOURCE  # noqa: E402
from jevcity.schemas import DecisionState, IncidentType, LayaMode, ResourceType  # noqa: E402
from jevcity.simulation.event_gen import EventGenerator  # noqa: E402

# split: (first seed, number of cases)
SPLITS = {"train": (100_000, 1800), "calibration": (200_000, 240), "test": (300_000, 300)}
FIXED = [
    "fixtures/jevcity_decisions.jsonl",
    "datasets/jevcity/laya-calibration-v1/calibration.jsonl",
    "datasets/jevcity/laya-calibration-v1/test.jsonl",
    "datasets/jevcity/laya-experiment-v1/development.jsonl",
    "datasets/jevcity/laya-experiment-v1/test.jsonl",
]
NAMES = {"incident_id", "simulated_time"}


def content(state: dict) -> str:
    """The model input without the case number and the time."""
    return json.dumps({k: v for k, v in state.items() if k not in NAMES}, sort_keys=True)


def session(seed: int) -> list[dict]:
    rng = random.Random(seed)
    captured: dict[str, dict] = {}
    build_state, attributes_for = engine_mod.build_state, EventGenerator._attributes_for

    def capture(**kwargs):
        state = build_state(**kwargs)
        captured[kwargs["incident_id"]] = state.model_dump(mode="json")
        return state

    def varied(incident_type, severity):
        attributes = attributes_for(incident_type, severity)
        if rng.random() < 0.5:  # half of the cases keep the counts that the app itself uses
            attributes.vehicles_involved = max(0, (attributes.vehicles_involved or 0) + rng.randint(-1, 3))
            attributes.injuries_reported = max(0, (attributes.injuries_reported or 0) + rng.randint(-1, 3))
            attributes.lanes_blocked = max(0, (attributes.lanes_blocked or 0) + rng.randint(-1, 2))
        return attributes

    engine_mod.build_state = capture
    EventGenerator._attributes_for = staticmethod(varied)
    try:
        engine = build_engine(mode=LayaMode.MOCK, audit_path=":memory:")
        engine.simulation.start(seed, seed + 7)
        ambulances = [u for u in engine.simulation.pool.all() if u.type is ResourceType.AMBULANCE]
        for unit in rng.sample(ambulances, rng.choice([0, 0, 0, 1, 2, len(ambulances)])):
            engine.simulation.pool.take_offline(unit.resource_id)
        for number in range(rng.randint(1, 14)):
            engine.simulation.inject_incident(
                rng.choice(fixtures.TYPES), rng.choice(fixtures.ZONES), rng.choice(fixtures.HINTS),
                multi_report=rng.random() < 0.25, source_id=f"stream-{number:03d}",
                bad_data_mode=rng.choice(fixtures.BAD_MODES) if rng.random() < 0.12 else None,
            )
        records = engine.process_pending()
    finally:
        engine_mod.build_state = build_state
        EventGenerator._attributes_for = staticmethod(attributes_for)
    rows = []
    for record in records:
        state = captured.get(record.incident_id)
        if state is None or record.state is DecisionState.REJECTED_INPUT:
            continue
        rows.append({
            "record_id": f"ft-{seed}-{record.incident_id}",
            "source_group": f"ft-{seed}",
            "state": state,
            "expected": {
                "priority": record.priority.value,
                "needs_human_review": fixtures._policy_review(record),
                "recommended_resource_type": FALLBACK_RESOURCE[IncidentType(state["incident_type"])][0].value,
            },
        })
    return rows


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", type=Path, default=REPO_ROOT / "datasets/jevcity/laya-finetune-v1")
    out = ap.parse_args().out
    out.mkdir(parents=True, exist_ok=True)
    seen = {
        content(json.loads(line)["state"])
        for name in FIXED for line in (REPO_ROOT / name).read_text().splitlines() if line.strip()
    }
    for split in ("test", "calibration", "train"):  # the training side gives way
        seed, count = SPLITS[split]
        rows: list[dict] = []
        while len(rows) < count:
            for row in session(seed):
                key = content(row["state"])
                if key not in seen:
                    seen.add(key)
                    rows.append(row)
            seed += 1
        rows = rows[:count]
        (out / f"{split}.jsonl").write_text("".join(json.dumps(row, sort_keys=True) + "\n" for row in rows))
        share = {
            name: {str(v): sum(r["expected"][name] == v for r in rows) for v in sorted({r["expected"][name] for r in rows})}
            for name in rows[0]["expected"]
        }
        print(split, len(rows), json.dumps(share))
    manifest = {"datasets": [
        {"role": role, "path": f"{role}.jsonl", "label_provenance": "jevcity_policy_generated",
         "source_kind": "seeded_simulator"} for role in ("calibration", "test")
    ]}
    (out / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
