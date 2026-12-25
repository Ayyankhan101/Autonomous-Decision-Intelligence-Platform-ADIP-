"""Request-validation hardening: JSON-safe 422s, bounded ids, 404 for unknown units.

TestClient re-raises server exceptions by default, which hides a 500 behind a Python
traceback. These tests use raise_server_exceptions=False so the *status* is what fails.
"""
from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from jevcity.api.app import create_app

JSON = {"content-type": "application/json"}


@pytest.fixture
def lenient(engine):
    with TestClient(create_app(engine), raise_server_exceptions=False) as c:
        yield c


def _post_raw(client, body: str):
    return client.post("/api/simulation/incident", content=body, headers=JSON)


# --- T2: NaN / Infinity in a JSON number field --------------------------------


@pytest.mark.parametrize(
    "body",
    [
        '{"incident_type":"fire","zone":"north","lat":NaN,"lon":71.5}',
        '{"incident_type":"fire","zone":"north","lat":34.0,"lon":Infinity}',
        '{"incident_type":"fire","zone":"north","lat":-Infinity,"lon":71.5}',
        # NaN where a string/enum is expected: the 422 echoes the bad input too
        '{"incident_type":NaN,"zone":"north"}',
        '{"incident_type":"fire","zone":"north","notes":NaN}',
    ],
)
def test_non_finite_json_number_is_a_422_not_a_500(lenient, body):
    r = _post_raw(lenient, body)
    assert r.status_code == 422
    detail = r.json()["detail"]
    assert isinstance(detail, list) and detail
    assert all({"type", "loc", "msg"} <= set(item) for item in detail)


def test_non_finite_number_does_not_create_an_incident(lenient, engine):
    _post_raw(lenient, '{"incident_type":"fire","zone":"north","lat":NaN,"lon":71.5}')
    assert engine.simulation.incidents == {}


def test_normal_validation_errors_keep_the_standard_shape(lenient):
    r = lenient.post("/api/simulation/incident", json={"incident_type": "fire"})
    assert r.status_code == 422
    (item,) = r.json()["detail"]
    assert item == {
        "type": "missing",
        "loc": ["body", "zone"],
        "msg": "Field required",
        "input": {"incident_type": "fire"},
    }

    out_of_range = lenient.post(
        "/api/simulation/incident",
        json={"incident_type": "fire", "zone": "north", "lat": 999.0},
    )
    assert out_of_range.status_code == 422
    (item,) = out_of_range.json()["detail"]
    assert item["type"] == "less_than_equal"
    assert item["loc"] == ["body", "lat"]
    assert item["input"] == 999.0


def test_malformed_json_still_422(lenient):
    r = _post_raw(lenient, '{"incident_type": ')
    assert r.status_code == 422
    assert isinstance(r.json()["detail"], list)


# --- T4a: source_id is bounded -------------------------------------------------


def test_source_id_max_length_is_64(lenient):
    base = {"incident_type": "accident", "zone": "north"}
    too_long = lenient.post("/api/simulation/incident", json={**base, "source_id": "s" * 65})
    assert too_long.status_code == 422
    assert too_long.json()["detail"][0]["loc"] == ["body", "source_id"]

    ok = lenient.post("/api/simulation/incident", json={**base, "source_id": "s" * 64})
    assert ok.status_code == 200


# --- T4b: route preview for an unknown unit ------------------------------------


def test_route_preview_unknown_resource_is_404(lenient):
    created = lenient.post(
        "/api/simulation/incident", json={"incident_type": "fire", "zone": "north"}
    ).json()
    incident_id = created["incident_id"]
    r = lenient.get(f"/api/incidents/{incident_id}/routes/no-such-unit")
    assert r.status_code == 404
    assert "no-such-unit" in r.json()["detail"]


def test_route_preview_unknown_incident_still_404(lenient):
    assert lenient.get("/api/incidents/missing/routes/fire-01").status_code == 404


def test_route_preview_known_but_unassigned_unit_stays_200(lenient):
    created = lenient.post(
        "/api/simulation/incident", json={"incident_type": "fire", "zone": "north"}
    ).json()
    r = lenient.get(f"/api/incidents/{created['incident_id']}/routes/amb-05")
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "unavailable"
    assert body["reason"] == "Unit is not currently assigned to this active incident"
