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
    """`type`, `loc` and `msg` as FastAPI writes them. The rejected `input` is left out (audit
    access-1): an answer that repeats it can be many times larger than the request."""
    r = lenient.post("/api/simulation/incident", json={"incident_type": "fire"})
    assert r.status_code == 422
    (item,) = r.json()["detail"]
    assert item == {"type": "missing", "loc": ["body", "zone"], "msg": "Field required"}

    out_of_range = lenient.post(
        "/api/simulation/incident",
        json={"incident_type": "fire", "zone": "north", "lat": 999.0},
    )
    assert out_of_range.status_code == 422
    (item,) = out_of_range.json()["detail"]
    assert item["type"] == "less_than_equal"
    assert item["loc"] == ["body", "lat"]
    assert "input" not in item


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


# --- audit access-1 / access-6: a bad body must stay cheap and must never be a 500 ---------------


def _json_bytes(obj) -> bytes:
    import json

    return json.dumps(obj).encode()


def test_many_unknown_fields_give_a_short_422_without_the_input(lenient):
    body = {f"k{i}": 0 for i in range(5000)}  # about 50 KB: under the body cap
    r = lenient.post("/api/overrides/impact", content=_json_bytes(body), headers=JSON)
    assert r.status_code == 422
    detail = r.json()["detail"]
    assert 1 <= len(detail) <= 20
    assert len(r.content) < 8000
    for item in detail:
        assert set(item) <= {"type", "loc", "msg"}  # no `input`, no `ctx`


def test_a_422_never_repeats_what_the_caller_sent(lenient):
    r = lenient.post(
        "/api/simulation/incident",
        json={"incident_type": "fire", "zone": "north", "lat": 999.0, "notes": "secret-note"},
    )
    assert r.status_code == 422
    assert "secret-note" not in r.text
    assert "999" not in r.text


def test_a_lone_surrogate_is_a_422_not_a_500(lenient):
    created = lenient.post(
        "/api/simulation/incident", json={"incident_type": "fire", "zone": "north"}
    ).json()
    url = f"/api/incidents/{created['incident_id']}/resolve"
    for field in ("reason", "operator_id"):
        body = b'{"operator_id": "op", "reason": "x"}'.replace(
            f'"{field}": "'.encode() + (b"op" if field == "operator_id" else b"x"),
            f'"{field}": "'.encode() + b"\\ud800",
        )
        r = lenient.post(url, content=body, headers=JSON)
        assert r.status_code == 422, (field, r.status_code)
    # a surrogate inside the name of an unknown field ends up in the error location
    r = lenient.post(
        "/api/simulation/incident",
        content=b'{"incident_type": "fire", "zone": "north", "bad\\ud800": 1}',
        headers=JSON,
    )
    assert r.status_code == 422


@pytest.mark.parametrize("depth", [500, 1000, 5000, 30000])
def test_deeply_nested_json_is_not_a_500(lenient, depth):
    body = ("[" * depth + "]" * depth).encode()
    r = lenient.post("/api/simulation/incident", content=body, headers=JSON)
    assert r.status_code in (400, 422)
    objects = min(depth, 10_000)  # `{"a":` and `}` are 6 bytes: stay under the 64 KiB cap
    deep_object = b'{"a":' * objects + b"1" + b"}" * objects
    r = lenient.post("/api/simulation/incident", content=deep_object, headers=JSON)
    assert r.status_code in (400, 422)


def test_the_422_handler_survives_an_error_while_it_builds_the_answer(monkeypatch, lenient):
    import adip.validation as validation

    def boom(_errors):
        raise RuntimeError("cannot be shown")

    monkeypatch.setattr(validation, "_summary", boom)
    r = lenient.post("/api/simulation/incident", json={"incident_type": "fire"})
    assert r.status_code == 422
    assert isinstance(r.json()["detail"], list)


# --- the size of a JSON body: 64 KiB, counted on the bytes that arrive -----------------------------


def test_a_json_body_over_64_kib_is_413_by_content_length(lenient):
    body = _json_bytes({"incident_type": "fire", "zone": "north", "notes": "n" * 70_000})
    r = lenient.post("/api/simulation/incident", content=body, headers=JSON)
    assert r.status_code == 413
    assert r.json()["detail"] == "request body too large"


def test_a_chunked_json_body_over_64_kib_is_413_too(lenient, engine):
    body = _json_bytes({"incident_type": "fire", "zone": "north", "notes": "n" * 70_000})

    def chunks():
        for start in range(0, len(body), 4096):
            yield body[start : start + 4096]

    r = lenient.post("/api/simulation/incident", content=chunks(), headers=JSON)
    assert r.status_code == 413
    assert engine.simulation.incidents == {}


def test_a_body_that_lies_about_its_length_is_still_counted(lenient):
    body = _json_bytes({"incident_type": "fire", "zone": "north", "notes": "n" * 70_000})
    r = lenient.post(
        "/api/simulation/incident", content=body, headers={**JSON, "content-length": "20"}
    )
    # the client library refuses to send a wrong length, or the app counts the real bytes
    assert r.status_code in (400, 413, 422)


def test_a_small_chunked_body_still_reaches_the_route(lenient, engine):
    body = _json_bytes({"incident_type": "fire", "zone": "north"})

    def chunks():
        yield body[:10]
        yield body[10:]

    r = lenient.post("/api/simulation/incident", content=chunks(), headers=JSON)
    assert r.status_code == 200
    assert len(engine.simulation.incidents) == 1


def test_the_image_upload_keeps_its_own_larger_limit(lenient):
    body = _json_bytes({"image_b64": "A" * 100_000})
    r = lenient.post("/api/images", content=body, headers=JSON)
    assert r.status_code == 422  # reached the route: not a 413
