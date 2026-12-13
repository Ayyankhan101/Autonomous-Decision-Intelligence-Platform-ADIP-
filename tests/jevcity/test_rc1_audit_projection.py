"""SQL projection and export integrity regression tests (temporary databases only)."""
from datetime import datetime, timezone, timedelta

import pytest

from jevcity.audit.log import AuditLog
from jevcity.audit.export import AuditExportError, export_entries


@pytest.mark.parametrize("column,value", [
    ("entry_id", "aud-999999"), ("timestamp", "2020-01-01T00:00:00+00:00"),
    ("actor", "other"), ("action", "OTHER"), ("reason", "changed"),
    ("decision_id", "dec-other"), ("incident_id", "inc-other"),
    ("policy_version", "other"), ("dry_run", 1),
    ("previous_hash", "sha256:other"), ("entry_hash", "sha256:other"),
    ("payload", "{broken"), ("payload", "[]"), ("payload", "null"),
])
def test_corrupted_projection_rejected(tmp_path, column, value):
    path = tmp_path / "audit.db"
    log = AuditLog(path)
    try:
        log.append(actor="system", action="START")
        log.append(actor="op", action="OVERRIDE", reason="reviewed",
                   decision_id="dec-1", incident_id="inc-1", policy_version="v1")
        log._conn.execute("DROP TRIGGER audit_no_update")
        # Column names come only from the fixed parameter table above.
        log._conn.execute(f"UPDATE audit_log SET {column}=? WHERE rowid=2", (value,))
        log._conn.commit()
        assert log.chain_report() == {"ok": False, "entry_count": 2, "broken_at": 2}
        with pytest.raises(AuditExportError, match="hash chain broken"):
            export_entries(path)
    finally:
        log.close()


def test_valid_chain_and_readonly_export(tmp_path):
    path = tmp_path / "audit #1?.db"
    log = AuditLog(path)
    try:
        first = log.append(actor="system", action="START", timestamp=datetime.now(timezone.utc))
        second = log.append(actor="op", action="REVIEW",
                            timestamp=datetime.now(timezone(timedelta(hours=5))))
        assert log.chain_report() == {"ok": True, "entry_count": 2, "broken_at": None}
        before = path.read_bytes()
        assert [e.entry_hash for e in export_entries(path)] == [first.entry_hash, second.entry_hash]
        assert path.read_bytes() == before
    finally:
        log.close()
    reopened = AuditLog(path)
    try:
        assert reopened.validate_chain()
        assert reopened.append(actor="op", action="END").previous_hash == second.entry_hash
        assert reopened.validate_chain()
    finally:
        reopened.close()


def test_empty_chain(tmp_path):
    path = tmp_path / "empty.db"
    log = AuditLog(path)
    try:
        assert log.chain_report() == {"ok": True, "entry_count": 0, "broken_at": None}
        assert export_entries(path) == []
    finally:
        log.close()
