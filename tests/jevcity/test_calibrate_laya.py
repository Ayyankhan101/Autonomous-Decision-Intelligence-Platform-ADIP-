from __future__ import annotations

import pytest

from evals.calibrate_jevcity import collect, fit_temperature, scale, summarize
from evals.run_jevcity_eval import questions_for_variant


def test_temperature_sharpens_probabilities_without_changing_choice():
    adjusted = scale({"LOW": 0.6, "HIGH": 0.4}, 0.5)
    assert adjusted["LOW"] == pytest.approx(0.69230769)
    assert sum(adjusted.values()) == pytest.approx(1.0)
    assert max(adjusted, key=adjusted.get) == "LOW"


def test_fit_temperature_uses_labels_to_reduce_nll_on_underconfident_predictions():
    examples = [({"false": 0.4, "true": 0.6}, "true", "true")] * 12
    assert fit_temperature(examples) < 1.0


def test_summary_reports_accuracy_ece_and_invalid_outputs():
    correct = {
        "priority": ({"LOW": 0.6, "HIGH": 0.4}, "LOW", "LOW"),
        "needs_human_review": ({"true": 0.6, "false": 0.4}, "true", "true"),
        "recommended_resource_type": ({"ambulance": 0.6, "fire_truck": 0.4}, "ambulance", "ambulance"),
    }
    report = summarize([correct, None], {key: 1.0 for key in correct})
    assert report["n"] == 2
    assert report["invalid_responses"] == 1
    assert report["accuracy"] == 0.5
    assert report["per_question"]["priority"]["accuracy"] == 0.5


def test_empty_resource_distribution_is_counted_as_invalid():
    class Agent:
        def predict(self, _state, _questions):
            return {"answers": {
                "priority": {"choice": "LOW", "probabilities": {"LOW": 0.6, "HIGH": 0.4}},
                "needs_human_review": {"noul": 0.6},
                "recommended_resource_type": {
                    "choice": "ambulance", "probabilities": {},
                },
            }}

    row = {
        "state": {
            "incident_id": "inc-1", "incident_type": "accident", "zone": "north",
            "simulated_time": "2026-09-27T10:00:01Z", "data_quality_score": 0.1,
            "available_ambulances": 2, "active_competing_incidents": 0,
        },
        "expected": {
            "priority": "LOW", "needs_human_review": True,
            "recommended_resource_type": "ambulance",
        },
    }
    observations = collect(Agent(), [row], questions_for_variant("baseline"))
    assert observations == [None]
    assert summarize(observations, {key: 1.0 for key in row["expected"]})["invalid_responses"] == 1
