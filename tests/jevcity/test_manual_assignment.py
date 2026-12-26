"""An operator's ASSIGN_RESOURCES uses the suitability table and the automatic ranking.

Contract: docs/jevcity/FOCUSED_DEMO_SCOPE.md, "Manual assignment contract". Laya proposes a
unit type; the deterministic table decides whether it suits the incident. Free units are then
ranked as the automatic path ranks them (road time, else zone then unit id), not by lowest id.
"""
from __future__ import annotations

import httpx
import pytest
from model_stubs import FixedSeverity, FixedTraffic

from jevcity.decision_engine.laya_adapter.adapter import LayaAdapter
from jevcity.schemas import (
    DecisionState,
    IncidentLifecycle,
    OverrideContextCode,
    OverrideReasonCode,
    OverrideRequest,
    OverrideType,
    ResourceStatus,
    ResourceType,
)


def _laya_recommends(monkeypatch, rtype: ResourceType) -> None:
    """Make the mock Laya recommend `rtype` whatever the incident is (a wrong type, say)."""
    original = LayaAdapter._mock_answers

    def patched(state):
        answers = original(state)
        dist = {t.value: 0.05 for t in ResourceType}
        dist[rtype.value] = 1.0 - sum(v for k, v in dist.items() if k != rtype.value)
        answers["recommended_resource_type"] = {
            "choice": rtype.value,
            "confidence": dist[rtype.value],
            "answer_confidence": dist[rtype.value],
            "distribution": dist,
        }
        return answers

    monkeypatch.setattr(LayaAdapter, "_mock_answers", staticmethod(patched))


def _held(client, engine, *, incident_type="fire", zone="east", severity="MEDIUM"):
    """Inject an incident that the guardrail holds for a human (low confidence)."""
    assert client.post(
        "/api/simulation/start", json={"session_seed": 42, "scenario_seed": 7}
    ).status_code == 200
    engine.severity = FixedSeverity(severity, 0.2)
    engine.traffic = FixedTraffic(0.3, 0.2)
    response = client.post(
        "/api/simulation/incident",
        json={"incident_type": incident_type, "zone": zone, "severity": "severe"},
    )
    assert response.status_code == 200, response.text
    record = engine.decisions[response.json()["decision_ids"][0]]
    assert record.state == DecisionState.HOLD_FOR_HUMAN
    return record


def _assign(engine, decision_id: str):
    assessment = engine.assess_override(decision_id, OverrideType.ASSIGN_RESOURCES, None)
    return engine.apply_override(OverrideRequest(
        operator_id="op-1",
        decision_id=decision_id,
        override_type=OverrideType.ASSIGN_RESOURCES,
        reason="dispatch a unit",
        reason_code=OverrideReasonCode.EXTERNAL_CONTEXT,
        impact_ack=assessment.requires_ack,
        context_code=OverrideContextCode.SCENE_REPORT,
    ))


def _types(engine, unit_ids) -> list[ResourceType]:
    return [engine.simulation.pool.get(rid).type for rid in unit_ids]


def _offline(engine, *types: ResourceType) -> None:
    for unit in engine.simulation.pool.all():
        if unit.type in types:
            engine.simulation.pool.take_offline(unit.resource_id)


def _selected(review) -> list[str]:
    return [u.resource_id for u in review.units if u.selected]


def _audit_reason(engine, decision_id: str) -> str:
    entries = [
        e for e in engine.audit.entries(limit=200, decision_id=decision_id)
        if e.action == "OVERRIDE_APPLIED"
    ]
    assert len(entries) == 1
    return entries[0].reason


# --- suitability: the table decides, Laya's recommendation stays visible -------


