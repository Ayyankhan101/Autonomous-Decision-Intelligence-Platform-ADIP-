"""Audit export (plan Phase 4: simple viewer/export): JSONL dump of the append-only store.

Read-only — opens the sqlite file with mode=ro, never mutates it. Chain integrity is
checked with the same canonical hash the writer uses, so a tampered row is reported
before export.
"""
from __future__ import annotations

import json
import sqlite3
from pathlib import Path

from jevcity.schemas import AuditEntry

from .log import AUDIT_ROWS_SQL, GENESIS, payload_hash, tolerant_text, verify_rows


class AuditExportError(RuntimeError):
    pass


def export_entries(db_path: str | Path) -> list[AuditEntry]:
    path = str(db_path)
    if path == ":memory:":
        raise AuditExportError(
            "in-memory audit log has no file to export — pass a sqlite path"
        )
    if not Path(path).exists():
        raise AuditExportError(f"audit database not found: {path}")
    # as_uri quotes filenames containing literal '?' or '#'.
    conn = sqlite3.connect(Path(path).resolve().as_uri() + "?mode=ro", uri=True)
    conn.text_factory = tolerant_text
    try:
        rows = conn.execute(AUDIT_ROWS_SQL).fetchall()
    except sqlite3.Error as exc:
        raise AuditExportError(f"audit database cannot be read: {exc}") from exc
    finally:
        conn.close()
    report = verify_rows(rows)
    if not report["ok"]:
        position = report["broken_at"]
        row = rows[position - 1]
        previous = GENESIS if position == 1 else rows[position - 2][11]
        detail = "invalid payload or database projection"
        try:
            data = json.loads(row[9])
            if row[10] != previous or data.get("previous_hash") != previous:
                detail = "previous_hash mismatch"
            elif payload_hash(row[9]) != data.get("entry_hash"):
                detail = "entry_hash mismatch"
        except (ValueError, TypeError, AttributeError, RecursionError):
            pass
        raise AuditExportError(f"hash chain broken at row {position}: {detail}")
    try:
        return [AuditEntry.model_validate_json(row[9]) for row in rows]
    except ValueError as exc:
        raise AuditExportError("Audit payload does not match the supported schema") from exc


def export_jsonl(db_path: str | Path) -> str:
    entries = export_entries(db_path)
    return "".join(e.model_dump_json() + "\n" for e in entries)
