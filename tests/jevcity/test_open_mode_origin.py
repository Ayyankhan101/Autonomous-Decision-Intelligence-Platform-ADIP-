"""Sign-in off, no token (the default): which web pages may use the API through the user's browser.

Only the Vite dev server may (CORS), and a write that a browser marks as cross-site is refused with
403 (audit access-4). A request without an `Origin` header (curl, a script, the tests) still works.
"""
from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from jevcity.api.app import build_engine, create_app

EVIL = "https://evil.example"
DEV = ("http://localhost:5173", "http://127.0.0.1:5173")
INCIDENT = {"incident_type": "fire", "zone": "north"}


@pytest.fixture
def engine():
    eng = build_engine()
    yield eng
    eng.audit.close()


@pytest.fixture
def client(engine, monkeypatch):
    monkeypatch.delenv("ADIP_API_TOKEN", raising=False)
    return TestClient(create_app(engine))


@pytest.mark.parametrize("origin", DEV)
def test_the_dev_server_may_use_the_api(client, origin):
    got = client.get("/api/state", headers={"Origin": origin})
    assert got.status_code == 200
    assert got.headers["access-control-allow-origin"] == origin
    pre = client.options("/api/overrides", headers={
        "Origin": origin, "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type",
    })
    assert pre.status_code == 200
    assert pre.headers["access-control-allow-origin"] == origin


def test_another_site_gets_no_cors_permission(client):
    got = client.get("/api/state", headers={"Origin": EVIL})
    assert "access-control-allow-origin" not in got.headers  # the page cannot read the answer
    pre = client.options("/api/overrides", headers={
        "Origin": EVIL, "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type",
    })
    assert "access-control-allow-origin" not in pre.headers
    assert pre.status_code != 200


@pytest.mark.parametrize("headers", [
    {"Origin": EVIL},
    {"Origin": EVIL, "Sec-Fetch-Site": "cross-site"},
    {"Origin": "null"},  # a sandboxed frame, or a local file
    {"Origin": "http://localhost:5174"},  # another port is another site
    {"Sec-Fetch-Site": "cross-site"},  # no Origin, but the browser says cross-site
    {"Origin": "http://localhost:5173", "Sec-Fetch-Site": "cross-site"},  # the browser decides
])
def test_a_write_from_another_site_is_refused_and_changes_nothing(client, engine, headers):
    for method, path, body in (
        ("POST", "/api/simulation/incident", INCIDENT),
        ("POST", "/api/simulation/reset", {}),
        ("POST", "/api/simulation/pause", None),
    ):
        reply = client.request(method, path, json=body, headers=headers)
        assert reply.status_code == 403, (path, reply.text)
        assert reply.json()["detail"] == "cross-site request refused"
    assert engine.simulation.incidents == {}
    assert not engine.simulation.paused


@pytest.mark.parametrize("headers", [
    {},  # curl, scripts, the tests
    {"Origin": "http://testserver"},  # the page that the app serves itself
    {"Origin": "http://localhost:5173"},
    {"Origin": "http://127.0.0.1:5173", "Sec-Fetch-Site": "same-origin"},  # through the Vite proxy
    {"Sec-Fetch-Site": "same-origin"},
    {"Sec-Fetch-Site": "same-site"},
    {"Sec-Fetch-Site": "none"},
])
def test_a_write_from_the_app_itself_or_without_origin_works(client, engine, headers):
    reply = client.post("/api/simulation/incident", json=INCIDENT, headers=headers)
    assert reply.status_code == 200, reply.text
    assert len(engine.simulation.incidents) == 1


def test_reading_is_not_refused_by_origin(client):
    assert client.get("/api/state", headers={"Origin": EVIL}).status_code == 200


def test_with_a_token_the_token_decides_not_the_origin(engine, monkeypatch):
    monkeypatch.setenv("ADIP_API_TOKEN", "s3cret")
    client = TestClient(create_app(engine))
    good = {"Authorization": "Bearer s3cret", "Origin": EVIL}
    assert client.post("/api/simulation/incident", json=INCIDENT, headers=good).status_code == 200
    assert client.post("/api/simulation/incident", json=INCIDENT,
                       headers={"Origin": EVIL}).status_code == 401
