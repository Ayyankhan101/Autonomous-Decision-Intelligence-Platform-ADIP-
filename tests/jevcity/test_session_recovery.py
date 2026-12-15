from __future__ import annotations

import sqlite3
from contextlib import closing, contextmanager

import pytest
from fastapi.testclient import TestClient

from jevcity.api.app import build_engine, create_app
from jevcity.audit.log import AuditCheckpointError


@pytest.fixture
def pilot_db(monkeypatch, tmp_path):
    monkeypatch.setenv("JEVCITY_FEED_MODE", "mock")
    monkeypatch.setenv("JEVCITY_RECOVER_SESSION", "1")
    monkeypatch.setenv("JEVCITY_RATE_LIMIT", "0")
    monkeypatch.delenv("JEVCITY_READ_ONLY", raising=False)
    monkeypatch.delenv("ADIP_API_TOKEN", raising=False)
    return tmp_path / "pilot.db"


@contextmanager
def session(path):
    engine = build_engine(audit_path=path)
    try:
        with TestClient(create_app(engine)) as client:
            yield client, engine
    finally:
        engine.audit.close()


def report(client):
    response = client.post("/api/simulation/incident", json={
        "incident_type": "fire", "zone": "north", "severity": "severe", "multi_report": False,
    })
    assert response.status_code == 200
    return response.json()


def test_queue_decisions_and_fleet_survive_restart_and_reset(pilot_db):
    with session(pilot_db) as (client, _):
        first = report(client)
        assert client.post("/api/simulation/pause").status_code == 200
        snapshot = client.get("/api/dashboard").json()
        assert snapshot["incidents"]["incidents"][0]["assigned_resource_ids"]

    with session(pilot_db) as (client, _):
        assert client.get("/api/dashboard").json() == snapshot
        detail = client.get(f"/api/incidents/{first['incident_id']}").json()
        assert detail["latest_decision"]["decision_id"] == first["decision_ids"][0]
        assert detail["validation"]["event_id"] == detail["incident"]["provenance"]["report_id"]
        assert client.post("/api/simulation/resume").status_code == 200
        later = report(client)
        assert later["incident_id"] != first["incident_id"]
        assert later["decision_ids"][0] != first["decision_ids"][0]
        assert client.get("/api/audit/verify").json()["ok"]
        assert client.post("/api/simulation/reset", json={"session_seed": 42, "scenario_seed": 7}).status_code == 200
        reset = client.get("/api/dashboard").json()
        assert reset["incidents"]["incidents"] == []
        assert reset["decisions"]["decisions"] == []
        assert reset["audit"]["entries"]

    with session(pilot_db) as (client, _):
        assert client.get("/api/dashboard").json() == reset


def test_failed_checkpoint_rolls_back_incident_and_audit(pilot_db, monkeypatch):
    with session(pilot_db) as (client, engine):
        report(client)
        snapshot = client.get("/api/dashboard").json()

        def fail(*args):
            raise sqlite3.OperationalError("fixture write failure")

        with monkeypatch.context() as patch:
            patch.setattr(engine.audit, "save_checkpoint", fail)
            response = client.post("/api/simulation/reset", json={"session_seed": 1, "scenario_seed": 2})
            assert response.status_code == 503
            response = client.post("/api/simulation/incident", json={
                "incident_type": "fire", "zone": "south", "severity": "severe",
            })
            assert response.status_code == 503
        after = client.get("/api/dashboard").json()
        assert after["state"]["audit_write_failed"] is True
        assert after == {**snapshot, "state": {**snapshot["state"], "audit_write_failed": True}}
        assert client.get("/api/audit/verify").json()["ok"]

    with session(pilot_db) as (client, _):
        assert client.get("/api/dashboard").json() == snapshot
        report(client)
        assert client.get("/api/audit/verify").json()["ok"]


def test_another_process_cannot_overwrite_recovered_state(pilot_db):
    with session(pilot_db) as (first, _), session(pilot_db) as (stale, _):
        report(first)
        response = stale.post("/api/simulation/reset", json={"session_seed": 1, "scenario_seed": 2})
        assert response.status_code == 503
        expected = first.get("/api/dashboard").json()
    with session(pilot_db) as (client, _):
        assert client.get("/api/dashboard").json() == expected


def test_recovery_rejects_unmatched_audit_history(pilot_db):
    with session(pilot_db) as (client, engine):
        report(client)
        engine.audit.append(actor="fixture", action="OUT_OF_SESSION")
    with pytest.raises(AuditCheckpointError, match="audit history"):
        with session(pilot_db):
            pytest.fail("unexpectedly recovered a mismatched checkpoint")


def test_backup_recovers_the_latest_override(pilot_db):
    backup = pilot_db.with_name("backup.db")
    with session(pilot_db) as (client, _):
        original = report(client)
        override = client.post("/api/overrides", json={
            "operator_id": "recovery-test",
            "decision_id": original["decision_ids"][0],
            "override_type": "MARK_DATA_UNTRUSTED",
            "reason": "fixture sensor reliability review",
            "reason_code": "EXTERNAL_CONTEXT",
        })
        assert override.status_code == 200
        expected = client.get(f"/api/incidents/{original['incident_id']}").json()
        assert expected["latest_decision"]["decision_id"] == override.json()["decision_id"]
        with closing(sqlite3.connect(pilot_db)) as source, closing(sqlite3.connect(backup)) as target:
            source.backup(target)
        report(client)
    with session(backup) as (client, _):
        assert client.get(f"/api/incidents/{original['incident_id']}").json() == expected
        assert len(client.get("/api/incidents").json()["incidents"]) == 1
        assert client.get("/api/audit/verify").json()["ok"]
