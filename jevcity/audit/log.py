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
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from jevcity.paths import AUDIT_DB
from jevcity.schemas import AuditEntry, AuditLayaMetadata

GENESIS = "sha256:genesis"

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


def tolerant_text(raw: bytes) -> str:
    return raw.decode("utf-8", "backslashreplace")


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
        # One second: a file that another program locks must not hold the engine for long.
        self._conn = sqlite3.connect(self.path, check_same_thread=False, timeout=1.0)
        # Bytes that are not text in a damaged row must show as a broken record, not stop the read.
        self._conn.text_factory = tolerant_text
        self._conn.executescript(_SCHEMA)
        self._conn.commit()
        self._counter = self._load_counter()
        self._lock = threading.Lock()
        self._last_append_ok: bool | None = None
        self._tip = self._newest()
        self._lost_at: int | None = None
        self._unwritten: list[str] = []
        self._unwritten_decision: str | None = None

    def _newest(self) -> tuple[str, str] | None:
        return self._conn.execute(
            "SELECT entry_id, entry_hash FROM audit_log ORDER BY rowid DESC LIMIT 1"
        ).fetchone()

    def _check_tail(self) -> None:
        """The newest record this process wrote or found must still be there, unchanged. The hash
        chain alone cannot tell that its last records were deleted."""
        if self._tip is None or self._lost_at is not None:
            return
        row = self._conn.execute(
            "SELECT entry_hash FROM audit_log WHERE entry_id = ?", (self._tip[0],)
        ).fetchone()
        if row is None or row[0] != self._tip[1]:
            count = self._conn.execute("SELECT COUNT(*) FROM audit_log").fetchone()[0]
            self._lost_at = count + (row is None)

    def tail_missing(self) -> bool:
        """Whether records at the end were removed or changed while this process ran. It stays
        True after the next record: only a restart by a person clears it, and then the hash in
        the history file still tells."""
        with self._lock:
            self._check_tail()
            return self._lost_at is not None

    @property
    def tip(self) -> tuple[str, str] | None:
        """Id and hash of the newest record this process wrote or found. Once that record is
        gone from the file, this stays at it: the history file keeps the hash as proof."""
        return self._tip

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
        reissuing ids that already appear in the durable chain. The id of an override
        record is only in the payload."""
        rows = self._conn.execute(
            "SELECT decision_id FROM audit_log WHERE decision_id LIKE ?1 UNION ALL "
            "SELECT CASE WHEN json_valid(payload) THEN json_extract(payload, '$.new_decision_id') "
            "END FROM audit_log WHERE action = 'OVERRIDE_APPLIED'",
            (prefix + "%",),
        ).fetchall()
        found = (str(value).removeprefix(prefix) for (value,) in rows if value is not None)
        return max((int(tail) for tail in found if tail.isdecimal()), default=0)

    def max_incident_seq(self, prefix: str = "inc-") -> int:
        """Highest numeric suffix among audited incident ids with this prefix (0 when
        none). Lets a restarted engine continue incident numbering instead of issuing
        an id that already names an incident in the durable chain."""
        row = self._conn.execute(
            "SELECT MAX(CAST(SUBSTR(incident_id, ?) AS INTEGER)) "
            "FROM audit_log WHERE incident_id LIKE ?",
            (len(prefix) + 1, prefix + "%"),
        ).fetchone()
        return int(row[0] or 0)

    @property
    def last_append_ok(self) -> bool | None:
        """Whether the last `append` was stored. None until the first one."""
        return self._last_append_ok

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
        new_decision_id: str | None = None,
    ) -> AuditEntry:
        if dry_run:
            raise ValueError("dry_run entries must never reach the live audit (Invariant 15)")
        with self._lock:
            try:
                if self._unwritten:
                    self._append_gap(timestamp)
                entry = self._append_locked(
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
                    new_decision_id=new_decision_id,
                )
            except Exception:
                self._last_append_ok = False
                raise
            self._last_append_ok = True
            return entry

    def note_unwritten(self, action: str, decision_id: str | None = None) -> None:
        """Remember a record of something that did happen and could not be stored. The next
        good write puts one RECORDS_LOST entry before its own, so the chain shows the gap."""
        with self._lock:
            self._unwritten.append(f"{action} {decision_id}" if decision_id else action)
            self._unwritten_decision = decision_id or self._unwritten_decision

    def _append_gap(self, timestamp: datetime | None) -> None:
        named = "; ".join(self._unwritten[:40])
        more = len(self._unwritten) - 40
        self._append_locked(
            actor="system",
            action="RECORDS_LOST",
            reason=f"{len(self._unwritten)} record(s) could not be written: {named}"
            + (f"; and {more} more" if more > 0 else ""),
            # also keeps a restart from giving this id to another decision
            decision_id=self._unwritten_decision,
            timestamp=timestamp,
        )
        self._unwritten.clear()
        self._unwritten_decision = None

    def _append_locked(
        self,
        *,
        actor: str,
        action: str,
        reason: str,
        timestamp: datetime | None,
        before_state: str | None = None,
        after_state: str | None = None,
        decision_id: str | None = None,
        incident_id: str | None = None,
        policy_version: str | None = None,
        model_versions: dict[str, str] | None = None,
        laya: AuditLayaMetadata | None = None,
        cited_clause: str | None = None,
        reason_code: str | None = None,
        impact_tier: str | None = None,
        context_code: str | None = None,
        break_glass: bool = False,
        new_decision_id: str | None = None,
    ) -> AuditEntry:
        self._check_tail()
        # Only advance the counter once the row is committed: a failed append must not burn
        # an id (a gap would collide with the next id after a restart reloads the count).
        seq = self._counter + 1
        entry = AuditEntry(
            entry_id=f"aud-{seq:06d}",
            timestamp=timestamp or datetime.now(UTC),
            recorded_at=datetime.now(UTC),
            actor=actor,
            action=action,
            reason=reason,
            before_state=before_state,
            after_state=after_state,
            decision_id=decision_id,
            new_decision_id=new_decision_id,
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
            self._conn.commit()
        except Exception:
            self._conn.rollback()
            raise
        self._counter = seq
        if self._lost_at is None:
            self._tip = (entry.entry_id, entry.entry_hash)
        return entry

    @staticmethod
    def _compute_hash(entry: AuditEntry) -> str:
        fields = entry.model_dump(mode="json", exclude={"entry_hash"})
        return "sha256:" + hashlib.sha256(_canonical(fields).encode()).hexdigest()

    def entries(
        self, *, limit: int = 100, decision_id: str | None = None
    ) -> list[AuditEntry]:
        """Newest first. A damaged row, or one from a later version with fields this version does
        not know, is left out here; the chain check and the Audit chain tab still show it."""
        if decision_id:
            rows = self._conn.execute(
                "SELECT payload FROM audit_log WHERE decision_id = ? ORDER BY rowid DESC LIMIT ?",
                (decision_id, limit),
            ).fetchall()
        else:
            rows = self._conn.execute(
                "SELECT payload FROM audit_log ORDER BY rowid DESC LIMIT ?", (limit,)
            ).fetchall()
        entries = []
        for (payload,) in rows:
            try:
                entries.append(AuditEntry.model_validate_json(payload))
            except (ValueError, TypeError):
                continue
        return entries

    def validate_chain(self) -> bool:
        return bool(self.chain_report()["ok"])

    def chain_report(self) -> dict[str, int | bool | None]:
        """Full-chain recompute for the live dashboard verify button (demo-liveness).

        Returns {ok, entry_count, broken_at} — broken_at is the 1-based position of
        the first bad entry, None when intact.
        """
        report = verify_rows(self.rows())
        if report["ok"] and self.tail_missing():
            return {**report, "ok": False, "broken_at": self._lost_at}
        return report

    def rows(self) -> list[tuple]:
        # Do not inspect an uncommitted row on the shared connection.
        with self._lock:
            return self._conn.execute(AUDIT_ROWS_SQL).fetchall()

    def close(self) -> None:
        self._conn.close()
