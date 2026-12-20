"""Units are ranked by estimated road time when a router is configured, else by zone."""
from __future__ import annotations

import httpx
import pytest

from jevcity.decision_engine.guardrail.allocate import TravelEstimate, allocate_for_incident
from jevcity.schemas import IncidentType, PolicyPosition, Priority, ResourceType, Zone
from jevcity.simulation.resource_pool import ResourcePool


def _allocate(travel, *, pool=None, position=PolicyPosition.RESPONSE_TIME, priority=Priority.HIGH):
    return allocate_for_incident(
        pool or ResourcePool.default(),
        incident_id="inc-new",
        zone=Zone.SOUTH,
        incident_type=IncidentType.ACCIDENT,
        priority=priority,
        recommended=[ResourceType.AMBULANCE],
        policy_position=position,
        travel=travel,
    )


def _times(**seconds) -> TravelEstimate:
    return TravelEstimate(
        {rid.replace("_", "-"): value for rid, value in seconds.items()}, "simulation"
    )


def _codes(review) -> dict[str, str]:
    return {u.resource_id: u.reason_code for u in review.units}


def test_fastest_unit_wins_even_from_another_zone():
    result = _allocate(_times(amb_01=600, amb_02=900, amb_03=300, amb_04=700, amb_05=800))

    assert result.assigned_ids == ["amb-03"]  # amb-02 is the one in the south zone
    assert result.review.ranking == "road_time"
    assert result.review.position_source == "simulation"
    codes = _codes(result.review)
    assert codes["amb-03"] == "selected_fastest"
    assert codes["amb-02"] == "slower"
    reasons = {u.resource_id: u.reason for u in result.review.units}
    assert "5.0 min" in reasons["amb-03"]
    assert "15.0 min" in reasons["amb-02"] and "amb-03" in reasons["amb-02"]
    assert {u.resource_id: u.estimated_travel_s for u in result.review.units}["amb-02"] == 900


def test_equal_times_are_broken_by_unit_id():
    result = _allocate(_times(amb_01=300, amb_02=300))

    assert result.assigned_ids == ["amb-01"]
    assert _codes(result.review)["amb-02"] == "higher_id"


def test_units_without_an_estimate_rank_last():
    result = _allocate(_times(amb_04=2000))

    assert result.assigned_ids == ["amb-04"]
    codes = _codes(result.review)
    assert codes["amb-01"] == codes["amb-02"] == "no_route_estimate"


def test_without_any_estimate_the_zone_rule_applies_and_says_why():
    travel = TravelEstimate({}, "simulation", "Road routing is not configured.")

    result = _allocate(travel)

    assert result.assigned_ids == ["amb-02"]
    assert result.review.ranking == "zone_then_id"
    assert result.review.fallback_reason == "Road routing is not configured."


def test_eco_policy_ignores_road_time():
    result = _allocate(_times(amb_02=10, amb_01=900), position=PolicyPosition.ECO)

    assert result.assigned_ids == ["amb-01"]
    assert result.review.ranking == "eco_score"
    assert result.review.fallback_reason is None


def test_low_priority_has_no_ranking():
    result = _allocate(_times(amb_01=10), priority=Priority.LOW)

    assert result.review.ranking is None
    assert result.assigned_ids == []


@pytest.mark.parametrize("position", list(PolicyPosition))
@pytest.mark.parametrize("priority", list(Priority))
def test_selected_units_match_assigned_units_with_times(position, priority):
    result = _allocate(_times(amb_04=60, amb_05=30), position=position, priority=priority)

    assert [u.resource_id for u in result.review.units if u.selected] == result.assigned_ids


# --- engine with a stubbed router -----------------------------------------


@pytest.fixture
def router(monkeypatch):
    """Configure a router whose later-listed sources are faster; record every call."""
    state = {"calls": [], "reply": None}

    def fake_get(url, **kwargs):
        state["calls"].append(url)
        if state["reply"] is not None:
            return state["reply"](url)
        sources = kwargs["params"]["sources"].split(";")
        durations = [[2000.0 - index * 60] for index in range(len(sources))]
        return httpx.Response(
            200, request=httpx.Request("GET", url),
            json={"code": "Ok", "durations": durations},
        )

    monkeypatch.setenv("JEVCITY_OSRM_URL", "https://router.invalid")
    monkeypatch.setattr("jevcity.routing.httpx.get", fake_get)
    return state


