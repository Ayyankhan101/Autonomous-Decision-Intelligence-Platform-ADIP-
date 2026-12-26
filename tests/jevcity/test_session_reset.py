"""Starting or resetting a session forgets all per-session engine state.

Regression: /api/simulation/reset cleared stream-trust scores and the audit-write-failed
banner, but /api/simulation/start did not, so a source flagged in one session stayed flagged
in the next and the same seeds no longer reproduced the same decisions.
"""
from __future__ import annotations

import pytest

_SEEDS = {"session_seed": 42, "scenario_seed": 7}


def _dirty_session(client, engine) -> None:
    """Leave behind every kind of per-session state a restart must forget."""
    assert client.post("/api/simulation/start", json=_SEEDS).status_code == 200
    created = client.post(
        "/api/simulation/incident",
        json={"incident_type": "accident", "zone": "north", "severity": "severe"},
    ).json()
    assert created["decision_ids"]
    sybil = client.post("/api/simulation/sybil", json={"incident_type": "accident", "zone": "east"})
    assert sybil.status_code == 200
    assert engine.trust.flagged(), "precondition: the sybil flood must flag fake sources"
    assert engine.decision_history
    engine.audit_write_failed = True  # as if a DECISION_EMITTED audit write had failed


@pytest.mark.parametrize("route", ["/api/simulation/start", "/api/simulation/reset"])
def test_session_boundary_clears_per_session_state(client, engine, route):
    _dirty_session(client, engine)
    ids_before = [d.decision_id for d in engine.decision_history]

    assert client.post(route, json=_SEEDS).status_code == 200

    assert engine.decisions == {}
    assert engine.decision_history == []
    assert engine.trust.veracity == {}  # no flagged source leaks into the new session
    assert engine.audit_write_failed is False
    assert engine._latest_decision("inc-00001") is None  # latest-decision cache emptied too

    # ids stay monotonic across sessions: the durable audit chain must never see a repeat
    new_id = client.post(
        "/api/simulation/incident",
        json={"incident_type": "accident", "zone": "north", "severity": "severe"},
    ).json()["decision_ids"][0]
    assert new_id not in ids_before


@pytest.mark.parametrize("route", ["/api/simulation/start", "/api/simulation/reset"])
def test_a_lost_session_end_entry_shows_the_warning(client, engine, route, monkeypatch):
    _dirty_session(client, engine)

    def broken(**_kwargs):
        raise OSError("disk full")

    monkeypatch.setattr(engine.audit, "append", broken)
    assert client.post(route, json=_SEEDS).status_code == 200
    assert client.get("/api/state").json()["audit_write_failed"] is True
