"""Small fixes of the audit of the API (access-8 to access-11, platform-6, platform-10, dashboard-2).

Every test builds its own app. Images go to a temporary folder, never to `datasets/vision`.
"""
from __future__ import annotations

import base64
import hashlib
import threading
import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from jevcity.api.app import build_engine, create_app

SCENE = Path(__file__).resolve().parents[2] / "fixtures" / "vision" / "scene.png"
IMAGE_B64 = base64.b64encode(SCENE.read_bytes()).decode()
IMAGE_SHA = hashlib.sha256(SCENE.read_bytes()).hexdigest()


@pytest.fixture
def images(tmp_path, monkeypatch):
    monkeypatch.setattr("jevcity.api.app.VISION_IMAGES", tmp_path / "images")
    monkeypatch.delenv("ADIP_API_TOKEN", raising=False)
    return tmp_path / "images"


@pytest.fixture
def engine():
    eng = build_engine()
    yield eng
    eng.audit.close()


def _attach(client, engine):
    incident = client.post("/api/simulation/incident",
                           json={"incident_type": "accident", "zone": "north"}).json()["incident_id"]
    image = client.post("/api/images", json={"image_b64": IMAGE_B64}).json()["image_id"]
    attached = client.post(f"/api/incidents/{incident}/images", json={"image_id": image})
    assert attached.status_code == 200, attached.text
    return incident, image


def _vision_entries(engine):
    return [e for e in engine.audit.entries(limit=200) if e.action == "VISION_ATTACHED"]


# --- access-8 / platform-11 (second part): who attached the picture, and which picture ------


def test_the_audit_names_the_picture_by_its_hash(images, engine):
    client = TestClient(create_app(engine))
    _, image = _attach(client, engine)
    (entry,) = _vision_entries(engine)
    assert image == IMAGE_SHA
    assert f"image={IMAGE_SHA}" in entry.reason
    assert entry.actor == "system"  # sign-in off: as before


def test_engine_attach_image_takes_the_actor_and_records_the_hash(images, engine):
    from jevcity.schemas import (
        DamageSeverity, IncidentType, SceneType, SeverityHint, VisionFacts, VisionMode, Zone,
    )

    engine.simulation.start(42, 7)
    engine.simulation.inject_incident(IncidentType.ACCIDENT, Zone.NORTH, SeverityHint.MINOR)
    incident_id = engine.process_pending()[0].incident_id
    facts = VisionFacts(
        image_sha256="a" * 64, scene=SceneType.ACCIDENT, objects=["car"],
        damage_severity=DamageSeverity.LOW, injuries_visible=False,
        confidence={"scene": 0.9}, model_id="mock-vlm", model_version="0.1.0",
        mode=VisionMode.MOCK, latency_ms=1.0,
    )
    engine.attach_image(incident_id, facts, actor="u-operator")
    (entry,) = _vision_entries(engine)
    assert entry.actor == "u-operator"
    assert f"image={'a' * 64}" in entry.reason


# --- access-9: a shared cache may keep a picture only when nobody has to sign in ---------------


def test_a_picture_is_public_only_when_nothing_protects_it(images, engine, monkeypatch):
    client = TestClient(create_app(engine))
    image = client.post("/api/images", json={"image_b64": IMAGE_B64}).json()["image_id"]
    open_mode = client.get(f"/api/images/{image}/raw")
    assert open_mode.status_code == 200
    assert open_mode.headers["cache-control"] == "public, max-age=86400"

    monkeypatch.setenv("ADIP_API_TOKEN", "s3cret")
    guarded = client.get(f"/api/images/{image}/raw", headers={"Authorization": "Bearer s3cret"})
    assert guarded.status_code == 200
    assert guarded.headers["cache-control"] == "private, no-store"


# --- access-10: the refusal of a recording name does not give away the install path ------------


def test_a_refused_recording_name_does_not_show_the_install_path(images, engine):
    from jevcity.paths import REPO_ROOT

    client = TestClient(create_app(engine))
    reply = client.post("/api/simulation/start", json={"recording": "/etc/passwd"})
    assert reply.status_code == 422
    assert "datasets/jevcity" in reply.json()["detail"]
    assert str(REPO_ROOT) not in reply.text


