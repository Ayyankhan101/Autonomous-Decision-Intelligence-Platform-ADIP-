"""Sign-in, roles and the permission of every route, through the real app.

With sign-in on, an account file in a temporary folder holds one account per role (the user name is
the role name). The real accounts file is never touched. Passwords are hashed with a cheap scrypt
cost here (`_SCRYPT_N`), because dozens of sign-ins at the real cost would take minutes; the real
cost is checked in `test_access.py`.
"""
from __future__ import annotations

import asyncio
import hashlib
import http.cookies
import os
import re
import sqlite3
import threading
import time
from dataclasses import dataclass

import httpx
import pytest
from fastapi.routing import APIRoute
from fastapi.testclient import TestClient

from jevcity.api import access
from jevcity.api.access import ROLE_PERMISSIONS, ROUTES, Access, Level
from jevcity.api.app import app as import_time_app
from jevcity.api.app import build_engine, create_app
from jevcity.schemas.access import Permission, Role

PASSWORD = "correct horse battery"
COOKIE = "jevcity_session"
ORIGIN = "http://testserver"
TOKEN = "service-secret-1"

# What each route takes, written out by hand (not read from ROUTES): changing a row in `ROUTES` must
# change this table too, in the same commit, so that a permission is never widened by accident.
S, P = Level.SIGNED_IN, Permission
EXPECTED = {
    ("GET", "/api/auth/me"): Level.PUBLIC,
    ("POST", "/api/auth/login"): Level.PUBLIC,
    ("POST", "/api/auth/logout"): Level.PUBLIC,
    ("GET", "/api/state"): S,
    ("GET", "/api/dashboard"): S,
    ("GET", "/api/incidents"): S,
    ("GET", "/api/incidents/{incident_id}"): S,
    ("GET", "/api/incidents/{incident_id}/routes/{resource_id}"): S,
    ("GET", "/api/incidents/{incident_id}/checks"): S,
    ("GET", "/api/decisions"): S,
    ("GET", "/api/decisions/{decision_id}"): S,
    ("GET", "/api/resources"): S,
    ("GET", "/api/feeds"): S,
    ("GET", "/api/what-if/{sandbox_id}/result"): S,
    ("GET", "/api/images/{image_id}/facts"): S,
    ("GET", "/api/images/{image_id}/raw"): S,
    ("GET", "/api/history/decisions"): S,
    ("GET", "/api/history/decisions/{uid}"): S,
    ("GET", "/api/analytics"): S,
    ("GET", "/api/health"): S,
    ("GET", "/api/audit"): S,
    ("GET", "/api/audit/chain"): S,
    ("GET", "/api/audit/verify"): P.VERIFY,
    ("POST", "/api/audit/verify-copy"): P.VERIFY,
    ("POST", "/api/overrides/impact"): S,
    ("POST", "/api/simulation/incident"): P.REPORT,
    ("POST", "/api/images"): P.REPORT,
    ("POST", "/api/incidents/{incident_id}/images"): P.REPORT,
    ("POST", "/api/overrides"): P.DECIDE,
    ("POST", "/api/incidents/{incident_id}/resolve"): P.RESOLVE,
    ("POST", "/api/policy/position"): P.POLICY,
    ("POST", "/api/simulation/start"): P.SIMULATE,
    ("POST", "/api/simulation/pause"): P.SIMULATE,
    ("POST", "/api/simulation/resume"): P.SIMULATE,
    ("POST", "/api/simulation/reset"): P.SIMULATE,
    ("POST", "/api/simulation/execution"): P.SIMULATE,
    ("POST", "/api/simulation/bad-data"): P.SIMULATE,
    ("POST", "/api/simulation/sybil"): P.SIMULATE,
    ("POST", "/api/simulation/second-emergency"): P.SIMULATE,
    ("POST", "/api/simulation/laya-mode"): P.SIMULATE,
    ("POST", "/api/vision/mode"): P.SIMULATE,
    ("POST", "/api/what-if/run"): P.SIMULATE,
    ("POST", "/api/feeds/refresh"): P.SIMULATE,
}


def api_routes(app) -> set[tuple[str, str]]:
    """Every (method, path) under /api. The OpenAPI document sees through included routers."""
    found = {(m.upper(), p) for p, item in app.openapi()["paths"].items() for m in item}
    for route in app.routes:
        if isinstance(route, APIRoute):
            found |= {(m, route.path) for m in route.methods}
    return {(m, p) for m, p in found if p.startswith("/api") and m not in ("HEAD", "OPTIONS")}


def concrete(path: str) -> str:
    return re.sub(r"\{\w+\}", "x1", path)


# --- the table ----------------------------------------------------------------


def test_the_walk_finds_routes_of_every_router():
    found = api_routes(import_time_app)
    assert {
        ("GET", "/api/state"),
        ("POST", "/api/overrides"),
        ("GET", "/api/auth/me"),
        ("POST", "/api/auth/login"),
        ("POST", "/api/auth/logout"),
    } <= found


def test_every_route_of_the_app_has_a_row():
    missing = api_routes(import_time_app) - set(ROUTES)
    assert not missing, f"no permission row for: {sorted(missing)}"


def test_no_row_names_a_route_that_does_not_exist():
    stale = set(ROUTES) - api_routes(import_time_app)
    assert not stale, f"rows for routes that do not exist: {sorted(stale)}"


def test_the_permission_of_every_route_is_pinned():
    assert dict(ROUTES) == EXPECTED
    assert api_routes(import_time_app) == set(EXPECTED)


def test_every_write_needs_a_permission_or_is_a_known_preview():
    # A write that only needs a sign-in must be a preview that changes nothing.
    harmless = {("POST", "/api/overrides/impact")}
    for (method, path), need in ROUTES.items():
        if method != "GET" and need is Level.SIGNED_IN:
            assert (method, path) in harmless, (method, path)


# --- world --------------------------------------------------------------------