def test_wrong_laya_type_is_replaced_by_the_table_type(client, engine, monkeypatch):
    _laya_recommends(monkeypatch, ResourceType.TRAFFIC_MANAGEMENT_UNIT)
    held = _held(client, engine)
    assert held.recommended_resources == [ResourceType.TRAFFIC_MANAGEMENT_UNIT]

    override = _assign(engine, held.decision_id)

    assert override.assigned_resource_ids
    assert set(_types(engine, override.assigned_resource_ids)) == {ResourceType.FIRE_TRUCK}
    note = next(r for r in override.reasons if "not suitable for fire" in r)
    assert "traffic_management_unit" in note
    assert "policy table used fire_truck" in note
    # the same fact in the unit review and the audit entry
    assert override.unit_review.type_substitution == note
    assert note in _audit_reason(engine, held.decision_id)
    # Laya's recommendation is still there for anyone reading the record
    assert override.laya.recommended_resource_type == ResourceType.TRAFFIC_MANAGEMENT_UNIT
    assert override.recommended_resources == [ResourceType.TRAFFIC_MANAGEMENT_UNIT]


def test_a_type_that_suits_the_incident_is_kept_and_nothing_is_said(
    client, engine, monkeypatch
):
    _laya_recommends(monkeypatch, ResourceType.FIRE_TRUCK)
    held = _held(client, engine)

    override = _assign(engine, held.decision_id)

    assert set(_types(engine, override.assigned_resource_ids)) == {ResourceType.FIRE_TRUCK}
    assert override.unit_review.type_substitution is None
    assert not any("not suitable" in r for r in override.reasons)
    assert "not suitable" not in _audit_reason(engine, held.decision_id)


def test_a_secondary_table_type_is_still_suitable_and_is_kept(client, engine, monkeypatch):
    _laya_recommends(monkeypatch, ResourceType.AMBULANCE)  # fire: fire_truck, then ambulance
    held = _held(client, engine)

    override = _assign(engine, held.decision_id)

    assert set(_types(engine, override.assigned_resource_ids)) == {ResourceType.AMBULANCE}
    assert override.unit_review.type_substitution is None


def test_no_laya_type_uses_the_table_like_the_automatic_path(client, engine, monkeypatch):
    monkeypatch.setattr(
        "jevcity.decision_engine.guardrail.policy.recommended_resource_type", lambda _: None
    )
    held = _held(client, engine)
    assert held.recommended_resources == []

    override = _assign(engine, held.decision_id)

    assert set(_types(engine, override.assigned_resource_ids)) == {ResourceType.FIRE_TRUCK}
    assert "no unit type" in override.unit_review.type_substitution


# --- ranking: the automatic path's, not the lowest unit id ---------------------


def test_without_a_router_the_unit_in_the_incident_zone_is_picked(client, engine):
    held = _held(client, engine, zone="south")  # fire-02 is the south fire truck

    override = _assign(engine, held.decision_id)

    assert override.assigned_resource_ids == ["fire-02"]  # lowest id would have been fire-01
    review = override.unit_review
    assert review.ranking == "zone_then_id"
    assert "not configured" in review.fallback_reason
    codes = {u.resource_id: u.reason_code for u in review.units}
    assert codes["fire-02"] == "selected_same_zone"
    assert codes["fire-01"] == "other_zone"
    assert _selected(review) == override.assigned_resource_ids


@pytest.fixture
def router(monkeypatch):
    """A stub router in which the later a unit is listed, the faster it is."""
    calls: list[str] = []

    def fake_get(url, **kwargs):
        calls.append(url)
        sources = kwargs["params"]["sources"].split(";")
        durations = [[2000.0 - index * 60] for index in range(len(sources))]
        return httpx.Response(
            200, request=httpx.Request("GET", url),
            json={"code": "Ok", "durations": durations},
        )

    monkeypatch.setenv("JEVCITY_OSRM_URL", "https://router.invalid")
    monkeypatch.setattr("jevcity.routing.road_get", fake_get)
    return calls


def test_with_a_router_the_nearer_unit_is_picked(client, engine, router):
    held = _held(client, engine, zone="south")  # the zone rule alone would pick fire-02

    override = _assign(engine, held.decision_id)

    assert router, "the router must have been asked"
    assert override.assigned_resource_ids == ["fire-03"]  # last listed = fastest in the stub
    review = override.unit_review
    assert review.ranking == "road_time"
    by_id = {u.resource_id: u for u in review.units}
    assert by_id["fire-03"].reason_code == "selected_fastest"
    assert by_id["fire-02"].reason_code == "slower"
    assert by_id["fire-03"].estimated_travel_s < by_id["fire-02"].estimated_travel_s
    assert _selected(review) == override.assigned_resource_ids


