"""Small fixes of the audit of the API (access-8 to access-11, platform-6, platform-10, dashboard-2).

Every test builds its own app. Images go to a temporary folder, never to `datasets/vision`.
"""
from __future__ import annotations

import base64
import hashlib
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
