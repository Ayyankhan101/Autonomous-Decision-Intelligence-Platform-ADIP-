"""Audit persistence: build_engine durable-by-default, env override, chain survives restart.

Builds on tests/test_audit.py (raw AuditLog basics) — this file covers the
build_engine resolution seam + restart-survival invariant."""
from __future__ import annotations

import sqlite3
from contextlib import closing
from pathlib import Path

from fastapi.testclient import TestClient

from jevcity.api.app import build_engine, create_app
from jevcity.audit.log import AuditLog
from jevcity.schemas import IncidentType, SeverityHint, Zone


def test_default_audit_path_is_durable(monkeypatch, tmp_path):
    import jevcity.api.app as app_mod
    from jevcity.paths import AUDIT_DB, REPO_ROOT

    # the shipped default is repo-anchored (cwd-independent) ...
    assert AUDIT_DB == REPO_ROOT / "jevcity" / "audit" / "audit.db"
    # ... and build_engine falls back to it; redirect so the test never touches the real DB
    monkeypatch.delenv("JEVCITY_AUDIT_PATH", raising=False)
    target = tmp_path / "default.db"
    monkeypatch.setattr(app_mod, "AUDIT_DB", target)
    eng = build_engine()
    try:
        assert Path(eng.audit.path) == target
    finally:
        eng.audit.close()


def test_env_selects_audit_path(monkeypatch, tmp_path):
    target = tmp_path / "env.db"
    monkeypatch.setenv("JEVCITY_AUDIT_PATH", str(target))
    eng = build_engine()
    try:
        assert Path(eng.audit.path) == target
    finally:
        eng.audit.close()


def test_decision_ids_do_not_repeat_after_restart(tmp_path):
    db = tmp_path / "ids.db"

    def run_once() -> list[str]:
        eng = build_engine(audit_path=str(db))
        eng.simulation.start(42, 7)
        try:
            records = []
            for _ in range(2):
                eng.simulation.inject_incident(
                    IncidentType("accident"), Zone("north"), SeverityHint("severe")
                )
                records += eng.process_pending()
            return [r.decision_id for r in records]
        finally:
            eng.audit.close()

    first = run_once()
    second = run_once()
    assert first and second
    assert not set(first) & set(second)
    # chain still intact across both sessions
    reopened = AuditLog(db)
    assert reopened.chain_report()["ok"] is True
    reopened.close()


def test_pilot_reads_restored_audit_and_continues_the_chain(monkeypatch, tmp_path):
    monkeypatch.setenv("JEVCITY_FEED_MODE", "mock")
    monkeypatch.setenv("JEVCITY_READ_ONLY", "1")
    monkeypatch.delenv("ADIP_API_TOKEN", raising=False)
    original, backup, restored = (tmp_path / f"{name}.db" for name in ("original", "backup", "restored"))

    with closing(build_engine(audit_path=str(original)).audit) as audit:
        entry = audit.append(actor="pilot-drill", action="DECISION_RECORDED", decision_id="dec-000001")
        with closing(sqlite3.connect(f"{original.as_uri()}?mode=ro", uri=True)) as source:
            with closing(sqlite3.connect(backup)) as destination:
                source.backup(destination)
        later = audit.append(actor="pilot-drill", action="POST_BACKUP")

    with closing(sqlite3.connect(f"{backup.as_uri()}?mode=ro", uri=True)) as source:
        with closing(sqlite3.connect(restored)) as destination:
            source.backup(destination)
            assert destination.execute("PRAGMA integrity_check").fetchall() == [("ok",)]

    engine = build_engine(audit_path=str(restored))
    with closing(engine.audit), TestClient(create_app(engine)) as client:
        assert client.get("/api/audit/verify").json() == {
            "ok": True, "entry_count": 1, "broken_at": None,
        }
        assert [row["entry_hash"] for row in client.get("/api/audit").json()["entries"]] == [entry.entry_hash]
        assert client.get("/api/dashboard").json()["incidents"]["incidents"] == []
        assert client.post("/api/simulation/start").status_code == 403
        resumed = engine.audit.append(actor="pilot-drill", action="RECOVERY_CHECK")
        assert resumed.previous_hash == entry.entry_hash
        assert resumed.entry_hash != later.entry_hash
        assert client.get("/api/audit/verify").json() == {
            "ok": True, "entry_count": 2, "broken_at": None,
        }


def test_failed_append_does_not_burn_an_entry_id(tmp_path):
    """A failed append must not consume an id: otherwise ids gain a gap and, after a
    restart (counter reloaded from the row count), the next append collides with an
    existing primary key and the log can never be appended to again."""
    import pytest

    path = tmp_path / "audit.db"
    log = AuditLog(path)
    log.append(actor="a", action="X")
    with pytest.raises(Exception):  # noqa: B017 - any failure while building the entry
        log.append(actor="a", action="X", timestamp="not-a-datetime")  # type: ignore[arg-type]
    ok = log.append(actor="a", action="X")
    assert ok.entry_id == "aud-000002"  # dense: the failed attempt took no id
    log.close()

    reopened = AuditLog(path)
    try:
        assert reopened.append(actor="a", action="X").entry_id == "aud-000003"
        assert reopened.validate_chain()
    finally:
        reopened.close()


def test_log_with_an_existing_id_gap_stays_appendable(tmp_path):
    """Logs written before failed appends stopped burning ids may already have a gap
    (count != highest id); reopening must continue after the highest id, not count+1."""
    import sqlite3

    path = tmp_path / "audit.db"
    log = AuditLog(path)
    log.append(actor="a", action="X")
    log.append(actor="a", action="X")
    log.close()

    # hand-make a gap the way the old bug did: aud-000003 is missing, aud-000004 exists
    conn = sqlite3.connect(path)
    row = conn.execute("SELECT * FROM audit_log ORDER BY rowid DESC LIMIT 1").fetchone()
    conn.execute(
        "INSERT INTO audit_log VALUES (?,?,?,?,?,?,?,?,?,?,?,?)", ("aud-000004", *row[1:])
    )
    conn.commit()
    conn.close()

    reopened = AuditLog(path)  # COUNT(*) is 3, highest id is 4
    try:
        assert reopened.append(actor="a", action="X").entry_id == "aud-000005"
    finally:
        reopened.close()


def test_chain_survives_reopen(tmp_path):
    db = tmp_path / "chain.db"
    eng = build_engine(audit_path=str(db))
    eng.audit.append(actor="test", action="SIM_START", reason="warm")
    first = eng.audit.entries(limit=1)[0]
    eng.audit.close()

    reopened = AuditLog(db)
    assert reopened.chain_report() == {"ok": True, "entry_count": 1, "broken_at": None}
    nxt = reopened.append(actor="test", action="SIM_PAUSE", reason="pause")
    closed = nxt.entry_id.split("-")[1]
    assert int(closed) > int(first.entry_id.split("-")[1])  # numbering continues
    assert reopened.validate_chain() is True
    reopened.close()
