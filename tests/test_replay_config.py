"""A replay under a changed configuration is not an integrity failure (platform-14)."""
from __future__ import annotations

import json
import sqlite3

import pytest

fastapi = pytest.importorskip("fastapi")
from fastapi.testclient import TestClient  # noqa: E402

TEXT = "my password reset link is broken"


@pytest.fixture
def client(tmp_path, monkeypatch, fake_agent):
    from serving import app as appmod
    from serving.pipeline import DecisionService

    db = tmp_path / "audit.db"
    monkeypatch.setattr(appmod, "svc", DecisionService(audit_path=db))
    monkeypatch.setattr(appmod, "AUDIT_DB", db)
    client = TestClient(appmod.app)
    client.audit_db = db
    return client


def _decide(client) -> str:
    return client.post("/decide", json={"text": TEXT}).json()["decision_id"]


def _replay(client, decision_id):
    return client.get(f"/audit/{decision_id}/replay")


def _edit_row(client, sql, *args):
    conn = sqlite3.connect(client.audit_db)
    conn.execute(sql, args)
    conn.commit()
    conn.close()


@pytest.mark.parametrize("name", ["DEPT_TEMPERATURE", "REFUND_TEMPERATURE"])
def test_a_refit_temperature_is_reported_as_another_configuration(client, monkeypatch, name):
    import serving.pipeline as pl

    decision_id = _decide(client)
    assert _replay(client, decision_id).status_code == 200

    monkeypatch.setattr(pl, name, getattr(pl, name) * 1.5)
    reply = _replay(client, decision_id)

    assert reply.status_code == 409
    assert "another configuration" in reply.json()["detail"]
    assert "broken" not in reply.json()["detail"]


def test_a_changed_question_set_is_reported_as_another_configuration(client, monkeypatch):
    from adip.questions import QUESTIONS

    decision_id = _decide(client)
    monkeypatch.setitem(QUESTIONS["urgency"], "instructions", "How bad is it?")

    assert _replay(client, decision_id).status_code == 409


def test_a_changed_checkpoint_revision_is_reported_as_another_configuration(client, monkeypatch):
    decision_id = _decide(client)
    monkeypatch.setattr("serving.pipeline.CHECKPOINT_REVISION", "0" * 40)

    assert _replay(client, decision_id).status_code == 409


def test_a_changed_dtype_is_reported_as_another_configuration(client, monkeypatch):
    decision_id = _decide(client)
    monkeypatch.setattr("serving.pipeline.DTYPE", "bfloat16")

    assert _replay(client, decision_id).status_code == 409


def test_a_tampered_row_under_the_same_configuration_is_still_an_integrity_failure(client):
    decision_id = _decide(client)
    _edit_row(client, "UPDATE decisions SET decision_json=? WHERE decision_id=?",
              json.dumps({"department": "sales"}), decision_id)

    reply = _replay(client, decision_id)

    assert reply.status_code == 500
    assert reply.json()["detail"] == "REPLAY MISMATCH — audit integrity broken"


def test_the_row_stores_the_configuration_that_made_it(client):
    from adip.config import CHECKPOINT_REVISION, DEPT_TEMPERATURE, DTYPE, REFUND_TEMPERATURE
    from adip.questions import question_set_sha256

    decision_id = _decide(client)
    (stored,) = sqlite3.connect(client.audit_db).execute(
        "SELECT config_json FROM decisions WHERE decision_id=?", (decision_id,)).fetchone()

    config = json.loads(stored)
    assert config["dept_temperature"] == DEPT_TEMPERATURE
    assert config["refund_temperature"] == REFUND_TEMPERATURE
    assert config["questions_sha256"] == question_set_sha256()
    assert config["checkpoint_revision"] == CHECKPOINT_REVISION
    assert config["dtype"] == DTYPE


def test_an_old_row_without_a_stamp_is_judged_by_its_payload_version(client):
    decision_id = _decide(client)
    _edit_row(client, "UPDATE decisions SET config_json=NULL, payload_version=1 "
                      "WHERE decision_id=?", decision_id)

    assert _replay(client, decision_id).status_code == 409


def test_an_old_row_without_a_stamp_that_mismatches_says_a_changed_setting_is_possible(client):
    decision_id = _decide(client)
    _edit_row(client, "UPDATE decisions SET config_json=NULL, decision_json=? "
                      "WHERE decision_id=?", json.dumps({"department": "sales"}), decision_id)

    reply = _replay(client, decision_id)

    assert reply.status_code == 500
    assert "no configuration record" in reply.json()["detail"]


def test_an_old_database_gets_the_new_column(tmp_path):
    from serving.pipeline import AuditLog

    db = tmp_path / "old.db"
    conn = sqlite3.connect(db)
    conn.executescript(
        "CREATE TABLE decisions (id INTEGER PRIMARY KEY AUTOINCREMENT, decision_id TEXT UNIQUE "
        "NOT NULL, ts_utc TEXT NOT NULL, text_redacted TEXT NOT NULL, route TEXT NOT NULL, "
        "decision_json TEXT NOT NULL, stage_ms_json TEXT NOT NULL, pipeline_ms REAL NOT NULL, "
        "payload_version INTEGER NOT NULL, vision_json TEXT);")
    conn.close()

    log = AuditLog(db)
    log.append({"decision_id": "d1", "ts_utc": "t", "text_redacted": "x", "route": "AUTO",
                "decision_json": "{}", "stage_ms_json": "{}", "pipeline_ms": 1.0,
                "payload_version": 3})

    assert log.fetch("d1")["config_json"] is None
    log.close()