def test_a_router_that_is_down_falls_back_to_zone_then_id(client, engine, monkeypatch):
    def boom(url, **kwargs):
        raise httpx.ConnectTimeout("slow")

    monkeypatch.setenv("JEVCITY_OSRM_URL", "https://router.invalid")
    monkeypatch.setattr("jevcity.routing.road_get", boom)
    held = _held(client, engine, zone="south")

    override = _assign(engine, held.decision_id)

    assert override.assigned_resource_ids == ["fire-02"]
    assert override.unit_review.ranking == "zone_then_id"
    assert "unavailable" in override.unit_review.fallback_reason


# --- shortage, priority, units already held ------------------------------------


def test_no_free_suitable_unit_assigns_nothing_and_states_the_shortage(
    client, engine, monkeypatch
):
    _laya_recommends(monkeypatch, ResourceType.TRAFFIC_MANAGEMENT_UNIT)  # table: fire_truck, ambulance
    held = _held(client, engine)
    _offline(engine, ResourceType.FIRE_TRUCK, ResourceType.AMBULANCE)

    override = _assign(engine, held.decision_id)  # no exception

    assert override.assigned_resource_ids == []
    assert override.state == DecisionState.OVERRIDE_ACTIVE
    assert any("nothing assigned" in r and "fire_truck" in r for r in override.reasons)
    assert override.unit_review.unavailable_types == [
        ResourceType.FIRE_TRUCK, ResourceType.AMBULANCE
    ]
    assert "nothing assigned" in _audit_reason(engine, held.decision_id)
    assert engine.simulation.incidents[held.incident_id].assigned_resource_ids == []
    assert engine.audit.validate_chain() is True


def test_a_suitable_laya_type_with_no_free_unit_does_not_fall_back_to_another_type(
    client, engine, monkeypatch
):
    """Same as the automatic path: a recommended type that suits is not widened."""
    _laya_recommends(monkeypatch, ResourceType.FIRE_TRUCK)
    held = _held(client, engine)
    _offline(engine, ResourceType.FIRE_TRUCK)

    override = _assign(engine, held.decision_id)

    assert override.assigned_resource_ids == []
    assert override.unit_review.unavailable_types == [ResourceType.FIRE_TRUCK]
    # the shortage note names what was actually tried: the recommended type, not "suitable"
    audit_reason = _audit_reason(engine, held.decision_id)
    note = "No free unit of the recommended type (fire_truck); nothing assigned."
    assert note in override.reasons
    assert note in audit_reason
    assert "suitable type" not in " ".join(override.reasons)
    assert "suitable type" not in audit_reason


def test_a_held_low_priority_incident_can_still_be_assigned_by_the_operator(client, engine):
    held = _held(client, engine, severity="LOW")
    assert held.priority.value == "LOW"

    override = _assign(engine, held.decision_id)

    assert override.assigned_resource_ids
    assert _selected(override.unit_review) == override.assigned_resource_ids


def test_units_the_incident_already_holds_are_kept_once_and_in_order(client, engine):
    assert client.post(
        "/api/simulation/start", json={"session_seed": 42, "scenario_seed": 7}
    ).status_code == 200
    response = client.post(
        "/api/simulation/incident",
        json={"incident_type": "fire", "zone": "east", "severity": "severe"},
    )
    original = engine.decisions[response.json()["decision_ids"][0]]
    assert original.state == DecisionState.AUTO_APPROVED and original.assigned_resource_ids

    override = _assign(engine, original.decision_id)

    assigned = override.assigned_resource_ids
    assert assigned[: len(original.assigned_resource_ids)] == original.assigned_resource_ids
    assert len(assigned) == len(set(assigned)) > len(original.assigned_resource_ids)
    ids = [u.resource_id for u in override.unit_review.units]
    assert len(ids) == len(set(ids))
    assert _selected(override.unit_review) == assigned


