"""Append-only audit log (plan §3.1.4, Phase 4).

Invariant 8 is enforced technically: SQLite triggers ABORT any UPDATE/DELETE, so the store
cannot be mutated even with direct SQL through this connection. Hash-linked entries
(previous_hash, entry_hash) make tampering detectable via validate_chain().
Invariant 15: dry_run entries are rejected — What-If never reaches the live audit.
"""
from __future__ import annotations

import hashlib
import json
import sqlite3
import threading
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from jevcity.paths import AUDIT_DB
from jevcity.schemas import AuditEntry, AuditLayaMetadata

GENESIS = "sha256:genesis"


class AuditCheckpointError(RuntimeError):
    pass

_SCHEMA = """
CREATE TABLE IF NOT EXISTS audit_log (
    entry_id     TEXT PRIMARY KEY,
    timestamp    TEXT NOT NULL,
    actor        TEXT NOT NULL,
    action       TEXT NOT NULL,
    reason       TEXT NOT NULL DEFAULT '',
    decision_id  TEXT,
    incident_id  TEXT,
    policy_version TEXT,
    dry_run      INTEGER NOT NULL DEFAULT 0,
    payload      TEXT NOT NULL,
    previous_hash TEXT NOT NULL,
    entry_hash   TEXT NOT NULL
);
CREATE TRIGGER IF NOT EXISTS audit_no_update
BEFORE UPDATE ON audit_log
BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;
CREATE TRIGGER IF NOT EXISTS audit_no_delete
BEFORE DELETE ON audit_log
BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;
"""


def _canonical(fields: dict[str, Any]) -> str:
    return json.dumps(fields, sort_keys=True, separators=(",", ":"), default=str)


def payload_hash(payload: str) -> str:
    """Hash the stored payload bytes (minus entry_hash) — schema-stable across releases."""
    data = json.loads(payload)
    data.pop("entry_hash", None)
    return "sha256:" + hashlib.sha256(_canonical(data).encode()).hexdigest()


# Explicit order shared by the live verifier and the read-only export.
AUDIT_ROWS_SQL = (
    "SELECT entry_id, timestamp, actor, action, reason, decision_id, incident_id, "
    "policy_version, dry_run, payload, previous_hash, entry_hash "
    "FROM audit_log ORDER BY rowid"
)


def verify_rows(rows):
    """Verify hash linkage and the SQL projection without rehashing a newer schema."""
    prev = GENESIS
    for idx, row in enumerate(rows, start=1):
        try:
            (entry_id, timestamp, actor, action, reason, decision_id, incident_id,
             policy_version, dry_run, payload, previous_hash, entry_hash) = row
            data = json.loads(payload)
            expected = {
                "entry_id": entry_id, "actor": actor, "action": action,
                "reason": reason, "decision_id": decision_id, "incident_id": incident_id,
                "policy_version": policy_version, "previous_hash": previous_hash,
                "entry_hash": entry_hash,
            }
            intact = (
                isinstance(data, dict)
                and all(data.get(key) == value for key, value in expected.items())
                and datetime.fromisoformat(data["timestamp"]) == datetime.fromisoformat(timestamp)
                and dry_run == 0 and data.get("dry_run", False) is False
                and previous_hash == prev and payload_hash(payload) == entry_hash
            )
        except (ValueError, TypeError, KeyError, AttributeError, OverflowError, RecursionError):
            intact = False
        if not intact:
            return {"ok": False, "entry_count": len(rows), "broken_at": idx}
        prev = entry_hash
    return {"ok": True, "entry_count": len(rows), "broken_at": None}