@pytest.fixture
def fast_scrypt(monkeypatch):
    monkeypatch.setattr(access, "_SCRYPT_N", 2**8)


def clean_env(mp) -> None:
    for name in ("ADIP_API_TOKEN", "JEVCITY_LAYA_MODE", "JEVCITY_OSRM_URL", "JEVCITY_FEED_MODE",
                 "JEVCITY_SERVICE_RADIUS_KM", "JEVCITY_HISTORY_PATH"):
        mp.delenv(name, raising=False)
    mp.setenv("JEVCITY_AUDIT_PATH", ":memory:")
    mp.setenv("JEVCITY_RATE_LIMIT", "0")


def username_of(role: str) -> str:
    """The user name of the account made for a role. `operator` is a name that the audit already
    uses for the open demo, so no account may have it."""
    return "ops" if role == "operator" else role


def make_accounts(path) -> None:
    store = access._Store(path)
    for role in Role:
        access.create_account(store, username_of(role.value), role=role, password=PASSWORD,
                              name=f"{role.value.title()} Person")
    store.close()


@dataclass
class World:
    app: object
    engine: object
    path: object


@pytest.fixture
def make_world(tmp_path, monkeypatch, fast_scrypt):
    """Builds the app with sign-in on; `extra(app)` may add routes before the app starts."""
    opened = []

    def build(extra=None) -> World:
        path = tmp_path / "accounts.db"
        monkeypatch.setenv("JEVCITY_LOGIN", "1")
        monkeypatch.setenv("JEVCITY_ACCOUNTS_PATH", str(path))
        make_accounts(path)
        engine = build_engine()
        app = create_app(engine)
        if extra is not None:
            extra(app)
        running = TestClient(app)
        running.__enter__()  # runs the start-up and shut-down of the app
        opened.append((running, engine))
        return World(app, engine, path)

    yield build
    for running, engine in opened:
        running.__exit__(None, None, None)
        engine.audit.close()


@pytest.fixture
def world(make_world):
    return make_world()


def browser(world, *, base_url=ORIGIN, peer=("testclient", 50000), origin=True) -> TestClient:
    headers = {"Origin": base_url} if origin else {}
    return TestClient(world.app, base_url=base_url, client=peer, headers=headers)


def sign_in(world, role: str, **kw) -> TestClient:
    c = browser(world, **kw)
    r = c.post("/api/auth/login", json={"username": username_of(role), "password": PASSWORD})
    assert r.status_code == 200, r.text
    return c


def token_of(c: TestClient) -> str:
    return c.cookies[COOKIE]


def db(world, sql: str, *args):
    con = sqlite3.connect(world.path)
    try:
        con.execute("pragma foreign_keys=on")
        out = con.execute(sql, args).fetchall()
        con.commit()
        return out
    finally:
        con.close()


# --- every role against every route (one app, one sign-in per role) --------------


@pytest.fixture(scope="module")
def role_clients(tmp_path_factory):
    mp = pytest.MonkeyPatch()
    clean_env(mp)
    mp.setattr(access, "_SCRYPT_N", 2**8)
    path = tmp_path_factory.mktemp("matrix") / "accounts.db"
    mp.setenv("JEVCITY_LOGIN", "1")
    mp.setenv("JEVCITY_ACCOUNTS_PATH", str(path))
    make_accounts(path)
    engine = build_engine()
    app = create_app(engine)
    try:
        with TestClient(app):
            clients = {}
            for role in Role:
                c = TestClient(app, headers={"Origin": ORIGIN})
                assert c.post("/api/auth/login",
                              json={"username": username_of(role.value),
                                    "password": PASSWORD}).status_code == 200
                clients[role.value] = c
            service = TestClient(app, headers={"Authorization": f"Bearer {TOKEN}"})
            yield clients, service
    finally:
        engine.audit.close()
        mp.undo()


GUARDED = sorted((m, p) for (m, p) in api_routes(import_time_app)
                 if ROUTES.get((m, p)) not in (None, Level.PUBLIC))


@pytest.mark.parametrize("method,path", GUARDED)
@pytest.mark.parametrize("role", [r.value for r in Role])
def test_each_role_gets_what_the_table_says(role_clients, monkeypatch, role, method, path):
    clients, _ = role_clients
    need = ROUTES[(method, path)]
    reply = clients[role].request(method, concrete(path))
    if isinstance(need, Permission) and need not in ROLE_PERMISSIONS[Role(role)]:
        assert reply.status_code == 403, (role, method, path, reply.text)
    else:
        assert reply.status_code not in (401, 403), (role, method, path, reply.text)


@pytest.mark.parametrize("method,path", GUARDED)
def test_the_service_token_has_every_permission(role_clients, monkeypatch, method, path):
    _, service = role_clients
    monkeypatch.setenv("ADIP_API_TOKEN", TOKEN)
    reply = service.request(method, concrete(path))
    assert reply.status_code not in (401, 403), (method, path, reply.text)


def test_a_denied_role_is_refused_before_the_body_is_validated(role_clients):
    clients, _ = role_clients
    reply = clients["auditor"].post("/api/overrides", json={"nonsense": True})
    assert reply.status_code == 403
    reply = clients["reviewer"].post("/api/overrides", json={"nonsense": True})
    assert reply.status_code == 422  # allowed, so the body is checked


# --- who is there ---------------------------------------------------------------


def test_nothing_works_without_a_session(world):
    c = browser(world)
    for method, path in (("GET", "/api/state"), ("GET", "/api/dashboard"),
                         ("POST", "/api/simulation/pause"), ("GET", "/api/audit"),
                         ("GET", "/api/does-not-exist"), ("POST", "/api/overrides")):
        reply = c.request(method, path)
        assert reply.status_code == 401, (method, path)
        assert reply.json() == {"detail": "sign in required"}


def test_the_list_of_routes_is_hidden_when_sign_in_is_on(world):
    c = browser(world)
    for path in ("/docs", "/redoc", "/openapi.json"):
        assert c.get(path).status_code == 404


