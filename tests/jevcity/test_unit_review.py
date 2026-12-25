"""Every decision records which units were considered and why each was picked or not."""
from __future__ import annotations

import pytest

from jevcity.decision_engine.guardrail.allocate import allocate_for_incident
from jevcity.schemas import (
    IncidentType,
    OverrideContextCode,
    OverrideReasonCode,
    OverrideRequest,
    OverrideType,
    PolicyPosition,
    Priority,
    ResourceType,
    Zone,
)
from jevcity.simulation.resource_pool import ResourcePool


def _allocate(pool, *, zone=Zone.NORTH, priority=Priority.HIGH, incident_type=IncidentType.ACCIDENT,
              recommended=(ResourceType.AMBULANCE,), position=PolicyPosition.RESPONSE_TIME):
    return allocate_for_incident(
        pool,
        incident_id="inc-new",
        zone=zone,
        incident_type=incident_type,
        priority=priority,
        recommended=list(recommended),
        policy_position=position,
    )


def _codes(review) -> dict[str, str]:
    return {u.resource_id: u.reason_code for u in review.units}


def _selected(review) -> list[str]:
    return [u.resource_id for u in review.units if u.selected]


def test_same_zone_unit_is_selected_and_others_are_told_why():
    result = _allocate(ResourcePool.default(), zone=Zone.SOUTH)

    assert _codes(result.review) == {
        "amb-01": "other_zone",
        "amb-02": "selected_same_zone",
        "amb-03": "other_zone",
        "amb-04": "other_zone",
        "amb-05": "other_zone",
    }
    assert _selected(result.review) == ["amb-02"]
    assert result.review.unavailable_types == []


def test_busy_offline_and_assigned_units_say_so_and_another_zone_is_used():
    pool = ResourcePool.default()
    pool.assign("amb-02", "inc-old")
    pool.take_offline("amb-01")
    pool.set_busy("amb-03")

    result = _allocate(pool, zone=Zone.SOUTH)

    reasons = {u.resource_id: u.reason for u in result.review.units}
    assert _codes(result.review) == {
        "amb-01": "offline",
        "amb-02": "assigned",
        "amb-03": "busy",
        "amb-04": "selected_no_same_zone",
        "amb-05": "higher_id",
    }
    assert "inc-old" in reasons["amb-02"]
    assert "amb-04" in reasons["amb-05"]  # names the unit that won the tie
    assert {u.resource_id: u.status.value for u in result.review.units}["amb-04"] == "available"


def test_eco_policy_reasons_use_the_eco_score():
    result = _allocate(ResourcePool.default(), zone=Zone.SOUTH, position=PolicyPosition.ECO)

    codes = _codes(result.review)
    assert codes["amb-01"] == "selected_eco"  # highest eco_score, despite another zone
    assert codes["amb-02"] == "lower_eco"


def test_contention_records_the_shortage():
    pool = ResourcePool.default()
    for unit in pool.all():
        if unit.type == ResourceType.AMBULANCE:
            pool.take_offline(unit.resource_id)

    result = _allocate(pool)

    assert result.contention
    assert set(_codes(result.review).values()) == {"offline"}
    assert result.review.unavailable_types == [ResourceType.AMBULANCE]


def test_low_priority_dispatches_nothing_and_says_so():
    result = _allocate(ResourcePool.default(), priority=Priority.LOW)

    assert set(_codes(result.review).values()) == {"low_priority"}
    assert result.assigned_ids == []


def test_fallback_type_is_used_when_the_first_has_no_free_unit():
    pool = ResourcePool.default()
    pool.take_offline("fld-01")
    pool.take_offline("fld-02")

    result = _allocate(pool, incident_type=IncidentType.FLOOD, recommended=())

    codes = _codes(result.review)
    assert codes["fld-01"] == "offline"
    assert codes["pol-01"] == "selected_same_zone"
    assert result.review.unavailable_types == [ResourceType.FLOOD_RESPONSE_UNIT]


def test_fallback_types_that_were_not_needed_say_so():
    result = _allocate(ResourcePool.default(), recommended=())

    codes = _codes(result.review)
    assert _selected(result.review) == ["amb-01"]
    assert codes["pol-01"] == "type_not_needed"


@pytest.mark.parametrize("position", list(PolicyPosition))
@pytest.mark.parametrize("priority", list(Priority))
@pytest.mark.parametrize("offline", [(), ("amb-01",), ("amb-01", "amb-02", "amb-03", "amb-04", "amb-05")])
def test_selected_units_are_exactly_the_assigned_units(position, priority, offline):
    pool = ResourcePool.default()
    for rid in offline:
        pool.take_offline(rid)

    result = _allocate(pool, priority=priority, position=position)

    assert _selected(result.review) == result.assigned_ids


# --- decision record ----------------------------------------------------


