"""A report outside the service area is held for a human by its own deterministic rule.

Contract: docs/jevcity/FOCUSED_DEMO_SCOPE.md, "Service area contract". Outside means more
than JEVCITY_SERVICE_RADIUS_KM (default 50) from the Peshawar service centre, or more than
15 km from the centroid of the zone the report names. Held, not rejected.
"""
from __future__ import annotations

import copy

import pytest

from jevcity.api.app import build_engine, create_app
from jevcity.decision_engine.laya_adapter.adapter import LayaAdapter
from jevcity.feeds.base import haversine_km
from jevcity.schemas import (
    DecisionState,
    LayaMode,
    LayaStatus,
    OverrideContextCode,
    OverrideReasonCode,
    OverrideRequest,
    OverrideType,
)

RULE = "R-LOCATION-OUTSIDE-SERVICE-AREA-01"
CENTRE = (34.0151, 71.5249)
CENTRAL_ZONE = (34.007, 71.575)  # zone centroid pinned by the contract's 15 km test
KM_PER_DEGREE = 111.195  # great-circle km per degree of latitude on the 6371 km sphere

KARACHI = (24.86, 67.01)
LAHORE = (31.52, 74.36)


def _km_north_of_centre(km: float) -> tuple[float, float]:
    return (CENTRE[0] + km / KM_PER_DEGREE, CENTRE[1])


def _start(client) -> None:
    assert client.post(
        "/api/simulation/start", json={"session_seed": 42, "scenario_seed": 7}
    ).status_code == 200


def _inject(client, engine, *, lat=None, lon=None, zone="east"):
    body = {"incident_type": "fire", "zone": zone, "severity": "severe"}
    if lat is not None:
        body.update(lat=lat, lon=lon)
    response = client.post("/api/simulation/incident", json=body)
    assert response.status_code == 200, response.text
    return engine.decisions[response.json()["decision_ids"][0]]


def _text(record) -> str:
    return " ".join(record.reasons)


# --- the rule holds out-of-area reports ----------------------------------


@pytest.mark.parametrize(("name", "point"), [("Karachi", KARACHI), ("Lahore", LAHORE)])
def test_far_city_with_a_local_zone_is_held_with_the_distance(client, engine, name, point):
    _start(client)

    record = _inject(client, engine, lat=point[0], lon=point[1], zone="north")

    assert record.state == DecisionState.HOLD_FOR_HUMAN, name
    assert record.assigned_resource_ids == []
    assert RULE in record.matched_rules
    centre_km = haversine_km(*CENTRE, *point)
    assert f"{centre_km:.1f} km" in _text(record)


def test_in_area_report_is_dispatched_as_before(client, engine):
    _start(client)

    record = _inject(client, engine)  # generator puts it near the east zone centroid

    assert record.state == DecisionState.AUTO_APPROVED
    assert record.assigned_resource_ids
    assert RULE not in record.matched_rules


def test_in_area_decision_equals_the_decision_without_coordinates(client, engine):
    """Without coordinates the rule cannot apply, so that decision is the pre-change one."""
    _start(client)
    record = _inject(client, engine)
    incident = engine.simulation.incidents[record.incident_id]

    def redo():
        return engine.decide_for(
            incident.incident_id,
            pool=copy.deepcopy(engine.simulation.pool),
            adapter=engine.adapter,
            dry_run=True,
        )

    with_coordinates = redo()
    incident.lat = incident.lon = None
    without_coordinates = redo()

    assert with_coordinates.state == without_coordinates.state
    assert with_coordinates.priority == without_coordinates.priority
    assert with_coordinates.matched_rules == without_coordinates.matched_rules
    assert with_coordinates.reasons == without_coordinates.reasons
    assert with_coordinates.assigned_resource_ids == without_coordinates.assigned_resource_ids


def test_a_point_60_km_out_is_held_for_both_distances(client, engine):
    _start(client)
    lat, lon = _km_north_of_centre(60)

    record = _inject(client, engine, lat=lat, lon=lon, zone="central")

    assert record.state == DecisionState.HOLD_FOR_HUMAN
    assert RULE in record.matched_rules
    text = _text(record)
    assert f"{haversine_km(*CENTRE, lat, lon):.1f} km" in text
    assert f"{haversine_km(*CENTRAL_ZONE, lat, lon):.1f} km" in text
    assert "service radius" in text and "zone" in text


def test_40_km_out_is_inside_the_radius_but_held_for_its_stated_zone(client, engine):
    _start(client)
    lat, lon = _km_north_of_centre(40)

    record = _inject(client, engine, lat=lat, lon=lon, zone="central")

    assert record.state == DecisionState.HOLD_FOR_HUMAN
    assert RULE in record.matched_rules
    text = _text(record)
    assert f"{haversine_km(*CENTRAL_ZONE, lat, lon):.1f} km" in text
    assert "service radius" not in text  # 40 km is inside the default 50 km radius


