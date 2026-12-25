"""The automatic path checks Laya's unit type against the incident, as manual assignment does.

Laya proposes a unit type; the policy table decides whether it suits the incident. Without
this check an unsuitable proposal (a traffic unit for a fire) was dispatched as it stood.
"""
from __future__ import annotations

from jevcity.schemas import DecisionState, ResourceType


def _laya_recommends(monkeypatch, kind: ResourceType | None) -> None:
    monkeypatch.setattr(
        "jevcity.decision_engine.guardrail.policy.recommended_resource_type", lambda _: kind
    )


def _report(client, engine, incident_type: str, severity: str = "severe"):
    client.post("/api/simulation/start", json={"session_seed": 42, "scenario_seed": 7})
    reply = client.post(
        "/api/simulation/incident",
        json={"incident_type": incident_type, "zone": "central", "severity": severity},
    ).json()
    return engine.decisions[reply["decision_ids"][0]]


def _types(engine, ids: list[str]) -> set[ResourceType]:
    return {engine.simulation.pool.get(uid).type for uid in ids}


def test_an_unsuitable_laya_type_is_never_dispatched_automatically(client, engine, monkeypatch):
    _laya_recommends(monkeypatch, ResourceType.TRAFFIC_MANAGEMENT_UNIT)

    decision = _report(client, engine, "fire")

    assert decision.state == DecisionState.AUTO_APPROVED
    assert _types(engine, decision.assigned_resource_ids) == {ResourceType.FIRE_TRUCK}
    note = next(r for r in decision.reasons if "not suitable for fire" in r)
    assert "traffic_management_unit" in note
    assert decision.unit_review.type_substitution == note
    # what Laya proposed stays on the record
    assert decision.laya.recommended_resource_type == ResourceType.TRAFFIC_MANAGEMENT_UNIT


def test_a_suitable_laya_type_is_used_and_nothing_is_said(client, engine, monkeypatch):
    _laya_recommends(monkeypatch, ResourceType.AMBULANCE)  # the table's second type for a fire

    decision = _report(client, engine, "fire")

    assert _types(engine, decision.assigned_resource_ids) == {ResourceType.AMBULANCE}
    assert decision.unit_review.type_substitution is None
    assert not any("not suitable" in r for r in decision.reasons)


def test_no_laya_type_still_uses_the_table_without_a_note(client, engine, monkeypatch):
    _laya_recommends(monkeypatch, None)

    decision = _report(client, engine, "flood")

    assert _types(engine, decision.assigned_resource_ids) == {ResourceType.FLOOD_RESPONSE_UNIT}
    assert decision.unit_review.type_substitution is None


def test_a_low_priority_report_sends_no_unit_and_claims_no_substitution(client, engine, monkeypatch):
    _laya_recommends(monkeypatch, ResourceType.TRAFFIC_MANAGEMENT_UNIT)

    decision = _report(client, engine, "fire", severity="minor")

    assert decision.priority.value == "LOW"
    assert decision.assigned_resource_ids == []
    assert not any("policy table used" in r for r in decision.reasons)
