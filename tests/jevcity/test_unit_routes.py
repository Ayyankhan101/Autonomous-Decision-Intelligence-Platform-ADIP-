"""Road previews are read-only, assignment-bound and fail closed."""
from datetime import UTC, datetime

import httpx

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
    monkeypatch.setattr("jevcity.api.unit_routes.httpx.get", fake_get)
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
    monkeypatch.setattr("jevcity.api.unit_routes.httpx.get", unexpected)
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
    monkeypatch.setattr("jevcity.api.unit_routes.httpx.get", fake_get)
    result = client.get(url).json()
    assert result["status"] == "unavailable"
    assert result["geometry"] is None


def test_provider_failure_is_explicit(client, engine, monkeypatch):
    url = assigned(engine)
    monkeypatch.setenv("JEVCITY_OSRM_URL", "https://router.invalid")
    def fake_get(url, **kwargs):
        raise httpx.ConnectError("offline")
    monkeypatch.setattr("jevcity.api.unit_routes.httpx.get", fake_get)
    assert client.get(url).json()["status"] == "unavailable"
