"""JEVCITY_LAYA_MODE (mock | cache | live) is read at startup, next to JEVCITY_FEED_MODE."""
from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from jevcity.api.app import build_engine, create_app
from jevcity.schemas import LayaMode


def test_default_is_mock(monkeypatch):
    monkeypatch.delenv("JEVCITY_LAYA_MODE", raising=False)
    eng = build_engine()
    assert eng.adapter.mode is LayaMode.MOCK
    eng.audit.close()


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("mock", LayaMode.MOCK),
        ("cache", LayaMode.CACHE),
        ("live", LayaMode.LIVE),
        ("LIVE", LayaMode.LIVE),
        ("  Cache ", LayaMode.CACHE),
    ],
)
def test_env_selects_adapter_mode(monkeypatch, raw, expected):
    monkeypatch.setenv("JEVCITY_LAYA_MODE", raw)
    eng = build_engine()
    assert eng.adapter.mode is expected
    eng.audit.close()


def test_explicit_argument_wins_over_env(monkeypatch):
    monkeypatch.setenv("JEVCITY_LAYA_MODE", "live")
    eng = build_engine(mode=LayaMode.CACHE)
    assert eng.adapter.mode is LayaMode.CACHE
    eng.audit.close()


@pytest.mark.parametrize("raw", ["bogus", "", "   ", "mocked", "true"])
def test_invalid_value_raises_a_clear_error(monkeypatch, raw):
    monkeypatch.setenv("JEVCITY_LAYA_MODE", raw)
    with pytest.raises(ValueError) as err:
        build_engine()
    message = str(err.value)
    assert "JEVCITY_LAYA_MODE" in message
    assert "mock" in message and "cache" in message and "live" in message


def test_invalid_value_fails_create_app_without_an_engine(monkeypatch):
    monkeypatch.setenv("JEVCITY_LAYA_MODE", "bogus")
    with pytest.raises(ValueError, match="JEVCITY_LAYA_MODE"):
        create_app()


def test_state_reports_the_configured_mode(monkeypatch):
    monkeypatch.setenv("JEVCITY_LAYA_MODE", "cache")
    eng = build_engine()
    with TestClient(create_app(eng)) as client:
        assert client.get("/api/state").json()["laya_mode"] == "cache"
    eng.audit.close()