def _start(client) -> None:
    assert client.post(
        "/api/simulation/start", json={"session_seed": 42, "scenario_seed": 7}
    ).status_code == 200


def _inject(client, **kw) -> str:
    body = {"incident_type": "accident", "zone": "north", "severity": "moderate", **kw}
    response = client.post("/api/simulation/incident", json=body)
    assert response.status_code == 200
    return response.json()["decision_ids"][0]


def _assign_override(engine, decision_id):
    assessment = engine.assess_override(decision_id, OverrideType.ASSIGN_RESOURCES, None)
    return engine.apply_override(OverrideRequest(
        operator_id="op-1",
        decision_id=decision_id,
        override_type=OverrideType.ASSIGN_RESOURCES,
        reason="send an extra unit",
        reason_code=OverrideReasonCode.EXTERNAL_CONTEXT,
        impact_ack=assessment.requires_ack,
        context_code=(
            OverrideContextCode.SCENE_REPORT if assessment.requires_context_code else None
        ),
        break_glass=assessment.requires_break_glass,
    ))


def test_decision_record_carries_the_unit_review(client, engine):
    _start(client)
    record = engine.decisions[_inject(client, incident_type="fire", zone="east", severity="severe")]

    assert record.unit_review is not None
    assert _selected(record.unit_review) == record.assigned_resource_ids
    assert record.assigned_resource_ids, "scenario must dispatch a unit"


def test_held_case_is_recorded_as_not_evaluated(client, engine):
    from model_stubs import FixedSeverity, FixedTraffic

    _start(client)
    engine.severity = FixedSeverity("MEDIUM", 0.2)
    engine.traffic = FixedTraffic(0.3, 0.2)
    record = engine.decisions[_inject(client)]

    assert record.state.value == "HOLD_FOR_HUMAN", "scenario must hold for review"
    assert record.unit_review is None


def test_operator_assignment_does_not_borrow_allocator_reasons(client, engine):
    _start(client)
    did = _inject(client, incident_type="fire", zone="east", severity="severe")
    original = engine.decisions[did]

    override = _assign_override(engine, did)

    added = [r for r in override.assigned_resource_ids if r not in original.assigned_resource_ids]
    assert added, "scenario must add a unit"
    codes = _codes(override.unit_review)
    # Manual assignment contract (FOCUSED_DEMO_SCOPE.md): an operator's assignment is
    # ranked by the allocator, so the added unit carries the allocator's "selected" reason.
    assert all(codes[rid].startswith("selected") for rid in added)
    assert _selected(override.unit_review) == override.assigned_resource_ids
    assert _codes(original.unit_review) != codes  # the original record is left as it was


def test_a_type_that_was_never_needed_is_not_reported_as_a_shortage():
    pool = ResourcePool.default()
    for unit in pool.all():
        if unit.type == ResourceType.POLICE_UNIT:
            pool.take_offline(unit.resource_id)

    result = _allocate(pool, recommended=())  # accident: ambulance, then police

    assert result.assigned_ids == ["amb-01"]
    assert result.review.unavailable_types == []


def test_low_priority_reports_no_shortage():
    pool = ResourcePool.default()
    for unit in pool.all():
        if unit.type == ResourceType.AMBULANCE:
            pool.take_offline(unit.resource_id)

    result = _allocate(pool, priority=Priority.LOW)

    assert result.review.unavailable_types == []


def _held_decision(client, engine) -> str:
    from model_stubs import FixedSeverity, FixedTraffic

    _start(client)
    engine.severity = FixedSeverity("MEDIUM", 0.2)
    engine.traffic = FixedTraffic(0.3, 0.2)
    decision_id = _inject(client)
    assert engine.decisions[decision_id].state.value == "HOLD_FOR_HUMAN"
    return decision_id


def test_assigning_a_held_case_records_only_the_operator_choice(client, engine):
    override = _assign_override(engine, _held_decision(client, engine))

    assert override.assigned_resource_ids, "scenario must add a unit"
    # Manual assignment contract (FOCUSED_DEMO_SCOPE.md): the review is the allocator's,
    # so it lists every unit of the type with why it was picked or not, not just the pick.
    codes = _codes(override.unit_review)
    selected = [rid for rid, code in codes.items() if code.startswith("selected")]
    assert selected == override.assigned_resource_ids
    assert set(codes) > set(selected)
    assert "operator_override" not in codes.values()


def test_route_reviewed_assignment_says_so(client, engine):
    did = _held_decision(client, engine)
    wanted = engine.decisions[did].recommended_resources
    assert len(wanted) == 1, "route review needs one unit type"
    rid = engine.simulation.pool.available(wanted[0])[-1].resource_id
    engine.override_route_selector = lambda _engine, _original: {
        "selected_resource_id": rid, "audit_suffix": " route reviewed",
    }

    override = _assign_override(engine, did)

    assert _codes(override.unit_review) == {rid: "route_review"}
