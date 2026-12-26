"""ECE input checks, the pooled gate and the temperature grid (platform-4). No model is loaded."""
from __future__ import annotations

import math

import pytest

from evals.calibrate_jevcity import TEMPERATURES, fit_temperature
from evals.run_eval import ece
from evals.run_jevcity_eval import ECE_GATE, gates_passed, score_pass


@pytest.mark.parametrize("bad", [1.0000001, -0.0000001, math.nan, math.inf, 7])
def test_ece_refuses_a_confidence_outside_zero_to_one(bad):
    with pytest.raises(ValueError, match="confidence"):
        ece([0.5, bad, 0.5, 0.5], [True, False, True, False])


def test_ece_accepts_the_edges():
    assert ece([0.0, 1.0], [False, True]) == 0.0
    assert ece([1.0] * 4, [False] * 4) == 1.0


def _row(*flags):
    """One fixture row: the same confidence for every answer, correctness per question."""
    keys = ("priority", "needs_human_review", "recommended_resource_type")
    return {key: (0.8, ok) for key, ok in zip(keys, flags)}


def test_overall_ece_pools_the_three_answers_and_the_gate_follows_it():
    # priority 2 of 4 right, review 4 of 4, resource 3 of 4, always at confidence 0.8
    rows = [_row(True, True, True), _row(True, True, True),
            _row(False, True, True), _row(False, True, False)]

    per_question, overall = score_pass(rows)

    assert [q["ece"] for q in per_question.values()] == [0.3, 0.2, 0.05]
    assert overall == {"accuracy": 0.75, "ece": 0.05}  # pooled: 9 of 12 right at 0.8
    assert max(q["ece"] for q in per_question.values()) > ECE_GATE
    assert gates_passed(overall) is True  # the gate is the pooled number, by decision


def test_a_missing_answer_counts_as_wrong_at_confidence_zero():
    per_question, overall = score_pass([_row(True, True, True), None])

    assert [q["n"] for q in per_question.values()] == [2, 2, 2]
    assert [q["accuracy"] for q in per_question.values()] == [0.5, 0.5, 0.5]
    assert overall["accuracy"] == 0.5


def test_the_grid_reaches_past_the_old_edges():
    assert min(TEMPERATURES) < 0.25 and max(TEMPERATURES) > 4.0
    assert list(TEMPERATURES) == sorted(TEMPERATURES)


def test_fit_is_not_stuck_on_the_old_edges():
    sure_and_right = [({"a": 0.6, "b": 0.4}, "a", "a")] * 12
    sure_and_wrong = [({"a": 0.9, "b": 0.1}, "a" if i % 2 else "b", "a") for i in range(12)]

    assert fit_temperature(sure_and_right) < 0.25
    assert fit_temperature(sure_and_wrong) > 4.0
