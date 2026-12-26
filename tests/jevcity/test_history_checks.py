"""The eight named policy checks, read from real decisions of the engine."""
from __future__ import annotations

import pytest
from history_scenarios import SCENARIOS, ScriptedLaya, report
from history_scenarios import make_engine as engine_with

from jevcity.history.checks import CHECK_NAMES, policy_checks, policy_result
from jevcity.schemas import (
    InjectionMode,
    OverrideContextCode,
    OverrideReasonCode,
    OverrideRequest,
    OverrideType,
)

P, R, F, N = "passed", "review", "failed", "not_applicable"

# name -> results of the eight checks, in the order of CHECK_NAMES
EXPECTED = {
    "approved": (P, P, P, N, N, P, P, P),
    "rejected_input": (F, N, N, N, N, N, N, N),
    "model_failure": (P, N, N, N, N, N, N, N),
    "outside_area": (P, R, P, N, N, P, P, N),
    "data_quality": (P, P, R, N, N, P, P, N),
    "critical_two_signals": (P, P, P, P, P, P, P, P),
    "critical_one_signal": (P, P, P, F, F, P, P, P),
    "critical_lowered_by_data_quality": (P, P, R, P, P, P, P, N),
    "laya_asks_for_a_person": (P, P, P, N, N, R, P, N),
    "laya_unsure": (P, P, P, N, N, R, P, N),
    "low_confidence": (P, P, P, N, N, P, R, N),
    "no_unit_free": (P, P, P, N, N, P, P, R),
    "low_priority": (P, P, P, N, N, P, P, N),
    "laya_unavailable": (P, P, P, N, N, N, P, P),
    "laya_unavailable_and_outside_area": (P, R, P, N, N, N, P, N),
    "laya_suggests_critical_models_agree_on_high": (P, P, P, N, F, P, P, P),
    "laya_suggests_critical_severity_high_two_other_signals": (P, P, P, N, F, P, P, P),
}
# the rule that fired, for every check that is not passed and not "not applicable"
FIRED = {
    "rejected_input": {0: "R-INPUT-REJECT-01"},
    "outside_area": {1: "R-LOCATION-OUTSIDE-SERVICE-AREA-01"},
    "data_quality": {2: "R-DATA-QUALITY-HOLD-01"},
    "critical_one_signal": {
        3: "R-INV-5-CRITICAL-NEEDS-TWO-SIGNALS-01",
        4: "R-LAYA-CRITICAL-BLOCKED-INSUFFICIENT-SIGNALS-01",
    },
    "critical_lowered_by_data_quality": {2: "R-DATA-QUALITY-HOLD-01"},
    "laya_asks_for_a_person": {5: "R-LAYA-HUMAN-REVIEW-SUGGESTED-01"},
    "laya_unsure": {5: "R-LAYA-LOW-ANSWER-CONFIDENCE-01"},
    "low_confidence": {6: "R-LOW-CONFIDENCE-HOLD-01"},
    "no_unit_free": {7: "R-CONTENTION-ESCALATE-01"},
    "laya_unavailable_and_outside_area": {1: "R-LOCATION-OUTSIDE-SERVICE-AREA-01"},
    "laya_suggests_critical_models_agree_on_high": {
        4: "R-LAYA-CRITICAL-BLOCKED-INSUFFICIENT-SIGNALS-01"
    },
    "laya_suggests_critical_severity_high_two_other_signals": {
        4: "R-LAYA-CRITICAL-BLOCKED-INSUFFICIENT-SIGNALS-01"
    },
}
POLICY_RESULT = {
    "approved": "allowed",
    "rejected_input": "rejected",
    "model_failure": "held",
    "outside_area": "held",
    "data_quality": "held",
    "critical_two_signals": "allowed",
    "critical_one_signal": "allowed",
    "critical_lowered_by_data_quality": "held",
    "laya_asks_for_a_person": "held",
    "laya_unsure": "held",
    "low_confidence": "held",
    "no_unit_free": "escalated",
    "low_priority": "allowed",
    "laya_unavailable": "allowed",
    "laya_unavailable_and_outside_area": "held",
    "laya_suggests_critical_models_agree_on_high": "allowed",
    "laya_suggests_critical_severity_high_two_other_signals": "allowed",
}


@pytest.fixture(scope="module")
def records():
    return {name: build() for name, build in SCENARIOS.items()}


def test_every_scenario_has_an_expectation():
    assert set(EXPECTED) == set(SCENARIOS) == set(POLICY_RESULT)


def test_the_eight_names_in_order():
    assert CHECK_NAMES == (
        "Report is complete and readable",
        "Inside the service area",
        "Reports agree",
        "Critical only with two model signals",
        "Laya cannot raise a case to Critical",
        "Laya did not ask for a person",
        "Overall confidence is at least 0.60",
        "A suitable unit is free",
    )


@pytest.mark.parametrize("name", sorted(EXPECTED))
def test_results_follow_the_guardrail(records, name):
    checks = policy_checks(records[name])
    assert [c.name for c in checks] == list(CHECK_NAMES)
    assert len({c.id for c in checks}) == 8
    assert tuple(c.result for c in checks) == EXPECTED[name], [(c.name, c.result, c.detail) for c in checks]


@pytest.mark.parametrize("name", sorted(EXPECTED))
def test_a_fired_rule_is_named_and_was_matched(records, name):
    record, checks = records[name], policy_checks(records[name])
    for index, check in enumerate(checks):
        wanted = FIRED.get(name, {}).get(index)
        if wanted:
            assert check.rule_id == wanted
        if check.rule_id:
            assert check.rule_id in record.matched_rules
        if check.result in (R, F):
            assert check.rule_id, check
        assert check.detail.strip()