# --- audit, resolution ----------------------------------------------------------


def test_the_audit_chain_verifies_after_a_manual_assignment(client, engine, monkeypatch):
    _laya_recommends(monkeypatch, ResourceType.TRAFFIC_MANAGEMENT_UNIT)
    held = _held(client, engine)

    _assign(engine, held.decision_id)

    assert engine.audit.validate_chain() is True


def test_resolving_the_incident_releases_the_manually_assigned_units(
    client, engine, monkeypatch
):
    _laya_recommends(monkeypatch, ResourceType.TRAFFIC_MANAGEMENT_UNIT)
    held = _held(client, engine)
    override = _assign(engine, held.decision_id)
    assigned = override.assigned_resource_ids
    assert assigned
    pool = engine.simulation.pool
    assert all(pool.get(rid).status == ResourceStatus.ASSIGNED for rid in assigned)

    released = engine.resolve_incident(held.incident_id, operator_id="op-1", reason="done")

    assert released == sorted(assigned)
    assert all(pool.get(rid).status == ResourceStatus.AVAILABLE for rid in assigned)
    assert engine.simulation.incidents[held.incident_id].lifecycle == IncidentLifecycle.RESOLVED
    assert engine.audit.validate_chain() is True


# --- a rejected input is never assigned a unit ----------------------------------


def _rejected(client, engine):
    """A REJECTED_INPUT decision, made through the API the way a demo would."""
    assert client.post(
        "/api/simulation/start", json={"session_seed": 42, "scenario_seed": 7}
    ).status_code == 200
    response = client.post("/api/simulation/bad-data", json={"mode": "missing_fields"})
    assert response.status_code == 200, response.text
    record = engine.decisions[response.json()["decision_ids"][0]]
    assert record.state == DecisionState.REJECTED_INPUT
    return record


def test_assigning_a_rejected_input_assigns_nothing_and_substitutes_nothing(client, engine):
    rejected = _rejected(client, engine)

    response = client.post("/api/overrides", json={
        "operator_id": "op-1",
        "decision_id": rejected.decision_id,
        "override_type": "ASSIGN_RESOURCES",
        "reason": "dispatch a unit",
        "reason_code": "EXTERNAL_CONTEXT",
        "impact_ack": True,
        "context_code": "SCENE_REPORT",
    })

    assert response.status_code == 200, response.text
    override = engine.decisions[response.json()["decision_id"]]
    assert override.state == DecisionState.OVERRIDE_ACTIVE
    assert override.assigned_resource_ids == []
    assert override.unit_review.units == []
    assert override.unit_review.type_substitution is None
    assert any("rejected" in r and "no unit was assigned" in r for r in override.reasons)
    assert not any("policy table" in r for r in override.reasons)
    audit_reason = _audit_reason(engine, rejected.decision_id)
    assert "rejected" in audit_reason and "policy table" not in audit_reason
    assert engine.simulation.incidents[rejected.incident_id].assigned_resource_ids == []
    assert all(
        u.status == ResourceStatus.AVAILABLE for u in engine.simulation.pool.all()
    )
    assert engine.audit.validate_chain() is True


def test_the_preview_of_a_rejected_input_says_no_unit_would_be_assigned(client, engine):
    rejected = _rejected(client, engine)

    preview = client.post(
        "/api/overrides/impact",
        json={"decision_id": rejected.decision_id, "override_type": "ASSIGN_RESOURCES"},
    )

    assert preview.status_code == 200, preview.text
    assert preview.json()["tier"] == "HIGH"
    assert preview.json()["projected"]["available_recommended"] == 0
    assert "rejected" in preview.json()["warning"].lower()


# --- the impact preview agrees with what apply does -----------------------------


def _preview(client, decision_id: str) -> dict:
    response = client.post(
        "/api/overrides/impact",
        json={"decision_id": decision_id, "override_type": "ASSIGN_RESOURCES"},
    )
    assert response.status_code == 200, response.text
    return response.json()