def test_me_without_a_session_says_sign_in(world):
    body = browser(world).get("/api/auth/me").json()
    assert body == {"login_required": True, "user": None, "permissions": [], "roles": []}


def test_login_sets_a_safe_cookie_and_answers_with_the_account(world):
    c = browser(world)
    reply = c.post("/api/auth/login", json={"username": "reviewer", "password": PASSWORD})
    assert reply.status_code == 200
    body = reply.json()
    assert body["login_required"] is True
    assert body["user"] == {"username": "reviewer", "name": "Reviewer Person", "role": "reviewer"}
    assert body["permissions"] == ["decide", "verify"]
    assert [r["role"] for r in body["roles"]] == [r.value for r in Role]
    jar = http.cookies.SimpleCookie()
    jar.load(reply.headers["set-cookie"])
    morsel = jar[COOKIE]
    assert morsel["httponly"] and morsel["samesite"].lower() == "strict"
    assert morsel["path"] == "/" and morsel["max-age"] == str(12 * 3600)
    assert not morsel["secure"]  # plain http
    assert len(morsel.value) >= 40
    assert reply.headers["cache-control"] == "no-store"
    text = reply.text.lower()
    for secret in (PASSWORD, morsel.value, "salt", "hash", "scrypt", "password"):
        assert secret.lower() not in text


def test_the_cookie_is_secure_over_https(world):
    c = browser(world, base_url="https://testserver")
    reply = c.post("/api/auth/login", json={"username": "admin", "password": PASSWORD})
    assert reply.status_code == 200
    assert "secure" in reply.headers["set-cookie"].lower()
    assert c.get("/api/state").status_code == 200


def test_me_with_a_session(world):
    c = sign_in(world, "operator")
    body = c.get("/api/auth/me").json()
    assert body["user"]["username"] == "ops"
    assert body["permissions"] == ["report", "resolve"]
    assert len(body["roles"]) == 5
    assert c.get("/api/state").status_code == 200


def test_unknown_name_and_wrong_password_look_and_cost_the_same(world, monkeypatch):
    calls: list[int] = []
    real = access._digest
    monkeypatch.setattr(access, "_digest", lambda p, s: (calls.append(1), real(p, s))[1])
    c = browser(world)
    wrong = c.post("/api/auth/login", json={"username": "admin", "password": "not the password"})
    unknown = c.post("/api/auth/login", json={"username": "nobody", "password": "not the password"})
    assert wrong.status_code == unknown.status_code == 401
    assert wrong.json() == unknown.json()
    assert "set-cookie" not in wrong.headers and "set-cookie" not in unknown.headers
    assert len(calls) == 2  # one scrypt each
    assert PASSWORD not in wrong.text


def test_the_name_is_not_case_sensitive_and_is_trimmed(world):
    c = browser(world)
    reply = c.post("/api/auth/login", json={"username": "  Admin ", "password": PASSWORD})
    assert reply.status_code == 200 and reply.json()["user"]["username"] == "admin"


@pytest.mark.parametrize("body", [
    {"password": "hunter2hunter2"},
    {"username": "admin"},
    {"username": "admin", "password": "p" * 300},
    {"username": "admin", "password": ""},
    {"username": "admin", "password": PASSWORD, "extra": 1},
    ["admin", PASSWORD],
    "just text",
])
def test_a_bad_login_body_is_422_and_never_echoes_the_password(world, body):
    reply = browser(world).post("/api/auth/login", json=body)
    assert reply.status_code == 422
    for secret in ("hunter2hunter2", "p" * 20, PASSWORD):
        assert secret not in reply.text


def test_login_body_that_is_not_json_or_too_big(world):
    c = browser(world)
    assert c.post("/api/auth/login", content=b"{nope", headers={"content-type": "application/json"}
                  ).status_code == 422
    big = b'{"username": "admin", "password": "' + b"x" * 20_000 + b'"}'
    assert c.post("/api/auth/login", content=big, headers={"content-type": "application/json"}
                  ).status_code == 413


def test_logout_ends_the_session(world):
    c = sign_in(world, "admin")
    token = token_of(c)
    reply = c.post("/api/auth/logout")
    assert reply.status_code == 200
    assert reply.json() == {"login_required": True, "user": None, "permissions": [], "roles": []}
    assert "max-age=0" in reply.headers["set-cookie"].lower()
    # The old cookie is dead, even when a client keeps sending it.
    old = browser(world)
    old.cookies.set(COOKIE, token)
    assert old.get("/api/state").status_code == 401
    assert db(world, "select count(*) from sessions") == [(0,)]
    assert c.post("/api/auth/logout").status_code == 200  # nothing to end is not an error


def test_a_session_lasts_twelve_hours_and_expired_ones_are_refused_and_removed(world):
    c = sign_in(world, "admin")
    (expires,) = db(world, "select expires_at from sessions")[0]
    assert abs(expires - (time.time() + 12 * 3600)) < 120
    db(world, "update sessions set expires_at = ?", time.time() - 1)
    assert c.get("/api/state").status_code == 401
    assert c.get("/api/auth/me").json()["user"] is None
    assert db(world, "select count(*) from sessions") == [(0,)]


def test_expired_sessions_are_cleaned_up_at_the_next_sign_in(world):
    first = sign_in(world, "admin")
    db(world, "update sessions set expires_at = ?", time.time() - 5)
    sign_in(world, "auditor", peer=("10.0.0.7", 1))
    assert db(world, "select count(*) from sessions") == [(1,)]
    assert first.get("/api/state").status_code == 401


def test_only_the_hash_of_the_token_is_stored(world):
    c = sign_in(world, "admin")
    token = token_of(c)
    assert db(world, "select token_hash from sessions") == [
        (hashlib.sha256(token.encode()).hexdigest(),)
    ]
    assert token.encode() not in world.path.read_bytes()
    assert len(token) >= 43  # secrets.token_urlsafe(32)