@pytest.mark.parametrize("name", sorted(POLICY_RESULT))
def test_policy_result_comes_from_the_rules(records, name):
    assert policy_result(records[name]) == POLICY_RESULT[name]


def _detail(records, name, index):
    return policy_checks(records[name])[index].detail


def test_details_state_the_real_values_and_limits(records):
    assert "0.500" in _detail(records, "low_confidence", 6) and "0.60" in _detail(records, "low_confidence", 6)
    assert "0.900" in _detail(records, "approved", 6) and "0.60" in _detail(records, "approved", 6)
    unsure = _detail(records, "laya_unsure", 5)
    assert "0.300" in unsure and "0.50" in unsure
    assert "fire-03" in _detail(records, "approved", 7)
    assert "1 of 3" in _detail(records, "critical_one_signal", 3)
    assert "2 of 3" in _detail(records, "critical_two_signals", 3)
    # the stored reason carries the real distance and the radius that was in force
    assert "km" in _detail(records, "outside_area", 1)
    assert "data-quality" in _detail(records, "data_quality", 2).lower()
    assert "0.20" in _detail(records, "data_quality", 2)
    assert "injected_data" in _detail(records, "critical_lowered_by_data_quality", 2)
    assert "data-quality" in _detail(records, "critical_lowered_by_data_quality", 3).lower()


def test_the_text_of_a_blocked_critical_says_what_is_true(records):
    # severity said HIGH and two other signals reached Critical: "only 2 of 3 signals" would be false
    text = _detail(records, "laya_suggests_critical_severity_high_two_other_signals", 4)
    assert "severity model said HIGH, not Critical" in text and "2 of 3" not in text
    # severity said Critical and one signal reached it: the count is the reason
    assert "only 1 of 3" in _detail(records, "critical_one_signal", 4)
    assert "severity" not in _detail(records, "critical_one_signal", 4).replace("severity model said Critical", "")


def test_an_older_record_that_named_the_two_signal_rule_for_bad_data_still_reads_right(records):
    # until December 2026 policy wrote this rule when only the data quality lowered the priority
    record = records["critical_lowered_by_data_quality"]
    old = record.model_copy(
        update={"matched_rules": [*record.matched_rules, "R-INV-5-CRITICAL-NEEDS-TWO-SIGNALS-01"]}
    )
    check = policy_checks(old)[3]
    assert check.result == F and "data-quality" in check.detail


def test_a_kept_unit_is_not_described_as_sent_by_this_decision():
    engine = engine_with()
    first = report(engine)
    sim = engine.simulation
    sim.clock.tick()
    sim.append_replay(sim.reports_for(first.incident_id)[0].model_copy(
        update={"event_id": "evt-again", "simulated_time": sim.clock.now}
    ))
    (second,) = engine.process_pending()
    assert second.assigned_resource_ids == first.assigned_resource_ids != []
    check = policy_checks(second)[7]
    assert check.result == N and "stays from an earlier decision" in check.detail


def test_a_value_just_under_a_limit_is_not_printed_as_the_limit():
    from jevcity.history.checks import _confidence

    engine = engine_with(severity=("HIGH", 0.597))
    record = report(engine)
    result, text, _ = _confidence(record, set(record.matched_rules))
    assert result == R and "0.597" in text and "limit 0.60" in text


def test_the_first_check_does_not_claim_more_than_the_input_checks_found():
    engine = engine_with()
    record = report(engine, bad_data=InjectionMode.ADVERSARIAL_NOTES)
    plain = policy_checks(record)[0]
    assert plain.result == P and plain.detail == "The report passed the input checks."
    warned = policy_checks(record, engine.validations_for(record.incident_id))[0]
    assert warned.result == P and "soft warning" in warned.detail and "injected_data" in warned.detail
    assert "no missing" not in warned.detail


def test_checks_that_policy_never_reached_say_why(records):
    for name, stopper in (
        ("rejected_input", "R-INPUT-REJECT-01"),
        ("model_failure", "R-MODEL-FAILURE-HOLD-01"),
    ):
        later = policy_checks(records[name])[1:]
        assert all(c.result == N and stopper in c.detail for c in later)
    held = policy_checks(records["outside_area"])[7]
    assert held.result == N and "held" in held.detail.lower()
    assert "LOW" in _detail(records, "low_priority", 7)
    unavailable = policy_checks(records["laya_unavailable"])
    assert "timeout" in unavailable[5].detail and "timeout" in unavailable[4].detail
    assert unavailable[5].rule_id == "R-LAYA-FALLBACK-POLICY-ONLY-01"


def test_a_case_with_no_free_unit_of_the_wanted_type_is_escalated_and_says_which_type():
    engine = engine_with(adapter=ScriptedLaya(review=False))
    for unit in engine.simulation.pool.available():
        if unit.type.value == "ambulance":
            engine.simulation.pool.take_offline(unit.resource_id)
    # an accident asks for an ambulance (Laya's type), and none is free
    record = report(engine, "accident")
    check = policy_checks(record)[7]
    assert record.state.value == "CONTENTION_ESCALATION"
    assert check.result == R and "ambulance" in check.detail


def test_an_override_keeps_the_policy_result_and_the_rules_of_the_decision_it_follows():
    engine = engine_with()
    held = report(engine, point=(24.86, 67.01))
    assert policy_result(held) == "held"
    override = engine.apply_override(
        OverrideRequest(
            decision_id=held.decision_id,
            operator_id="op-1",
            override_type=OverrideType.ASSIGN_RESOURCES,
            reason="Person checked the place",
            reason_code=OverrideReasonCode.EXTERNAL_CONTEXT,
            context_code=OverrideContextCode.SCENE_REPORT,
            impact_ack=True,
        )
    )
    assert override.override is not None
    assert policy_result(override) == "held"
