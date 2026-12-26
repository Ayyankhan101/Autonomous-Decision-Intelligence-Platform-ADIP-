"""Road previews are read-only, assignment-bound and fail closed."""
from datetime import UTC, datetime

import httpx
import pytest

from jevcity.schemas import IncidentRecord, IncidentType, Zone


def assigned(engine):
    now = datetime.now(UTC)
    incident = IncidentRecord(
        incident_id="route-test", incident_type=IncidentType.ACCIDENT,
        zone=Zone.NORTH, first_seen_simulated=now, latest_simulated=now,
        assigned_resource_ids=["amb-01"],
    )
    engine.simulation.incidents[incident.incident_id] = incident
    engine.simulation.pool.assign("amb-01", incident.incident_id)
    return "/api/incidents/route-test/routes/amb-01"


def test_provider_disabled(client, engine, monkeypatch):
    monkeypatch.delenv("JEVCITY_OSRM_URL", raising=False)
    url = assigned(engine)
    result = client.get(url).json()
    assert result["status"] == "unavailable"
    assert result["geometry"] is None


def test_fastest_returned_alternative_and_no_mutation(client, engine, monkeypatch):
    url = assigned(engine)
    monkeypatch.setenv("JEVCITY_OSRM_URL", "https://router.invalid")
    geometry = {"type": "LineString", "coordinates": [[71.56, 34.03], [71.57, 34.04]]}
    before = engine.simulation.pool.get("amb-01").model_dump()
    def fake_get(url, **kwargs):
        assert kwargs["params"]["alternatives"] == "true"
        return httpx.Response(200, request=httpx.Request("GET", url), json={
            "code": "Ok", "routes": [
                {"geometry": geometry, "distance": 1000, "duration": 300},
                {"geometry": geometry, "distance": 2000, "duration": 200},
            ],
        })
    monkeypatch.setattr("jevcity.routing.road_get", fake_get)
    response = client.get(url)
    assert response.status_code == 200
    result = response.json()
    assert result["status"] == "ok"
    assert result["duration_s"] == 200
    assert result["distance_m"] == 2000
    assert result["position_source"] == "simulation"
    assert result["alternatives_considered"] == 2
    assert result["geometry"] == geometry
    assert engine.simulation.pool.get("amb-01").model_dump() == before


def test_unassigned_unit_does_not_contact_provider(client, engine, monkeypatch):
    assigned(engine)
    monkeypatch.setenv("JEVCITY_OSRM_URL", "https://router.invalid")
    def unexpected(*args, **kwargs):
        raise AssertionError("provider must not be contacted")
    monkeypatch.setattr("jevcity.routing.road_get", unexpected)
    response = client.get("/api/incidents/route-test/routes/amb-02")
    assert response.json()["status"] == "unavailable"
    assert client.get("/api/incidents/missing/routes/amb-01").status_code == 404


def test_stale_assignment_is_discarded(client, engine, monkeypatch):
    url = assigned(engine)
    monkeypatch.setenv("JEVCITY_OSRM_URL", "https://router.invalid")
    def fake_get(url, **kwargs):
        with engine.lock:
            engine.simulation.pool.release("amb-01")
        return httpx.Response(200, request=httpx.Request("GET", url), json={
            "code": "Ok", "routes": [{
                "geometry": {"type": "LineString", "coordinates": [[71.56, 34.03], [71.57, 34.04]]},
                "distance": 1000, "duration": 200,
            }],
        })
    monkeypatch.setattr("jevcity.routing.road_get", fake_get)
    result = client.get(url).json()
    assert result["status"] == "unavailable"
    assert result["geometry"] is None


def test_provider_failure_is_explicit(client, engine, monkeypatch):
    url = assigned(engine)
    monkeypatch.setenv("JEVCITY_OSRM_URL", "https://router.invalid")
    def fake_get(url, **kwargs):
        raise httpx.ConnectError("offline")
    monkeypatch.setattr("jevcity.routing.road_get", fake_get)
    assert client.get(url).json()["status"] == "unavailable"


# --- the preview and the decisions share one back-off (platform-5) ---------------------------


def _count_calls(monkeypatch, reply):
    calls = []

    def fake_get(url, **kwargs):
        calls.append(url)
        return reply(url)

    monkeypatch.setattr("jevcity.routing.road_get", fake_get)
    return calls


def _json(status, body):
    return lambda url: httpx.Response(status, request=httpx.Request("GET", url), json=body)


def test_a_failed_preview_arms_the_back_off_and_the_next_one_does_not_ask(
    client, engine, monkeypatch
):
    url = assigned(engine)
    monkeypatch.setenv("JEVCITY_OSRM_URL", "https://router.invalid")
    calls = _count_calls(monkeypatch, _json(500, {}))

    first = client.get(url).json()
    second = client.get(url).json()

    assert first["status"] == second["status"] == "unavailable"
    assert "unavailable" in second["reason"]
    assert len(calls) == 1
    assert engine.travel_times.cooling_down()


def test_a_preview_is_skipped_while_decisions_have_the_router_cooling_down(
    client, engine, monkeypatch
):
    url = assigned(engine)
    monkeypatch.setenv("JEVCITY_OSRM_URL", "https://router.invalid")
    calls = _count_calls(monkeypatch, _json(200, {}))
    engine.travel_times.mark_failed()

    assert client.get(url).json()["status"] == "unavailable"
    assert calls == []


@pytest.mark.parametrize("body", [[1, 2], {"code": "Ok", "routes": []}, {"code": "Ok"}])
def test_an_untrusted_reply_with_status_200_arms_the_back_off(client, engine, monkeypatch, body):
    url = assigned(engine)
    monkeypatch.setenv("JEVCITY_OSRM_URL", "https://router.invalid")
    _count_calls(monkeypatch, _json(200, body))

    assert client.get(url).json()["status"] == "unavailable"
    assert engine.travel_times.cooling_down()


def test_a_position_off_the_road_map_does_not_switch_road_times_off(client, engine, monkeypatch):
    url = assigned(engine)
    monkeypatch.setenv("JEVCITY_OSRM_URL", "https://router.invalid")
    calls = _count_calls(monkeypatch, _json(400, {"code": "NoSegment"}))

    first = client.get(url).json()
    client.get(url)

    assert first["status"] == "unavailable" and "road" in first["reason"]
    assert len(calls) == 2  # asked again: the router is fine
    assert not engine.travel_times.cooling_down()


def test_no_route_between_two_points_is_an_answer_not_a_failure(client, engine, monkeypatch):
    url = assigned(engine)
    monkeypatch.setenv("JEVCITY_OSRM_URL", "https://router.invalid")
    _count_calls(monkeypatch, _json(200, {"code": "NoRoute"}))

    result = client.get(url).json()

    assert result["reason"] == "Provider returned no connected road route"
    assert not engine.travel_times.cooling_down()


def test_the_preview_asks_for_a_larger_answer_and_more_time_than_a_decision(
    client, engine, monkeypatch
):
    url = assigned(engine)
    monkeypatch.setenv("JEVCITY_OSRM_URL", "https://router.invalid")
    seen = {}

    def fake_get(url, **kwargs):
        seen.update(kwargs)
        raise httpx.ConnectError("offline")

    monkeypatch.setattr("jevcity.routing.road_get", fake_get)
    client.get(url)

    from jevcity import routing
    assert seen["deadline_s"] > routing.TIMEOUT_S
    assert seen["max_bytes"] > routing.MAX_BODY_BYTES