class AuditLog:
    def __init__(self, path: str | Path = AUDIT_DB) -> None:
        self.path = str(path)
        if self.path != ":memory:":
            Path(self.path).parent.mkdir(parents=True, exist_ok=True)
        self._conn = sqlite3.connect(self.path, check_same_thread=False)
        self._conn.executescript(_SCHEMA)
        self._conn.commit()
        self._counter = self._load_counter()
        self._lock = threading.RLock()
        self._checkpoint_active = False
        self._checkpoint_failed = False

    def open_checkpoint(self) -> tuple[int, str | None]:
        if self.path == ":memory:":
            raise AuditCheckpointError("Session recovery requires a durable audit file")
        with self._lock, self._conn:
            self._conn.execute(
                "CREATE TABLE IF NOT EXISTS session_checkpoint ("
                "id INTEGER PRIMARY KEY CHECK (id = 1), revision INTEGER NOT NULL, "
                "audit_hash TEXT NOT NULL, payload TEXT NOT NULL)"
            )
            row = self._conn.execute(
                "SELECT revision, audit_hash, payload FROM session_checkpoint WHERE id = 1"
            ).fetchone()
            if row is None:
                return 0, None
            revision, audit_hash, payload = row
            if audit_hash != self.last_hash:
                raise AuditCheckpointError("Session checkpoint and audit history do not match")
            return revision, payload

    @contextmanager
    def checkpoint_transaction(self, revision: int) -> Iterator[None]:
        with self._lock:
            old_counter = self._counter
            self._conn.execute("BEGIN IMMEDIATE")
            self._checkpoint_active = True
            self._checkpoint_failed = False
            try:
                row = self._conn.execute(
                    "SELECT revision, audit_hash FROM session_checkpoint WHERE id = 1"
                ).fetchone()
                if (row is None and revision != 0) or (
                    row is not None and row != (revision, self.last_hash)
                ):
                    raise AuditCheckpointError("Session checkpoint changed in another process")
                yield
                if self._checkpoint_failed:
                    raise AuditCheckpointError("Audit append failed during session checkpoint")
                self._conn.commit()
            except BaseException:
                self._conn.rollback()
                self._counter = old_counter
                raise
            finally:
                self._checkpoint_active = False

    def save_checkpoint(self, revision: int, payload: str) -> None:
        if not self._checkpoint_active:
            raise AuditCheckpointError("Session checkpoint requires an open transaction")
        self._conn.execute(
            "INSERT INTO session_checkpoint (id, revision, audit_hash, payload) VALUES (1, ?, ?, ?) "
            "ON CONFLICT(id) DO UPDATE SET revision = excluded.revision, "
            "audit_hash = excluded.audit_hash, payload = excluded.payload",
            (revision, self.last_hash, payload),
        )

    def _load_counter(self) -> int:
        # Highest issued sequence, not the row count: a log written before failed appends
        # stopped burning ids can have gaps, and count+1 would then collide with a real id.
        row = self._conn.execute(
            "SELECT MAX(CAST(SUBSTR(entry_id, 5) AS INTEGER)) FROM audit_log"
        ).fetchone()
        return int(row[0] or 0)

    def max_decision_seq(self, prefix: str = "dec-") -> int:
        """Highest numeric suffix among audited decision ids with this prefix
        (0 when none). Lets a restarted engine continue numbering instead of
        reissuing ids that already appear in the durable chain."""
        row = self._conn.execute(
            "SELECT MAX(CAST(SUBSTR(decision_id, ?) AS INTEGER)) "
            "FROM audit_log WHERE decision_id LIKE ?",
            (len(prefix) + 1, prefix + "%"),
        ).fetchone()
        return int(row[0] or 0)

    @property
    def last_hash(self) -> str:
        row = self._conn.execute(
            "SELECT entry_hash FROM audit_log ORDER BY rowid DESC LIMIT 1"
        ).fetchone()
        return row[0] if row else GENESIS

    def append(
        self,
        *,
        actor: str,
        action: str,
        reason: str = "",
        before_state: str | None = None,
        after_state: str | None = None,
        decision_id: str | None = None,
        incident_id: str | None = None,
        policy_version: str | None = None,
        model_versions: dict[str, str] | None = None,
        laya: AuditLayaMetadata | None = None,
        timestamp: datetime | None = None,
        dry_run: bool = False,
        cited_clause: str | None = None,
        reason_code: str | None = None,
        impact_tier: str | None = None,
        context_code: str | None = None,
        break_glass: bool = False,
    ) -> AuditEntry:
        if dry_run:
            raise ValueError("dry_run entries must never reach the live audit (Invariant 15)")
        with self._lock:
            return self._append_locked(
                actor=actor,
                action=action,
                reason=reason,
                before_state=before_state,
                after_state=after_state,
                decision_id=decision_id,
                incident_id=incident_id,
                policy_version=policy_version,
                model_versions=model_versions,
                laya=laya,
                timestamp=timestamp,
                cited_clause=cited_clause,
                reason_code=reason_code,
                impact_tier=impact_tier,
                context_code=context_code,
                break_glass=break_glass,
            )

    def _append_locked(
        self,
        *,
        actor: str,
        action: str,
        reason: str,
        before_state: str | None,
        after_state: str | None,
        decision_id: str | None,
        incident_id: str | None,
        policy_version: str | None,
        model_versions: dict[str, str] | None,
        laya: AuditLayaMetadata | None,
        timestamp: datetime | None,
        cited_clause: str | None,
        reason_code: str | None,
        impact_tier: str | None,
        context_code: str | None,
        break_glass: bool,
    ) -> AuditEntry:
        # Only advance the counter once the row is committed: a failed append must not burn
        # an id (a gap would collide with the next id after a restart reloads the count).
        seq = self._counter + 1
        entry = AuditEntry(
            entry_id=f"aud-{seq:06d}",
            timestamp=timestamp or datetime.now(UTC),
            actor=actor,
            action=action,
            reason=reason,
            before_state=before_state,
            after_state=after_state,
            decision_id=decision_id,
            incident_id=incident_id,
            policy_version=policy_version,
            model_versions=model_versions or {},
            laya=laya or AuditLayaMetadata(),
            cited_clause=cited_clause,
            reason_code=reason_code,
            impact_tier=impact_tier,
            context_code=context_code,
            break_glass=break_glass,
            previous_hash=self.last_hash,
            entry_hash="sha256:pending",
        )
        if entry.dry_run:
            raise ValueError("dry_run entries must never reach the live audit (Invariant 15)")
        entry = entry.model_copy(
            update={"entry_hash": self._compute_hash(entry)}
        )
        try:
            self._conn.execute(
                """INSERT INTO audit_log
                   (entry_id, timestamp, actor, action, reason, decision_id, incident_id,
                    policy_version, dry_run, payload, previous_hash, entry_hash)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    entry.entry_id, entry.timestamp.isoformat(), entry.actor, entry.action,
                    entry.reason, entry.decision_id, entry.incident_id, entry.policy_version,
                    int(entry.dry_run), entry.model_dump_json(), entry.previous_hash,
                    entry.entry_hash,
                ),
            )
            if not self._checkpoint_active:
                self._conn.commit()
        except Exception:
            if self._checkpoint_active:
                self._checkpoint_failed = True
            else:
                self._conn.rollback()
            raise
        self._counter = seq
        return entry

    @staticmethod
    def _compute_hash(entry: AuditEntry) -> str:
        fields = entry.model_dump(mode="json", exclude={"entry_hash"})
        return "sha256:" + hashlib.sha256(_canonical(fields).encode()).hexdigest()

    def entries(
        self, *, limit: int = 100, decision_id: str | None = None
    ) -> list[AuditEntry]:
        if decision_id:
            rows = self._conn.execute(
                "SELECT payload FROM audit_log WHERE decision_id = ? ORDER BY rowid DESC LIMIT ?",
                (decision_id, limit),
            ).fetchall()
        else:
            rows = self._conn.execute(
                "SELECT payload FROM audit_log ORDER BY rowid DESC LIMIT ?", (limit,)
            ).fetchall()
        return [AuditEntry.model_validate_json(r[0]) for r in rows]

    def validate_chain(self) -> bool:
        return bool(self.chain_report()["ok"])

    def chain_report(self) -> dict[str, int | bool | None]:
        """Full-chain recompute for the live dashboard verify button (demo-liveness).

        Returns {ok, entry_count, broken_at} — broken_at is the 1-based position of
        the first bad entry, None when intact.
        """
        # Do not inspect an uncommitted row on the shared connection.
        with self._lock:
            rows = self._conn.execute(AUDIT_ROWS_SQL).fetchall()
        return verify_rows(rows)

    def close(self) -> None:
        self._conn.close()