def test_every_sign_in_gets_a_new_token(world):
    a = sign_in(world, "admin")
    b = sign_in(world, "admin", peer=("10.0.0.3", 1))
    assert token_of(a) != token_of(b)


def test_signing_in_again_replaces_the_session_the_browser_held(world):
    c = sign_in(world, "admin")
    old = token_of(c)
    assert c.post("/api/auth/login", json={"username": "auditor", "password": PASSWORD}
                  ).status_code == 200
    assert token_of(c) != old
    stale = browser(world)
    stale.cookies.set(COOKIE, old)
    assert stale.get("/api/state").status_code == 401


def test_removing_an_account_or_changing_its_password_ends_its_sessions_at_once(world):
    ann = sign_in(world, "operator")
    bob = sign_in(world, "auditor", peer=("10.0.0.4", 1))
    store = access._Store(world.path)  # what the command line does, from another process
    store.set_password("ops", *access.hash_password("a different long password"))
    store.remove("auditor")
    store.close()
    assert ann.get("/api/state").status_code == 401
    assert bob.get("/api/state").status_code == 401
    assert browser(world).post("/api/auth/login", json={"username": "ops",
                                                       "password": PASSWORD}).status_code == 401
    assert browser(world, peer=("10.0.0.5", 1)).post(
        "/api/auth/login", json={"username": "ops", "password": "a different long password"}
    ).status_code == 200


@pytest.mark.parametrize("value", ["x", "a" * 5000, "x" * 43, "Bearer x"])
def test_a_made_up_cookie_is_refused(world, value):
    c = browser(world)
    c.cookies.set(COOKIE, value)
    assert c.get("/api/state").status_code == 401


def test_a_cookie_with_odd_bytes_is_a_401_not_a_500(world):
    c = browser(world)
    reply = c.get("/api/state", headers={"Cookie": b"jevcity_session=\xe9\xe8; other=\xff"})
    assert reply.status_code == 401


# --- the service token -----------------------------------------------------------


def test_with_sign_in_on_an_unset_token_never_lets_anyone_in(world, monkeypatch):
    monkeypatch.delenv("ADIP_API_TOKEN", raising=False)
    c = browser(world, origin=False)
    for header in ("Bearer ", "Bearer", "Bearer anything", "", "Basic YWRtaW46eA==", "bearer "):
        assert c.get("/api/state", headers={"Authorization": header}).status_code == 401, header
    assert c.post("/api/simulation/pause", headers={"Authorization": "Bearer "}).status_code == 401


def test_with_sign_in_on_the_token_must_match(world, monkeypatch):
    monkeypatch.setenv("ADIP_API_TOKEN", TOKEN)
    c = browser(world, origin=False)
    assert c.get("/api/state", headers={"Authorization": "Bearer wrong"}).status_code == 401
    assert c.get("/api/state", headers={"Authorization": "Bearer " + TOKEN + "x"}).status_code == 401
    assert c.get("/api/state", headers={"Authorization": "Token " + TOKEN}).status_code == 401
    assert c.get("/api/state", headers={"Authorization": f"Bearer {TOKEN}"}).status_code == 200
    # a write needs no same-origin header, because it does not use the cookie
    assert c.post("/api/simulation/pause", headers={"Authorization": f"Bearer {TOKEN}"}
                  ).status_code == 200


def test_the_token_is_not_an_account(world, monkeypatch):
    monkeypatch.setenv("ADIP_API_TOKEN", TOKEN)
    body = browser(world, origin=False).get(
        "/api/auth/me", headers={"Authorization": f"Bearer {TOKEN}"}).json()
    assert body["login_required"] is True and body["user"] is None
    assert body["permissions"] == [p.value for p in Permission]


def test_a_non_ascii_authorization_header_is_a_401_not_a_500(world, monkeypatch):
    monkeypatch.setenv("ADIP_API_TOKEN", TOKEN)
    c = browser(world, origin=False)
    reply = c.get("/api/state", headers={"Authorization": "Bearer \u00e9".encode("latin-1")})
    assert reply.status_code == 401


# --- same-origin writes ------------------------------------------------------------


def test_a_write_that_relies_on_the_cookie_must_be_same_origin(world):
    c = sign_in(world, "admin")
    bare = browser(world, origin=False)
    bare.cookies.set(COOKIE, token_of(c))
    refused = [
        {"Sec-Fetch-Site": "cross-site"},
        {"Sec-Fetch-Site": "same-site"},
        {"Sec-Fetch-Site": "none"},
        {"Sec-Fetch-Site": "cross-site", "Origin": ORIGIN},  # fetch metadata wins
        {"Origin": "http://evil.example"},
        {"Origin": "null"},
        {"Origin": "http://testserver.evil.example"},
        {"Origin": "http://evil.example", "Host": "testserver"},
        {},  # neither header: refuse, do not guess
    ]
    for headers in refused:
        reply = bare.post("/api/simulation/pause", headers=headers)
        assert reply.status_code == 403, headers
        assert not world.engine.simulation.paused, headers
    for headers in ({"Sec-Fetch-Site": "same-origin"}, {"Origin": ORIGIN},
                    {"Origin": ORIGIN, "Sec-Fetch-Site": "same-origin"}):
        assert bare.post("/api/simulation/resume", headers=headers).status_code == 200, headers
    # reads are not writes
    assert bare.get("/api/state", headers={"Sec-Fetch-Site": "cross-site"}).status_code == 200


def test_login_and_logout_are_same_origin_too(world):
    c = browser(world, origin=False)
    for headers in ({}, {"Origin": "http://evil.example"}, {"Sec-Fetch-Site": "cross-site"}):
        reply = c.post("/api/auth/login", json={"username": "admin", "password": PASSWORD},
                       headers=headers)
        assert reply.status_code == 403, headers
        assert "set-cookie" not in reply.headers
    signed = sign_in(world, "admin")
    bare = browser(world, origin=False)
    bare.cookies.set(COOKIE, token_of(signed))
    assert bare.post("/api/auth/logout", headers={"Origin": "http://evil.example"}
                     ).status_code == 403
    assert signed.get("/api/state").status_code == 200  # the session is still alive


