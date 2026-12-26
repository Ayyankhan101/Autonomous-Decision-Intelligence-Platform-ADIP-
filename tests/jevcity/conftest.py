from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import pytest
from fastapi.testclient import TestClient

from jevcity.api.app import build_engine, create_app

@pytest.fixture(autouse=True)
def _memory_audit(monkeypatch):
    """Pin the audit store to :memory: so tests never share or write the
    durable audit.db (build_engine now resolves JEVCITY_AUDIT_PATH env)."""
    monkeypatch.setenv("JEVCITY_AUDIT_PATH", ":memory:")


@pytest.fixture(autouse=True)
def _images_in_tmp(monkeypatch, tmp_path):
    """Uploaded pictures go to a temporary folder. The app clears stray image files in its folder
    when it starts, so a test must never point it at the folder that a running server uses."""
    monkeypatch.setattr("jevcity.api.app.VISION_IMAGES", tmp_path / "images")


@pytest.fixture(autouse=True)
def _rate_limit_off(monkeypatch):
    """Tests make unbounded sequential calls per client; limit tests opt in
    by setting JEVCITY_RATE_LIMIT themselves before building the app."""
    monkeypatch.setenv("JEVCITY_RATE_LIMIT", "0")


@pytest.fixture(autouse=True)
def _no_laya_mode_env(monkeypatch):
    """scripts/run_live.sh exports JEVCITY_LAYA_MODE=live; tests must stay on the mock
    adapter unless they opt in themselves."""
    monkeypatch.delenv("JEVCITY_LAYA_MODE", raising=False)


@pytest.fixture(autouse=True)
def _no_road_router(monkeypatch):
    """A developer's JEVCITY_OSRM_URL must not make tests call a router."""
    monkeypatch.delenv("JEVCITY_OSRM_URL", raising=False)


@pytest.fixture(autouse=True)
def _default_service_radius(monkeypatch):
    """A developer's JEVCITY_SERVICE_RADIUS_KM must not change which reports tests hold."""
    monkeypatch.delenv("JEVCITY_SERVICE_RADIUS_KM", raising=False)


@pytest.fixture(autouse=True)
def _no_login_or_history_env(monkeypatch):
    """A developer's sign-in mode, accounts or history file must not reach the tests. The history
    follows the audit store, which is ":memory:" here."""
    for name in ("JEVCITY_LOGIN", "JEVCITY_ACCOUNTS_PATH", "JEVCITY_HISTORY_PATH"):
        monkeypatch.delenv(name, raising=False)


@pytest.fixture
def engine():
    eng = build_engine()
    yield eng
    eng.audit.close()


@pytest.fixture
def client(engine):
    app = create_app(engine)
    with TestClient(app) as c:
        yield c