def test_load_recording_message_is_relative_to_the_repository(tmp_path):
    from jevcity.paths import REPO_ROOT
    from jevcity.simulation.replay import load_recording

    with pytest.raises(ValueError) as caught:
        load_recording(tmp_path / "nope.jsonl")
    assert "recording must live under datasets/jevcity" in str(caught.value)
    assert str(REPO_ROOT) not in str(caught.value)


# --- access-11: a token variable that is set but empty must not leave the API open -----------


@pytest.mark.parametrize("value", ["", " ", "   \t"])
def test_an_empty_token_variable_stops_the_start(images, monkeypatch, value):
    monkeypatch.setenv("ADIP_API_TOKEN", value)
    with pytest.raises(ValueError, match="ADIP_API_TOKEN is set but empty"):
        create_app(build_engine())


def test_an_unset_token_variable_is_still_open_dev_mode(images, engine):
    assert TestClient(create_app(engine)).get("/api/state").status_code == 200


# --- dashboard-2 (server part): the last Laya status belongs to the mode that gave it ------------


def test_last_laya_status_is_empty_until_the_next_decision_in_the_new_mode(engine):
    client = TestClient(create_app(engine))
    incident = {"incident_type": "fire", "zone": "north"}
    assert client.post("/api/simulation/incident", json=incident).status_code == 200
    assert client.get("/api/state").json()["last_laya_status"] == "ok"

    assert client.post("/api/simulation/laya-mode", json={"mode": "live"}).status_code == 200
    state = client.get("/api/state").json()
    assert state["laya_mode"] == "live" and state["decision_count"] == 1
    assert state["last_laya_status"] is None  # the mock answered, not the live model

    # the same mode again changes nothing; going back clears it again
    client.post("/api/simulation/laya-mode", json={"mode": "live"})
    client.post("/api/simulation/laya-mode", json={"mode": "mock"})
    assert client.get("/api/state").json()["last_laya_status"] is None

    assert client.post("/api/simulation/incident", json=incident).status_code == 200
    assert client.get("/api/state").json()["last_laya_status"] == "ok"
    # the dashboard bundle says the same
    assert client.get("/api/dashboard").json()["state"]["last_laya_status"] == "ok"


def test_an_override_does_not_bring_back_the_old_mode_status(engine):
    """An override is a copy of the decision that it overrides, `laya` block included. It never
    asked Laya, so it must not make the status of the old mode come back."""
    client = TestClient(create_app(engine))
    made = client.post("/api/simulation/incident",
                       json={"incident_type": "fire", "zone": "north"}).json()
    client.post("/api/simulation/laya-mode", json={"mode": "live"})
    assert client.get("/api/state").json()["last_laya_status"] is None
    done = client.post("/api/overrides", json={
        "operator_id": "op-1", "decision_id": made["decision_ids"][0],
        "override_type": "CHANGE_PRIORITY", "reason": "checked by phone", "new_priority": "LOW",
    })
    assert done.status_code == 200, done.text
    state = client.get("/api/state").json()
    assert state["decision_count"] == 2
    assert state["last_laya_status"] is None


def test_a_reoptimised_decision_asked_the_current_mode(engine):
    client = TestClient(create_app(engine))
    client.post("/api/simulation/incident", json={"incident_type": "fire", "zone": "north"})
    client.post("/api/simulation/laya-mode", json={"mode": "cache"})
    client.post("/api/simulation/laya-mode", json={"mode": "mock"})
    assert client.get("/api/state").json()["last_laya_status"] is None
    moved = client.post("/api/policy/position", json={"position": "ECO", "reoptimise_active": True})
    assert moved.status_code == 200 and moved.json()["reoptimised"] == 1
    assert client.get("/api/state").json()["last_laya_status"] == "ok"


def test_last_laya_status_after_a_reset_counts_the_new_decisions(engine):
    client = TestClient(create_app(engine))
    incident = {"incident_type": "fire", "zone": "north"}
    client.post("/api/simulation/incident", json=incident)
    client.post("/api/simulation/laya-mode", json={"mode": "live"})
    client.post("/api/simulation/laya-mode", json={"mode": "mock"})
    client.post("/api/simulation/reset", json={})
    assert client.get("/api/state").json()["last_laya_status"] is None
    client.post("/api/simulation/incident", json=incident)
    assert client.get("/api/state").json()["last_laya_status"] == "ok"


# --- platform-6 / platform-10: the weather chip and the refresh button ------------------------------