def test_a_cross_site_write_without_a_session_is_a_401_not_a_hint(world):
    bare = browser(world, origin=False)
    assert bare.post("/api/simulation/pause", headers={"Origin": "http://evil.example"}
                     ).status_code == 401


# --- guessing -----------------------------------------------------------------------


def wrong(c: TestClient, user: str = "admin"):
    return c.post("/api/auth/login", json={"username": user, "password": "wrong password!"})


def test_five_failures_lock_that_name_for_that_client_only(world):
    mine = browser(world, peer=("10.1.1.1", 1))
    for _ in range(5):
        assert wrong(mine).status_code == 401
    sixth = wrong(mine)
    assert sixth.status_code == 429
    assert int(sixth.headers["retry-after"]) >= 1
    assert "set-cookie" not in sixth.headers
    # even the right password waits
    right = mine.post("/api/auth/login", json={"username": "admin", "password": PASSWORD})
    assert right.status_code == 429
    # the same client can still use another name
    assert mine.post("/api/auth/login", json={"username": "auditor", "password": PASSWORD}
                     ).status_code == 200
    # and the real person, from another client, is not locked out
    other = browser(world, peer=("10.2.2.2", 1))
    assert other.post("/api/auth/login", json={"username": "admin", "password": PASSWORD}
                      ).status_code == 200


def test_a_forwarded_header_does_not_change_who_the_client_is(world):
    c = browser(world, peer=("10.3.3.3", 1))
    for i in range(5):
        assert wrong(c).status_code == 401
    spoof = c.post("/api/auth/login", json={"username": "admin", "password": "wrong password!"},
                   headers={"X-Forwarded-For": "8.8.8.8", "X-Real-IP": "9.9.9.9"})
    assert spoof.status_code == 429


def test_sign_in_checks_the_origin_under_a_root_path(world):
    """`uvicorn --root-path /jev` puts the prefix into the path. The guard must still know that
    this is the sign-in route, or the same-origin rule is skipped (audit access-3)."""
    async def go():
        transport = httpx.ASGITransport(app=world.app, root_path="/jev")
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            body = {"username": "admin", "password": PASSWORD}
            cross = await client.post(
                "/jev/api/auth/login", json=body,
                headers={"Origin": "https://evil.example", "Sec-Fetch-Site": "cross-site"})
            same = await client.post(
                "/jev/api/auth/login", json=body,
                headers={"Origin": "http://test", "Sec-Fetch-Site": "same-origin"})
            state = await client.get("/jev/api/state")
            return cross, same, state

    cross, same, state = asyncio.run(go())
    assert cross.status_code == 403
    assert same.status_code == 200
    assert state.status_code == 200  # the permission of the route is found under the prefix too


def test_twenty_failures_lock_the_client_for_every_name(world):
    mine = browser(world, peer=("10.4.4.4", 1))
    for i in range(20):
        assert wrong(mine, f"guess{i // 5}").status_code == 401
    assert wrong(mine, "guess9").status_code == 429
    assert mine.post("/api/auth/login", json={"username": "admin", "password": PASSWORD}
                     ).status_code == 429
    other = browser(world, peer=("10.5.5.5", 1))
    assert other.post("/api/auth/login", json={"username": "admin", "password": PASSWORD}
                      ).status_code == 200


def test_a_success_does_not_reset_the_count_of_the_client(world):
    mine = browser(world, peer=("10.6.6.6", 1))
    for i in range(19):
        assert wrong(mine, f"guess{i}").status_code == 401
        if i % 4 == 0:  # an own account does not buy more guesses
            assert mine.post("/api/auth/login", json={"username": "auditor", "password": PASSWORD}
                             ).status_code == 200
    assert wrong(mine, "guess19").status_code == 401  # the 20th failure
    assert wrong(mine, "guess20").status_code == 429


