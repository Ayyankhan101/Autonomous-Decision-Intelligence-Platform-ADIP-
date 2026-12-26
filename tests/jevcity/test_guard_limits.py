"""Guard limits: 413 declared-body cap, 429 per-client rate limit, disable switch.

Guards run in order on /api/*: body cap → rate limit → bearer auth. Both
limits are env-driven read at create_app time; tests pin the limiter off via
the autouse _rate_limit_off fixture."""
from __future__ import annotations

from fastapi.testclient import TestClient

from jevcity.api.app import create_app


def test_body_cap_413(monkeypatch):
    monkeypatch.setenv("JEVCITY_MAX_BODY_BYTES", "16")
    app = create_app()
    with TestClient(app) as c:
        resp = c.post("/api/simulation/pause", json={"note": "x" * 64})
    assert resp.status_code == 413
    assert resp.json()["detail"] == "request body too large"


def test_body_cap_passes_small_body(monkeypatch):
    monkeypatch.setenv("JEVCITY_MAX_BODY_BYTES", "16")
    app = create_app()
    with TestClient(app) as c:
        resp = c.post("/api/simulation/pause")
    assert resp.status_code in (200, 409)  # route ran; cap did not trigger


def test_rate_limit_429_with_retry_after(monkeypatch):
    monkeypatch.setenv("JEVCITY_RATE_LIMIT", "2")
    app = create_app()
    with TestClient(app) as c:
        assert c.get("/api/state").status_code == 200
        assert c.get("/api/state").status_code == 200
        third = c.get("/api/state")
    assert third.status_code == 429
    assert third.json()["detail"] == "rate limit exceeded"
    assert third.headers.get("retry-after") == "30"  # 1 token / (2 per min) = 30s


def test_rate_limit_zero_disables(monkeypatch):
    monkeypatch.setenv("JEVCITY_RATE_LIMIT", "0")
    app = create_app()
    with TestClient(app) as c:
        for _ in range(8):
            assert c.get("/api/state").status_code == 200


def test_static_paths_skip_rate_limit(monkeypatch):
    monkeypatch.setenv("JEVCITY_RATE_LIMIT", "2")
    app = create_app()
    with TestClient(app) as c:
        docs = [c.get("/docs")] + [c.get("/docs") for _ in range(4)]
    assert all(r.status_code == 200 for r in docs)  # threshold untouched by /docs

# --- audit access-2 / access-3 ---------------------------------------------------------------


def _call(app, method, url, *, root_path="", **kw):
    """One request through the ASGI interface as uvicorn makes it with `--root-path`: the prefix is
    part of the path in the scope, and `root_path` says what it is. (`TestClient(root_path=...)` does
    not put the prefix into the path, so it never shows this.)"""
    import asyncio

    import httpx

    async def go():
        transport = httpx.ASGITransport(app=app, root_path=root_path)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            return await client.request(method, url, **kw)

    return asyncio.run(go())


def test_the_token_is_checked_under_a_root_path(monkeypatch):
    monkeypatch.setenv("ADIP_API_TOKEN", "s3cret")
    app = create_app()
    assert _call(app, "GET", "/jev/api/state", root_path="/jev").status_code == 401
    assert _call(app, "POST", "/jev/api/simulation/pause", root_path="/jev").status_code == 401
    good = {"Authorization": "Bearer s3cret"}
    assert _call(app, "GET", "/jev/api/state", root_path="/jev", headers=good).status_code == 200


def test_the_rate_limit_and_the_body_cap_apply_under_a_root_path(monkeypatch):
    monkeypatch.setenv("JEVCITY_RATE_LIMIT", "2")
    monkeypatch.setenv("JEVCITY_MAX_BODY_BYTES", "100")
    app = create_app()
    big = {"content": b'{"note": "' + b"x" * 200 + b'"}', "headers": {"content-type": "application/json"}}
    assert _call(app, "POST", "/jev/api/simulation/pause", root_path="/jev", **big).status_code == 413
    codes = [_call(app, "GET", "/jev/api/state", root_path="/jev").status_code for _ in range(3)]
    assert codes == [200, 200, 429]


def test_the_limit_counts_an_ipv6_block_as_one_client(monkeypatch):
    monkeypatch.setenv("JEVCITY_RATE_LIMIT", "2")
    app = create_app()
    first = TestClient(app, client=("2001:db8:1:2::1", 1))
    second = TestClient(app, client=("2001:db8:1:2:ffff::9", 1))
    assert first.get("/api/state").status_code == 200
    assert second.get("/api/state").status_code == 200
    assert first.get("/api/state").status_code == 429


def test_the_limiter_forgets_clients_that_have_refilled(monkeypatch):
    from jevcity.api.app import _RateLimiter

    clock = [1000.0]
    monkeypatch.setattr("jevcity.api.app.time.monotonic", lambda: clock[0])
    limiter = _RateLimiter(60, max_keys=100)  # one token a second
    for i in range(250):
        assert limiter.take(f"host-{i}") == 0.0
    assert len(limiter._buckets) <= 100  # a flood of names cannot grow the table without end
    clock[0] += 120  # every bucket is full again, so it holds no more than a new one
    limiter.take("late")
    assert len(limiter._buckets) == 1


def test_a_client_name_that_is_not_an_address_is_cut_short():
    from jevcity.api.access import _client_key

    assert len(_client_key("not-an-ip-" + "A" * 8000)) <= 64
    assert _client_key("203.0.113.9") == "203.0.113.9"