def test_a_point_inside_the_radius_and_near_its_zone_passes(client, engine):
    _start(client)
    lat, lon = CENTRAL_ZONE[0] + 0.05, CENTRAL_ZONE[1]  # about 5.6 km from the centroid

    record = _inject(client, engine, lat=lat, lon=lon, zone="central")

    assert RULE not in record.matched_rules
    assert record.state == DecisionState.AUTO_APPROVED


def test_distances_have_one_decimal(client, engine):
    _start(client)

    record = _inject(client, engine, lat=KARACHI[0], lon=KARACHI[1], zone="north")

    reason = next(r for r in record.reasons if "service radius" in r)
    assert f"{haversine_km(*CENTRE, *KARACHI):.1f} km" in reason
    assert f"{haversine_km(*CENTRE, *KARACHI):.2f} km" not in reason


# --- JEVCITY_SERVICE_RADIUS_KM -------------------------------------------


def test_default_radius_is_50_km(engine):
    assert engine.service_radius_km == 50.0


def test_radius_comes_from_the_environment(monkeypatch):
    monkeypatch.setenv("JEVCITY_SERVICE_RADIUS_KM", "100")
    eng = build_engine()
    assert eng.service_radius_km == 100.0
    eng.audit.close()


def test_a_bigger_radius_lets_a_60_km_point_pass_the_radius_test(monkeypatch):
    monkeypatch.setenv("JEVCITY_SERVICE_RADIUS_KM", "100")
    eng = build_engine()
    from fastapi.testclient import TestClient

    with TestClient(create_app(eng)) as client:
        _start(client)
        lat, lon = _km_north_of_centre(60)
        record = _inject(client, eng, lat=lat, lon=lon, zone="central")
    eng.audit.close()

    assert RULE in record.matched_rules  # still more than 15 km from its zone centroid
    text = _text(record)
    assert "service radius" not in text
    assert f"{haversine_km(*CENTRAL_ZONE, lat, lon):.1f} km" in text


@pytest.mark.parametrize("raw", ["abc", "", "  ", "0", "-5", "nan", "inf", "-inf", "50km"])
def test_invalid_radius_fails_startup_with_a_clear_error(monkeypatch, raw):
    monkeypatch.setenv("JEVCITY_SERVICE_RADIUS_KM", raw)

    with pytest.raises(ValueError, match="JEVCITY_SERVICE_RADIUS_KM"):
        build_engine()
    with pytest.raises(ValueError, match="JEVCITY_SERVICE_RADIUS_KM"):
        create_app()


# --- coordinates missing, odd coordinates, every Laya mode ----------------


def test_a_report_without_coordinates_is_inside_by_construction(client, engine):
    _start(client)
    record = _inject(client, engine)
    incident = engine.simulation.incidents[record.incident_id]
    incident.lat = incident.lon = None

    again = engine.decide_for(
        incident.incident_id,
        pool=copy.deepcopy(engine.simulation.pool),
        adapter=engine.adapter,
        dry_run=True,
    )

    assert RULE not in again.matched_rules


def test_a_non_finite_coordinate_does_not_crash_and_does_not_hold(client, engine):
    _start(client)
    record = _inject(client, engine)
    incident = engine.simulation.incidents[record.incident_id]
    incident.lat = float("nan")  # the request models reject this; guard anyway

    again = engine.decide_for(
        incident.incident_id,
        pool=copy.deepcopy(engine.simulation.pool),
        adapter=engine.adapter,
        dry_run=True,
    )

    assert RULE not in again.matched_rules


def test_rule_applies_when_laya_is_unavailable(client, engine):
    """Every mode: a Laya outage would otherwise end in MODEL_DEGRADED with units dispatched."""
    engine.adapter = LayaAdapter(mode=LayaMode.MOCK, force_status=LayaStatus.TIMEOUT)
    _start(client)

    record = _inject(client, engine, lat=KARACHI[0], lon=KARACHI[1], zone="north")

    assert record.state == DecisionState.HOLD_FOR_HUMAN
    assert RULE in record.matched_rules
    assert record.assigned_resource_ids == []


# --- the operator can still dispatch a held, out-of-area incident ----------


def test_operator_can_assign_units_to_a_held_out_of_area_incident(client, engine):
    _start(client)
    record = _inject(client, engine, lat=KARACHI[0], lon=KARACHI[1], zone="north")
    assert record.state == DecisionState.HOLD_FOR_HUMAN
    assessment = engine.assess_override(record.decision_id, OverrideType.ASSIGN_RESOURCES, None)

    override = engine.apply_override(OverrideRequest(
        operator_id="op-1",
        decision_id=record.decision_id,
        override_type=OverrideType.ASSIGN_RESOURCES,
        reason="Real emergency just outside the area; dispatching.",
        reason_code=OverrideReasonCode.EXTERNAL_CONTEXT,
        impact_ack=assessment.requires_ack,
        context_code=OverrideContextCode.SCENE_REPORT,
    ))

    assert override.state == DecisionState.OVERRIDE_ACTIVE
    assert override.assigned_resource_ids
    assert RULE in override.matched_rules
    assert engine.audit.validate_chain() is True