def test_login_work_in_parallel_is_limited(world, monkeypatch):
    live = {"now": 0, "peak": 0}
    lock = threading.Lock()

    def slow(password, salt):
        with lock:
            live["now"] += 1
            live["peak"] = max(live["peak"], live["now"])
        time.sleep(0.15)
        with lock:
            live["now"] -= 1
        return b"\x00" * 32

    monkeypatch.setattr(access, "_digest", slow)
    codes: list[int] = []

    def attempt(i: int) -> None:
        c = browser(world, peer=(f"10.7.0.{i}", 1))
        codes.append(wrong(c, f"user{i}").status_code)

    threads = [threading.Thread(target=attempt, args=(i,)) for i in range(8)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(timeout=60)
    assert len(codes) == 8 and set(codes) == {401}
    assert 1 <= live["peak"] <= 2


def test_nothing_is_locked_while_a_password_is_being_checked(world, monkeypatch):
    signed = sign_in(world, "admin")
    started, release = threading.Event(), threading.Event()
    real = access._digest

    def held(password, salt):
        started.set()
        assert release.wait(30)
        return real(password, salt)

    monkeypatch.setattr(access, "_digest", held)
    slow = browser(world, peer=("10.8.0.1", 1))
    login = threading.Thread(target=lambda: slow.post(
        "/api/auth/login", json={"username": "auditor", "password": PASSWORD}))
    login.start()
    try:
        assert started.wait(30)
        done = []
        probe = threading.Thread(target=lambda: done.append(signed.get("/api/state").status_code))
        probe.start()
        probe.join(timeout=10)
        assert done == [200], "a request waited for the password check"
    finally:
        release.set()
        login.join(timeout=60)


# --- many sign-ins at once ------------------------------------------------------------------


def test_waiting_sign_ins_do_not_starve_the_other_requests(world, monkeypatch):
    """One event loop, as in production: 6 addresses send 20 slow sign-ins each, and one signed-in
    read goes on at the same time. It must stay fast. This fails when sign-ins wait for a hash place
    inside the shared thread pool (the read then waits ten seconds), and it fails when the hashing
    runs on the event loop itself."""
    token = token_of(sign_in(world, "admin"))

    def slow(password, salt):
        time.sleep(0.25)  # about what the real cost is on this machine
        return b"\x00" * 32

    monkeypatch.setattr(access, "_digest", slow)

    def peer(ip, **kw):
        return httpx.AsyncClient(
            transport=httpx.ASGITransport(app=world.app, client=(ip, 1)),
            base_url=ORIGIN, headers={"Origin": ORIGIN}, timeout=60, **kw)

    async def scenario():
        async with peer("9.9.9.9", cookies={COOKIE: token}) as me:
            guessers = [peer(f"10.20.0.{i}") for i in range(6)]
            jobs = [asyncio.create_task(g.post("/api/auth/login", json={
                        "username": f"user{n // 5}", "password": "wrong password!"}))
                    for g in guessers for n in range(20)]
            await asyncio.sleep(0.3)
            started = time.perf_counter()
            read = await me.get("/api/state")
            waited = time.perf_counter() - started
            replies = await asyncio.gather(*jobs)
            for g in guessers:
                await g.aclose()
            return read.status_code, waited, [r.status_code for r in replies]

    status, waited, codes = asyncio.run(scenario())
    assert status == 200
    assert waited < 1.0, f"a read waited {waited:.1f} s behind sign-ins"
    assert set(codes) <= {401, 503} and 503 in codes and 401 in codes


def test_a_full_sign_in_queue_answers_busy_at_once(make_world, monkeypatch):
    monkeypatch.setattr(access, "_LOGIN_ADMIT", 0)  # no sign-in is admitted
    world = make_world()
    c = browser(world)
    for password in (PASSWORD, "wrong password!") * 5:
        reply = c.post("/api/auth/login", json={"username": "admin", "password": password})
        assert reply.status_code == 503  # never 429: a refused attempt is not a failed guess
        assert reply.headers["retry-after"] == "2"
        assert reply.json() == {"detail": "sign-in is busy, try again in a moment"}
        assert "set-cookie" not in reply.headers


def test_the_admission_place_is_given_back(make_world, monkeypatch):
    monkeypatch.setattr(access, "_LOGIN_ADMIT", 1)
    world = make_world()
    for i in range(4):  # one place, used four times in a row
        c = browser(world, peer=(f"10.21.0.{i}", 1))
        assert c.post("/api/auth/login", json={"username": "admin", "password": PASSWORD}
                      ).status_code == 200


def test_no_free_hash_place_is_503_and_the_attempt_is_given_back(make_world, monkeypatch):
    monkeypatch.setattr(access, "_SCRYPT_PARALLEL", 1)
    monkeypatch.setattr(access, "_SCRYPT_WAIT", 0.05)
    world = make_world()
    started, release = threading.Event(), threading.Event()
    real = access._digest

    def held(password, salt):
        started.set()
        assert release.wait(30)
        return real(password, salt)

    monkeypatch.setattr(access, "_digest", held)
    first = browser(world, peer=("10.22.0.1", 1))
    holder = threading.Thread(target=lambda: first.post(
        "/api/auth/login", json={"username": "auditor", "password": PASSWORD}))
    holder.start()
    try:
        assert started.wait(30)
        waiting = browser(world, peer=("10.22.0.2", 1))
        for _ in range(7):  # the sixth would be 429 if these attempts were counted
            reply = waiting.post("/api/auth/login", json={"username": "admin", "password": PASSWORD})
            assert reply.status_code == 503
            assert reply.headers["retry-after"] == "2"
    finally:
        release.set()
        holder.join(timeout=60)
    monkeypatch.setattr(access, "_digest", real)
    assert waiting.post("/api/auth/login", json={"username": "admin", "password": PASSWORD}
                        ).status_code == 200


def test_a_password_changed_during_the_check_leaves_no_session(world, monkeypatch):
    real = access._digest

    def changed_meanwhile(password, salt):
        out = real(password, salt)
        store = access._Store(world.path)  # the command line, in another process
        store.set_password("admin", os.urandom(16), os.urandom(32))
        store.close()
        return out

    monkeypatch.setattr(access, "_digest", changed_meanwhile)
    reply = browser(world).post("/api/auth/login", json={"username": "admin", "password": PASSWORD})
    assert reply.status_code == 401
    assert "set-cookie" not in reply.headers
    assert db(world, "select count(*) from sessions") == [(0,)]


def test_an_account_named_like_an_audit_actor_cannot_sign_in(world):
    store = access._Store(world.path)  # made by hand: the command refuses these names
    for name in ("system", "operator"):
        assert store.add(name, name, Role.ADMIN, *access.hash_password(PASSWORD))
    store.close()
    c = browser(world)
    for name in ("system", "operator", "System"):
        assert c.post("/api/auth/login", json={"username": name, "password": PASSWORD}
                      ).status_code == 401


def test_addresses_in_one_ipv6_prefix_share_the_count(world):
    a = browser(world, peer=("2001:db8:1:2::1", 1))
    b = browser(world, peer=("2001:db8:1:2:aaaa:bbbb:cccc:dddd", 1))
    elsewhere = browser(world, peer=("2001:db8:1:3::1", 1))
    for _ in range(5):
        assert wrong(a).status_code == 401
    assert wrong(b).status_code == 429  # same /64
    assert b.post("/api/auth/login", json={"username": "admin", "password": PASSWORD}
                  ).status_code == 429
    assert elsewhere.post("/api/auth/login", json={"username": "admin", "password": PASSWORD}
                          ).status_code == 200


# --- a locked accounts file ---------------------------------------------------------------------


def hold_lock(path, kind: str) -> sqlite3.Connection:
    """What another process does: `immediate` blocks writers, `exclusive` blocks readers too."""
    con = sqlite3.connect(path, isolation_level=None, timeout=0)
    con.execute(f"begin {kind}")
    return con


def release_lock(con: sqlite3.Connection) -> None:
    con.execute("rollback")
    con.close()


def test_a_writer_waiting_for_the_file_does_not_freeze_the_reads(make_world, monkeypatch):
    monkeypatch.setattr(access, "_SQLITE_TIMEOUT", 1.0)
    world = make_world()
    signed = sign_in(world, "admin")
    holder = hold_lock(world.path, "immediate")
    try:
        out: list[int] = []
        login = threading.Thread(target=lambda: out.append(browser(
            world, peer=("10.23.0.1", 1)).post(
                "/api/auth/login", json={"username": "auditor", "password": PASSWORD}
            ).status_code))
        login.start()
        time.sleep(0.3)  # the sign-in is now waiting for the file
        started = time.perf_counter()
        assert signed.get("/api/state").status_code == 200
        assert time.perf_counter() - started < 0.5
        login.join(timeout=30)
        assert out == [503]  # gave up after the timeout, with an answer
    finally:
        release_lock(holder)
    assert browser(world, peer=("10.23.0.1", 1)).post(
        "/api/auth/login", json={"username": "auditor", "password": PASSWORD}).status_code == 200


def test_an_unreadable_accounts_file_is_503_not_500(make_world, monkeypatch):
    monkeypatch.setattr(access, "_SQLITE_TIMEOUT", 0.2)
    world = make_world()
    signed = sign_in(world, "admin")
    holder = hold_lock(world.path, "exclusive")
    try:
        for path in ("/api/state", "/api/auth/me"):
            reply = signed.get(path)
            assert reply.status_code == 503, path
            assert reply.headers["retry-after"] == "2"
            assert reply.json() == {"detail": "sign-in is busy, try again in a moment"}
        assert signed.post("/api/auth/logout").status_code == 503
    finally:
        release_lock(holder)
    assert signed.get("/api/state").status_code == 200  # and nothing was lost


# --- the name under a decision --------------------------------------------------------


def start_case(c: TestClient) -> tuple[str, str]:
    assert c.post("/api/simulation/start", json={"session_seed": 42, "scenario_seed": 7}
                  ).status_code == 200
    made = c.post("/api/simulation/incident",
                  json={"incident_type": "accident", "zone": "north", "severity": "severe"})
    assert made.status_code == 200, made.text
    incident_id = made.json()["incident_id"]
    decision_id = c.get("/api/decisions").json()["decisions"][-1]["decision_id"]
    return incident_id, decision_id


def actors(c: TestClient, action: str) -> list[str]:
    entries = c.get("/api/audit?limit=200").json()["entries"]
    return [e["actor"] for e in entries if e["action"] == action]


def test_the_override_carries_the_signed_in_name_not_the_one_in_the_body(world):
    _, decision_id = start_case(sign_in(world, "admin"))
    reviewer = sign_in(world, "reviewer", peer=("10.9.0.1", 1))
    reply = reviewer.post("/api/overrides", json={
        "operator_id": "mallory", "decision_id": decision_id, "override_type": "CHANGE_PRIORITY",
        "reason": "confirmed by the field team", "new_priority": "CRITICAL", "break_glass": True})
    assert reply.status_code == 200, reply.text
    assert reply.json()["override"]["operator_id"] == "reviewer"
    assert actors(reviewer, "OVERRIDE_APPLIED") == ["reviewer"]
    assert "mallory" not in reviewer.get("/api/audit?limit=200").text
    assert "mallory" not in reviewer.get("/api/decisions").text


def test_resolve_and_policy_carry_the_signed_in_name(world):
    admin = sign_in(world, "admin")
    incident_id, _ = start_case(admin)
    operator = sign_in(world, "operator", peer=("10.9.0.2", 1))
    done = operator.post(f"/api/incidents/{incident_id}/resolve",
                         json={"operator_id": "mallory", "reason": "all clear"})
    assert done.status_code == 200, done.text
    assert actors(operator, "INCIDENT_RESOLVED") == ["ops"]
    assert admin.post("/api/policy/position", json={"position": "EQUITY"}).status_code == 200
    assert actors(admin, "POLICY_POSITION_SWITCHED") == ["admin"]


def test_the_service_token_keeps_the_name_it_is_given(world, monkeypatch):
    _, decision_id = start_case(sign_in(world, "admin"))
    monkeypatch.setenv("ADIP_API_TOKEN", TOKEN)
    service = browser(world, origin=False)
    service.headers["Authorization"] = f"Bearer {TOKEN}"
    reply = service.post("/api/overrides", json={
        "operator_id": "night-shift", "decision_id": decision_id,
        "override_type": "CHANGE_PRIORITY", "reason": "phone call",
        "new_priority": "CRITICAL", "break_glass": True})
    assert reply.status_code == 200, reply.text
    assert reply.json()["override"]["operator_id"] == "night-shift"
    assert actors(service, "OVERRIDE_APPLIED") == ["night-shift"]


# --- deny by default ---------------------------------------------------------------------


def test_a_route_that_is_not_in_the_table_is_refused_for_everyone(world, monkeypatch):
    # The same as a new route that nobody gave a row: take two rows out.
    monkeypatch.delitem(ROUTES, ("GET", "/api/feeds"))
    monkeypatch.delitem(ROUTES, ("POST", "/api/simulation/pause"))
    monkeypatch.setenv("ADIP_API_TOKEN", TOKEN)
    admin = sign_in(world, "admin")
    assert admin.get("/api/feeds").status_code == 403
    assert admin.post("/api/simulation/pause").status_code == 403
    assert not world.engine.simulation.paused
    service = browser(world, origin=False)
    assert service.get("/api/feeds", headers={"Authorization": f"Bearer {TOKEN}"}
                       ).status_code == 403
    assert browser(world).get("/api/feeds").status_code == 401  # not signed in at all
    assert admin.get("/api/state").status_code == 200  # rows that are there still work


def test_a_route_outside_api_is_not_asked_for_a_role(tmp_path):
    """The page that shows the form is not under /api. Built here, so no `dashboard/dist` is needed."""
    from fastapi import Depends, FastAPI

    acc = Access(required=True, path=tmp_path / "accounts.db")
    page = FastAPI(dependencies=[Depends(acc.authorize)])
    page.add_api_route("/zz-page", lambda: {"ok": True}, methods=["GET"])
    page.add_api_route("/api/zz-unlisted", lambda: {"ok": True}, methods=["GET"])
    try:
        with TestClient(page) as c:
            assert c.get("/zz-page").status_code == 200
            assert c.get("/api/zz-unlisted").status_code == 403  # under /api: a row is needed
    finally:
        acc.close()


# --- sign-in off: as today ------------------------------------------------------------------


def test_sign_in_off_me_says_open_demo(client):
    body = client.get("/api/auth/me").json()
    assert body["login_required"] is False and body["user"] is None
    assert body["permissions"] == [p.value for p in Permission]
    assert {r["role"]: set(r["permissions"]) for r in body["roles"]} == {
        r.value: {p.value for p in perms} for r, perms in ROLE_PERMISSIONS.items()
    }


def test_sign_in_off_nothing_is_refused_and_the_name_is_the_given_one(client):
    assert client.post("/api/simulation/pause").status_code == 200
    assert client.post("/api/simulation/resume").status_code == 200
    _, decision_id = start_case(client)
    reply = client.post("/api/overrides", json={
        "operator_id": "op-1", "decision_id": decision_id, "override_type": "CHANGE_PRIORITY",
        "reason": "field report", "new_priority": "CRITICAL", "break_glass": True})
    assert reply.json()["override"]["operator_id"] == "op-1"
    assert client.get("/docs").status_code == 200
    assert client.get("/openapi.json").status_code == 200


def test_sign_in_off_the_token_works_exactly_as_before(client, monkeypatch):
    monkeypatch.setenv("ADIP_API_TOKEN", "s3cret")
    denied = client.get("/api/state")
    assert denied.status_code == 401
    assert denied.json() == {"detail": "missing or invalid bearer token"}
    assert denied.headers["www-authenticate"] == "Bearer"
    assert client.get("/api/auth/me").status_code == 401  # behind the token, like every /api route
    ok = {"Authorization": "Bearer s3cret"}
    assert client.get("/api/state", headers=ok).status_code == 200
    assert client.get("/api/auth/me", headers=ok).json()["login_required"] is False
    # a session cookie means nothing when sign-in is off
    client.cookies.set(COOKIE, "x" * 43)
    assert client.get("/api/state").status_code == 401


def test_sign_in_off_login_and_logout_do_not_exist(client):
    assert client.post("/api/auth/login", json={"username": "admin", "password": PASSWORD}
                       ).status_code == 404
    assert client.post("/api/auth/logout").status_code == 404


def test_an_invalid_login_value_stops_the_app_from_starting(monkeypatch):
    monkeypatch.setenv("JEVCITY_LOGIN", "yes")
    with pytest.raises(ValueError, match="JEVCITY_LOGIN"):
        create_app()


# --- the chain check needs the `verify` permission (audit access-7) ----------------------------


def test_the_audit_chain_does_not_run_or_show_the_check_without_the_verify_permission(
    world, monkeypatch
):
    from jevcity.history import chain

    sign_in(world, "admin").post("/api/simulation/incident",
                                 json={"incident_type": "fire", "zone": "north"})
    runs = []
    real = chain.verify_rows
    monkeypatch.setattr(chain, "verify_rows", lambda rows: (runs.append(1), real(rows))[1])

    operator = sign_in(world, "operator").get("/api/audit/chain", params={"limit": 2}).json()
    assert runs == []  # the check did not run at all
    assert operator["ok"] is None and operator["broken_at"] is None
    assert operator["checked_at"] is None
    assert operator["entry_count"] >= 1 and operator["rows"]  # the rest stays
    assert all(row["result"] is None for row in operator["rows"])
    assert all(row["entry"] is not None for row in operator["rows"])

    for role in ("auditor", "reviewer", "admin", "manager"):
        body = sign_in(world, role).get("/api/audit/chain").json()
        assert body["ok"] is True and body["broken_at"] is None, role
        assert body["checked_at"] is not None
        assert {row["result"] for row in body["rows"]} == {"ok"}
    assert len(runs) == 4


def test_the_service_token_sees_the_chain_check(world, monkeypatch):
    monkeypatch.setenv("ADIP_API_TOKEN", TOKEN)
    body = browser(world, origin=False).get(
        "/api/audit/chain", headers={"Authorization": f"Bearer {TOKEN}"}).json()
    assert body["ok"] is True and body["checked_at"] is not None


# --- the picture that a person attaches is recorded under that person (audit access-8) ---------


@pytest.fixture
def vision_dir(tmp_path, monkeypatch):
    """Pictures go to a temporary folder (listed before `world`, so that it is set first)."""
    monkeypatch.setattr("jevcity.api.app.VISION_IMAGES", tmp_path / "images")


def test_an_attached_picture_is_recorded_under_the_signed_in_person(vision_dir, world):
    import base64
    from pathlib import Path

    scene = Path(__file__).resolve().parents[2] / "fixtures" / "vision" / "scene.png"
    operator = sign_in(world, "operator")
    incident = operator.post("/api/simulation/incident",
                             json={"incident_type": "accident", "zone": "north"}).json()["incident_id"]
    image = operator.post(
        "/api/images", json={"image_b64": base64.b64encode(scene.read_bytes()).decode()}
    ).json()["image_id"]
    assert operator.post(f"/api/incidents/{incident}/images", json={"image_id": image}
                         ).status_code == 200
    (entry,) = [e for e in world.engine.audit.entries(limit=200) if e.action == "VISION_ATTACHED"]
    assert entry.actor == "ops"
    assert f"image={image}" in entry.reason
