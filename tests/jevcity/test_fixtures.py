from __future__ import annotations

import json
from pathlib import Path

from jevcity.schemas import LayaState, Priority, ResourceType

FIXTURES = Path("fixtures/jevcity_decisions.jsonl")


def _rows():
    return [json.loads(line) for line in FIXTURES.read_text().splitlines() if line.strip()]


def test_fixture_count_and_schema():
    rows = _rows()
    assert len(rows) >= 50
    for row in rows:
        assert set(row) == {"state", "expected"}
        state = LayaState.model_validate(row["state"])
        assert state.incident_id
        expected = row["expected"]
        assert set(expected) == {"priority", "needs_human_review",
                                 "recommended_resource_type"}
        assert expected["priority"] in {p.value for p in Priority}
        assert isinstance(expected["needs_human_review"], bool)
        assert expected["recommended_resource_type"] in {r.value for r in ResourceType}


def test_fixture_states_carry_model_versions():
    rows = _rows()
    versioned = [r for r in rows if r["state"].get("severity_model_version")]
    assert len(versioned) == len(rows)


def test_fixture_labels_cover_all_priorities():
    rows = _rows()
    priorities = {r["expected"]["priority"] for r in rows}
    assert priorities == {"LOW", "MEDIUM", "HIGH", "CRITICAL"}
    reviews = {r["expected"]["needs_human_review"] for r in rows}
    assert reviews == {True, False}


def test_c4_gate_constants_frozen():
    from evals.run_jevcity_eval import ACC_GATE, ECE_GATE

    assert ACC_GATE == 0.70
    assert ECE_GATE == 0.15


def test_eval_selftest_passes():
    import subprocess
    import sys

    repo = Path(__file__).resolve().parents[2]
    p = subprocess.run([sys.executable, "evals/run_jevcity_eval.py", "--selftest"],
                       cwd=repo, capture_output=True, text=True, timeout=60)
    assert p.returncode == 0, p.stdout + p.stderr
    assert "selftest OK" in p.stdout


def test_generated_sessions_have_stable_group_ids_without_changing_legacy_rows():
    from tools.gen_jevcity_fixtures import generate

    sessions = [(70, 35), (71, 36)]
    rows = generate(sessions=sessions, include_metadata=True)
    assert rows
    assert {row["source_group"] for row in rows} == {"sim-70-35", "sim-71-36"}
    assert len({row["record_id"] for row in rows}) == len(rows)
    assert all(set(row) == {"record_id", "source_group", "state", "expected"}
               for row in rows)
    assert all(set(row) == {"state", "expected"} for row in generate(sessions=[sessions[0]]))


def test_review_question_variant_does_not_change_frozen_questions():
    from evals.run_jevcity_eval import questions_for_variant
    from jevcity.decision_engine.laya_adapter.questions import QUESTIONS

    baseline = questions_for_variant("baseline")
    candidate = questions_for_variant("review_clarified")
    assert baseline == QUESTIONS
    assert candidate["priority"] == baseline["priority"]
    assert candidate["recommended_resource_type"] == baseline["recommended_resource_type"]
    assert candidate["needs_human_review"].instructions != baseline["needs_human_review"].instructions
    assert QUESTIONS["needs_human_review"].instructions == baseline["needs_human_review"].instructions