def test_preview_counts_the_table_types_apply_will_use(client, engine, monkeypatch):
    _laya_recommends(monkeypatch, ResourceType.TRAFFIC_MANAGEMENT_UNIT)  # wrong for a fire
    held = _held(client, engine)
    _offline(engine, ResourceType.TRAFFIC_MANAGEMENT_UNIT)
    free_fire_trucks = len(engine.simulation.pool.available(ResourceType.FIRE_TRUCK))

    preview = _preview(client, held.decision_id)
    override = _assign(engine, held.decision_id)

    assert preview["tier"] == "HIGH"
    assert preview["projected"]["available_recommended"] == free_fire_trucks > 0
    assert "traffic_management_unit" in preview["warning"]  # what Laya recommended
    assert "not suitable for fire" in preview["warning"]
    assert "policy table used fire_truck" in preview["warning"]
    assert "Suitable types: fire_truck, ambulance." in preview["warning"]
    assert "Recommended types" not in preview["warning"]  # those are not Laya's
    assert preview["projected"]["recommended_types"] == "fire_truck,ambulance"
    assert override.unit_review.type_substitution in preview["warning"]
    assert override.unit_review.type_substitution == preview["projected"]["type_substitution"]
    # the count says "a unit is free", and apply took one of the counted type
    assert override.assigned_resource_ids
    assert set(_types(engine, override.assigned_resource_ids)) == {ResourceType.FIRE_TRUCK}


def test_preview_says_none_when_only_the_unsuitable_laya_type_is_free(
    client, engine, monkeypatch
):
    _laya_recommends(monkeypatch, ResourceType.TRAFFIC_MANAGEMENT_UNIT)
    held = _held(client, engine)
    _offline(engine, ResourceType.FIRE_TRUCK, ResourceType.AMBULANCE)
    assert engine.simulation.pool.available(ResourceType.TRAFFIC_MANAGEMENT_UNIT)

    preview = _preview(client, held.decision_id)
    override = _assign(engine, held.decision_id)

    assert override.assigned_resource_ids == []
    assert preview["projected"]["available_recommended"] == 0
    assert preview["tier"] == "HIGH"


def test_preview_does_not_take_the_minimum_across_types(client, engine):
    held = _held(client, engine)
    # two types that both suit a fire; the first has no free unit, the second has
    engine.decisions[held.decision_id] = held.model_copy(update={
        "recommended_resources": [ResourceType.FIRE_TRUCK, ResourceType.AMBULANCE]
    })
    _offline(engine, ResourceType.FIRE_TRUCK)
    free_ambulances = len(engine.simulation.pool.available(ResourceType.AMBULANCE))

    preview = _preview(client, held.decision_id)
    override = _assign(engine, held.decision_id)

    assert preview["projected"]["available_recommended"] == free_ambulances > 0
    assert set(_types(engine, override.assigned_resource_ids)) == {ResourceType.AMBULANCE}


def test_a_shortage_in_the_substituted_table_types_is_worded_as_the_table(
    client, engine, monkeypatch
):
    _laya_recommends(monkeypatch, ResourceType.TRAFFIC_MANAGEMENT_UNIT)
    held = _held(client, engine)
    _offline(engine, ResourceType.FIRE_TRUCK, ResourceType.AMBULANCE)

    override = _assign(engine, held.decision_id)

    note = "No free unit of the policy table types (fire_truck, ambulance); nothing assigned."
    assert note in override.reasons
    assert note in _audit_reason(engine, held.decision_id)
    assert override.unit_review.unavailable_types == [
        ResourceType.FIRE_TRUCK, ResourceType.AMBULANCE
    ]
    assert "suitable type" not in " ".join(override.reasons)


# --- a route selector that declines falls back to the policy table --------------


def test_a_route_selector_that_returns_none_falls_back_to_the_table(client, engine):
    held = _held(client, engine, zone="south")
    engine.override_route_selector = lambda _engine, _original: None

    override = _assign(engine, held.decision_id)  # no AttributeError

    assert override.assigned_resource_ids == ["fire-02"]  # the table's ranking, zone first
    assert override.unit_review.ranking == "zone_then_id"
    assert _selected(override.unit_review) == override.assigned_resource_ids