def _inject(client, engine, **kw):
    body = {"incident_type": "accident", "zone": "north", "severity": "moderate", **kw}
    response = client.post("/api/simulation/incident", json=body)
    assert response.status_code == 200
    return engine.decisions[response.json()["decision_ids"][0]]


def _decide(client, engine, **kw):
    assert client.post(
        "/api/simulation/start", json={"session_seed": 42, "scenario_seed": 7}
    ).status_code == 200
    return _inject(client, engine, **kw)


def test_no_router_configured_keeps_the_zone_rule(client, engine, monkeypatch):
    def unexpected(*args, **kwargs):
        raise AssertionError("no router is configured")

    monkeypatch.setattr("jevcity.routing.httpx.get", unexpected)
    record = _decide(client, engine)

    assert record.unit_review.ranking == "zone_then_id"
    assert "not configured" in record.unit_review.fallback_reason
    selected = next(u for u in record.unit_review.units if u.selected)
    assert selected.zone == Zone.NORTH
    assert selected.estimated_travel_s is None


def test_engine_dispatches_the_fastest_unit(client, engine, router):
    record = _decide(client, engine)

    assert record.assigned_resource_ids == ["amb-05"]  # last ambulance listed
    assert record.unit_review.ranking == "road_time"
    assert len(router["calls"]) == 1


def test_router_timeout_falls_back_and_is_not_retried_at_once(client, engine, router):
    def boom(url):
        raise httpx.ConnectTimeout("slow")

    router["reply"] = boom
    first = _decide(client, engine)
    second = _inject(client, engine, zone="south")

    assert first.unit_review.ranking == "zone_then_id"
    assert "unavailable" in first.unit_review.fallback_reason
    assert second.unit_review.ranking == "zone_then_id"
    assert len(router["calls"]) == 1


@pytest.mark.parametrize("payload", [
    {"code": "NoSegment"},
    {"code": "Ok", "durations": [[1.0]]},
    {"code": "Ok", "durations": None},
])
def test_bad_router_reply_falls_back(client, engine, router, payload):
    router["reply"] = lambda url: httpx.Response(
        200, request=httpx.Request("GET", url), json=payload
    )

    record = _decide(client, engine)

    assert record.unit_review.ranking == "zone_then_id"
    assert "unavailable" in record.unit_review.fallback_reason


def test_negative_duration_is_rejected(client, engine, router):
    def negative(url):
        count = url.split("/driving/")[1].count(";")
        return httpx.Response(
            200, request=httpx.Request("GET", url),
            json={"code": "Ok", "durations": [[-1.0]] * count},
        )

    router["reply"] = negative
    record = _decide(client, engine)

    assert record.unit_review.ranking == "zone_then_id"


def test_position_off_the_road_map_is_not_reported_as_an_outage(client, engine, router):
    router["reply"] = lambda url: httpx.Response(
        400, request=httpx.Request("GET", url), json={"code": "NoSegment"}
    )

    record = _decide(client, engine)

    assert record.unit_review.ranking == "zone_then_id"
    assert "to a road" in record.unit_review.fallback_reason


def test_unreachable_unit_has_no_estimate(client, engine, router):
    def one_unreachable(url):
        count = url.split("/driving/")[1].count(";")
        durations = [[None]] + [[100.0]] * (count - 1)
        return httpx.Response(
            200, request=httpx.Request("GET", url),
            json={"code": "Ok", "durations": durations},
        )

    router["reply"] = one_unreachable
    record = _decide(client, engine)

    assert record.assigned_resource_ids == ["amb-02"]
    assert _codes(record.unit_review)["amb-01"] == "no_route_estimate"


def test_same_trip_is_not_requested_twice(client, engine, router):
    record = _decide(client, engine)
    incident = engine.simulation.incidents[record.incident_id]
    units = engine.simulation.pool.available()

    again = engine.travel_times(units, incident)

    assert len(router["calls"]) == 1
    assert again.seconds and again.fallback_reason is None
