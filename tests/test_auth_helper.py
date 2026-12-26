"""The shared bearer check (adip/auth.py) used by both HTTP surfaces.

Regression: `secrets.compare_digest` raises TypeError for non-ASCII str, so a client-chosen
header like `Bearer é` used to surface as an HTTP 500 instead of a 401.
"""
from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from adip.auth import bearer_ok


def test_open_when_token_unset(monkeypatch):
    monkeypatch.delenv("ADIP_API_TOKEN", raising=False)
    assert bearer_ok("") is True
    assert bearer_ok("Bearer anything") is True


@pytest.mark.parametrize(
    ("header", "expected"),
    [
        ("Bearer s3cret", True),
        ("bearer s3cret", True),  # scheme is case-insensitive
        ("Bearer wrong", False),
        ("Token s3cret", False),  # non-bearer scheme
        ("s3cret", False),  # no scheme
        ("", False),
        ("Bearer é", False),  # non-ASCII must be a clean False, never an exception
        ("Bearer ÿþ", False),
    ],
)
def test_token_matrix(monkeypatch, header, expected):
    monkeypatch.setenv("ADIP_API_TOKEN", "s3cret")
    assert bearer_ok(header) is expected


def test_non_ascii_bearer_is_401_on_both_apis(monkeypatch):
    monkeypatch.setenv("ADIP_API_TOKEN", "s3cret")
    monkeypatch.setenv("JEVCITY_RATE_LIMIT", "0")
    monkeypatch.setenv("JEVCITY_AUDIT_PATH", ":memory:")
    from jevcity.api.app import create_app
    from serving.app import app as serving_app

    bad = {"Authorization": "Bearer é".encode("latin-1")}
    jev = TestClient(create_app(), raise_server_exceptions=False)
    assert jev.get("/api/state", headers=bad).status_code == 401
    srv = TestClient(serving_app, raise_server_exceptions=False)
    assert srv.post("/decide", json={"text": "hello there"}, headers=bad).status_code == 401


@pytest.mark.parametrize("value", ["", " ", "  \t "])
def test_a_token_variable_that_is_set_but_empty_stops_the_start(monkeypatch, value):
    from adip.auth import check_token_env

    monkeypatch.setenv("ADIP_API_TOKEN", value)
    with pytest.raises(ValueError, match="ADIP_API_TOKEN is set but empty"):
        check_token_env()


def test_check_token_env_accepts_unset_and_a_real_token(monkeypatch):
    from adip.auth import check_token_env

    monkeypatch.delenv("ADIP_API_TOKEN", raising=False)
    check_token_env()
    monkeypatch.setenv("ADIP_API_TOKEN", "s3cret")
    check_token_env()


def test_serving_does_not_start_with_an_empty_token(monkeypatch):
    import importlib

    from serving import app as appmod

    monkeypatch.setenv("ADIP_API_TOKEN", "")
    with pytest.raises(ValueError, match="ADIP_API_TOKEN is set but empty"):
        importlib.reload(appmod)