def _live_app(monkeypatch, handler):
    """A live-mode app whose only feed is the weather feed, over a fake transport."""
    import httpx

    from jevcity.feeds import FeedManager, WeatherFeed
    from jevcity.schemas import FeedMode
    from jevcity.simulation.state import SimulationState

    monkeypatch.delenv("RELIEFWEB_APPNAME", raising=False)
    monkeypatch.setenv("JEVCITY_FEED_MODE", "live")
    transport = httpx.Client(transport=httpx.MockTransport(handler))
    manager = FeedManager([WeatherFeed(transport)], SimulationState(), client=transport)
    monkeypatch.setattr(manager, "start", lambda: None)
    monkeypatch.setattr("jevcity.api.app.FeedManager", lambda **kwargs: manager)
    engine = build_engine(feed_mode=FeedMode.LIVE)
    return TestClient(create_app(engine)), manager, engine


def _weather_json(rain_mm: float) -> dict:
    return {"current": {"time": "2026-12-26T10:00", "interval": 900, "temperature_2m": 31.0,
                        "precipitation": rain_mm, "wind_speed_10m": 12.0, "weather_code": 65}}


def test_weather_is_shown_only_while_its_feed_is_ok_and_fresh(monkeypatch):
    from datetime import datetime, timedelta, timezone

    import httpx

    state = {"up": True}

    def handler(request):
        return httpx.Response(200, json=_weather_json(2.5)) if state["up"] else httpx.Response(503)

    client, manager, engine = _live_app(monkeypatch, handler)
    try:
        manager.poll_once()
        fresh = client.get("/api/feeds").json()
        assert fresh["weather"]["flood_risk"] is True  # 2.5 mm in 15 minutes is heavy rain
        assert fresh["feeds"][0]["ok"] is True

        # the source goes down: the circuit opens after three failures
        state["up"] = False
        for _ in range(3):
            manager._health["weather"]._held_until = 0
            manager.poll_once()
        down = client.get("/api/feeds").json()
        assert down["feeds"][0]["ok"] is False
        assert down["weather"] is None  # an old reading must not look current
        assert down["advisories"] == []

        # the source is back
        state["up"] = True
        manager._health["weather"]._held_until = 0
        manager.poll_once()
        assert client.get("/api/feeds").json()["weather"]["flood_risk"] is True

        # ok, but the last poll is older than two cycles (the rule of `context_snapshot`)
        old = datetime.now(timezone.utc) - timedelta(seconds=2 * manager.cycle_seconds + 5)
        manager._health["weather"].last_poll = old
        assert client.get("/api/feeds").json()["weather"] is None
    finally:
        engine.audit.close()


def test_a_second_refresh_within_30_seconds_makes_no_outside_request(monkeypatch):
    import httpx

    calls = []

    def handler(request):
        calls.append(1)
        return httpx.Response(200, json=_weather_json(0.0))

    client, manager, engine = _live_app(monkeypatch, handler)
    try:
        first = client.post("/api/feeds/refresh")
        assert first.status_code == 200
        made = len(calls)
        assert made >= 1
        second = client.post("/api/feeds/refresh")
        assert second.status_code == 429
        assert 1 <= int(second.headers["retry-after"]) <= 30
        assert "30 seconds" in second.json()["detail"]
        assert len(calls) == made  # no request left the machine

        # after the pause it runs again
        monkeypatch.setattr("jevcity.api.app.FEED_REFRESH_MIN_SECONDS", 0.05)
        time.sleep(0.1)
        assert client.post("/api/feeds/refresh").status_code == 200
        assert len(calls) > made
    finally:
        engine.audit.close()


def test_two_refreshes_at_the_same_moment_run_one_poll(monkeypatch):
    import httpx

    calls = []
    gate = threading.Event()

    def handler(request):
        calls.append(1)
        gate.wait(2)
        return httpx.Response(200, json=_weather_json(0.0))

    client, manager, engine = _live_app(monkeypatch, handler)
    try:
        answers = []
        threads = [threading.Thread(target=lambda: answers.append(
            client.post("/api/feeds/refresh").status_code)) for _ in range(2)]
        for thread in threads:
            thread.start()
        deadline = time.time() + 2
        while not answers and time.time() < deadline:  # the second call is refused at once
            time.sleep(0.01)
        gate.set()
        for thread in threads:
            thread.join(3)
        assert sorted(answers) == [200, 429]
        assert len(calls) == 1
    finally:
        engine.audit.close()
