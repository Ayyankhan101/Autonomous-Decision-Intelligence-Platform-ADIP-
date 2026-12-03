"""Audit persistence: build_engine durable-by-default, env override, chain survives restart.

Builds on tests/test_audit.py (raw AuditLog basics) — this file covers the
build_engine resolution seam + restart-survival invariant."""
from __future__ import annotations

from pathlib import Path

from jevcity.api.app import build_engine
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
