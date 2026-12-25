"""SQLite file for the decision history (standard library only).

A convenience copy for people who read history. It is not the tamper-evident record: that is the
audit chain. `decisions` rows are written once and never changed (a trigger refuses UPDATE and
DELETE). What can still change, such as "is this the newest record of its case" and "did the case
end", is worked out when a row is read, from the other tables.
"""
from __future__ import annotations

import json
import os
import re
import sqlite3
import threading
from dataclasses import dataclass, field
from pathlib import Path

from jevcity.schemas import HistoryRow

SCHEMA_VERSION = 2
# Short, because `flush` runs inside the 0.25 s tick loop: a locked file must not slow the clock.
BUSY_TIMEOUT_S = 0.1

_SCHEMA = """
CREATE TABLE IF NOT EXISTS decisions (
    uid TEXT PRIMARY KEY,
    run TEXT NOT NULL,
    decision_id TEXT NOT NULL,
    incident_id TEXT NOT NULL,
    recorded_at TEXT NOT NULL,
    decided_at TEXT NOT NULL,
    origin TEXT NOT NULL,
    laya_mode TEXT NOT NULL,
    feed_mode TEXT NOT NULL,
    incident_type TEXT,
    zone TEXT,
    state TEXT NOT NULL,
    priority TEXT NOT NULL,
    policy_result TEXT NOT NULL,
    policy_decision_id TEXT,
    laya_status TEXT,
    laya_priority TEXT,
    laya_needs_human INTEGER,
    override_type TEXT,
    override_by TEXT,
    override_reason TEXT,
    unit_ids TEXT NOT NULL,
    supersedes TEXT,
    search TEXT NOT NULL,
    record TEXT NOT NULL,
    validations_seen INTEGER
);
CREATE INDEX IF NOT EXISTS decisions_case ON decisions (run, incident_id);
CREATE INDEX IF NOT EXISTS decisions_recorded ON decisions (recorded_at);
CREATE TRIGGER IF NOT EXISTS decisions_no_update BEFORE UPDATE ON decisions
BEGIN SELECT RAISE(ABORT, 'decisions are never changed'); END;
CREATE TRIGGER IF NOT EXISTS decisions_no_delete BEFORE DELETE ON decisions
BEGIN SELECT RAISE(ABORT, 'decisions are never deleted'); END;
CREATE TABLE IF NOT EXISTS cases (
    run TEXT NOT NULL,
    incident_id TEXT NOT NULL,
    origin TEXT NOT NULL,
    incident_type TEXT,
    zone TEXT,
    first_seen TEXT,
    incident TEXT,
    reports TEXT NOT NULL,
    validations TEXT NOT NULL,
    closed INTEGER NOT NULL,
    closed_at TEXT,
    closed_how TEXT,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (run, incident_id)
);
CREATE TABLE IF NOT EXISTS trips (
    run TEXT NOT NULL,
    sequence INTEGER NOT NULL,
    incident_id TEXT NOT NULL,
    time TEXT NOT NULL,
    resource_id TEXT NOT NULL,
    decision_id TEXT NOT NULL,
    phase TEXT NOT NULL,
    previous TEXT,
    PRIMARY KEY (run, sequence)
);
CREATE INDEX IF NOT EXISTS trips_case ON trips (run, incident_id);
CREATE TABLE IF NOT EXISTS runs (
    run TEXT PRIMARY KEY,
    feed_mode TEXT NOT NULL,
    audit_hash TEXT,
    first_recorded_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
"""

_DECISION_COLUMNS = (
    "uid", "run", "decision_id", "incident_id", "recorded_at", "decided_at", "origin", "laya_mode",
    "feed_mode", "incident_type", "zone", "state", "priority", "policy_result", "policy_decision_id",
    "laya_status", "laya_priority", "laya_needs_human", "override_type", "override_by",
    "override_reason", "unit_ids", "supersedes", "search", "record", "validations_seen",
)
_CASE_COLUMNS = (
    "run", "incident_id", "origin", "incident_type", "zone", "first_seen", "incident", "reports",
    "validations", "closed", "closed_at", "closed_how", "updated_at",
)
_TRIP_COLUMNS = (
    "run", "sequence", "incident_id", "time", "resource_id", "decision_id", "phase", "previous",
)

_INSERT_DECISION = (
    f"INSERT OR IGNORE INTO decisions ({', '.join(_DECISION_COLUMNS)}) "
    f"VALUES ({', '.join(':' + c for c in _DECISION_COLUMNS)})"
)
_UPSERT_CASE = (
    f"INSERT INTO cases ({', '.join(_CASE_COLUMNS)}) "
    f"VALUES ({', '.join(':' + c for c in _CASE_COLUMNS)}) "
    "ON CONFLICT (run, incident_id) DO UPDATE SET "
    + ", ".join(f"{c} = excluded.{c}" for c in _CASE_COLUMNS[2:])
)
_INSERT_TRIP = (
    f"INSERT OR IGNORE INTO trips ({', '.join(_TRIP_COLUMNS)}) "
    f"VALUES ({', '.join(':' + c for c in _TRIP_COLUMNS)})"
)
_UPSERT_RUN = (
    "INSERT INTO runs (run, feed_mode, audit_hash, first_recorded_at, updated_at) "
    "VALUES (:run, :feed_mode, :audit_hash, :first_recorded_at, :updated_at) "
    "ON CONFLICT (run) DO UPDATE SET "
    "audit_hash = COALESCE(excluded.audit_hash, runs.audit_hash), updated_at = excluded.updated_at"
)

# A case is closed when the case row says so; else open while it belongs to the current run;
# else the run ended before the case did.
_CASE_STATE = (
    "CASE WHEN COALESCE(c.closed, 0) = 1 THEN 'closed' WHEN d.run = ? THEN 'open' "
    "ELSE 'unfinished' END"
)
_FROM = "FROM decisions d LEFT JOIN cases c ON c.run = d.run AND c.incident_id = d.incident_id"
_ROW_COLUMNS = (
    "d.uid, d.run, d.decision_id, d.incident_id, d.recorded_at, d.decided_at, d.origin, "
    "d.laya_mode, d.incident_type, d.zone, d.state, d.priority, d.policy_result, d.laya_status, "
    "d.laya_priority, d.laya_needs_human, d.override_type, d.override_by, d.override_reason, "
    "d.unit_ids, d.supersedes, "
    "d.rowid = (SELECT MAX(x.rowid) FROM decisions x "
    "WHERE x.run = d.run AND x.incident_id = d.incident_id) AS latest, "
    f"{_CASE_STATE} AS case_state, "
    "CASE WHEN c.closed = 1 THEN c.closed_how END AS closed_how"
)


class HistorySchemaError(RuntimeError):
    """The history file was written by a newer version of this app."""


def safe_error(exc: BaseException) -> str:
    """A short reason without file paths or secrets, for health and logs."""
    if isinstance(exc, HistorySchemaError):
        text = str(exc)
    elif isinstance(exc, sqlite3.Error):
        text = str(exc) or type(exc).__name__
    elif isinstance(exc, OSError):
        text = exc.strerror or type(exc).__name__
    else:
        text = type(exc).__name__
    return re.sub(r"\S*[/\\]\S*", "<path>", text)[:200]


def default_path(audit_path: str) -> str:
    """`JEVCITY_HISTORY_PATH`, else next to the audit file (`audit.db` -> `audit-history.db`),
    else memory when the audit store is memory."""
    given = os.environ.get("JEVCITY_HISTORY_PATH", "").strip()
    if given:
        return given
    if audit_path in (":memory:", ""):  # an empty path is a private temporary database
        return ":memory:"
    path = Path(audit_path)
    return str(path.with_name(f"{path.stem}-history{path.suffix}"))


@dataclass
class Batch:
    """Rows that wait for a write. Cases and runs are the newest state, keyed; decisions and
    trips only ever append."""

    decisions: list[dict] = field(default_factory=list)
    cases: dict[tuple[str, str], dict] = field(default_factory=dict)
    trips: list[dict] = field(default_factory=list)
    runs: dict[str, dict] = field(default_factory=dict)

    def __len__(self) -> int:
        return len(self.decisions) + len(self.cases) + len(self.trips)


@dataclass(frozen=True)
class Filters:
    """The filters of the list and the analytics, already checked."""

    type: str | None = None
    zone: str | None = None
    policy: str | None = None
    human: str | None = None
    status: str | None = None
    origin: str | None = None
    current_only: bool = False
    since: str | None = None
    until: str | None = None
    q: str | None = None


def _where(f: Filters, current_run: str) -> tuple[str, list]:
    sql: list[str] = []
    args: list = []
    for column, value in (
        ("d.incident_type", f.type),
        ("d.zone", f.zone),
        ("d.policy_result", f.policy),
        ("d.origin", f.origin),
    ):
        if value is not None:
            sql.append(f"{column} = ?")
            args.append(value)
    if f.human == "yes":
        sql.append("d.override_type IS NOT NULL")
    elif f.human == "no":
        sql.append("d.override_type IS NULL")
    if f.status is not None:
        sql.append(f"{_CASE_STATE} = ?")
        args += [current_run, f.status]
    if f.current_only:
        sql.append("d.run = ?")
        args.append(current_run)
    if f.since is not None:
        sql.append("substr(d.recorded_at, 1, 10) >= ?")
        args.append(f.since)
    if f.until is not None:
        sql.append("substr(d.recorded_at, 1, 10) <= ?")
        args.append(f.until)
    if f.q:
        # instr, not LIKE: `%` and `_` in the search text mean themselves.
        sql.append("instr(d.search, ?) > 0")
        args.append(f.q.casefold())
    return (" AND ".join(sql) or "1 = 1"), args


def _row(r: sqlite3.Row, current_run: str) -> HistoryRow:
    return HistoryRow(
        uid=r["uid"],
        run=r["run"],
        current_run=r["run"] == current_run,
        decision_id=r["decision_id"],
        incident_id=r["incident_id"],
        recorded_at=r["recorded_at"],
        decided_at=r["decided_at"],
        origin=r["origin"],
        laya_mode=r["laya_mode"],
        incident_type=r["incident_type"],
        zone=r["zone"],
        state=r["state"],
        priority=r["priority"],
        policy_result=r["policy_result"],
        laya_status=r["laya_status"],
        laya_priority=r["laya_priority"],
        laya_needs_human=None if r["laya_needs_human"] is None else bool(r["laya_needs_human"]),
        override_type=r["override_type"],
        override_by=r["override_by"],
        override_reason=r["override_reason"],
        unit_ids=json.loads(r["unit_ids"]),
        supersedes=r["supersedes"],
        latest=bool(r["latest"]),
        case_state=r["case_state"],
        closed_how=r["closed_how"],
    )


class HistoryStore:
    """One connection, one lock. Opens the file on first use, so building the app touches no file."""

    def __init__(self, path: str) -> None:
        self.path = path
        self.lock = threading.RLock()
        self._conn: sqlite3.Connection | None = None

    @property
    def in_memory(self) -> bool:
        return self.path == ":memory:"

    def _connection(self) -> sqlite3.Connection:
        with self.lock:
            if self._conn is None:
                self._conn = self._open()
            return self._conn

    def _open(self) -> sqlite3.Connection:
        if not self.in_memory:
            Path(self.path).parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(
            self.path, timeout=BUSY_TIMEOUT_S, check_same_thread=False, isolation_level=None
        )
        conn.row_factory = sqlite3.Row
        try:
            version = conn.execute("PRAGMA user_version").fetchone()[0]
            if version > SCHEMA_VERSION:
                raise HistorySchemaError(
                    "The history file was written by a newer version of this app, so it is not used."
                )
            if not self.in_memory:
                try:
                    conn.execute("PRAGMA journal_mode = WAL")
                except sqlite3.Error:
                    pass  # a read-only file or a file system without WAL keeps the default
            conn.executescript(_SCHEMA)
            columns = {row["name"] for row in conn.execute("PRAGMA table_info(decisions)")}
            if "validations_seen" not in columns:  # version 1 had none; also after a stopped upgrade
                conn.execute("ALTER TABLE decisions ADD COLUMN validations_seen INTEGER")
            if version < SCHEMA_VERSION:
                conn.execute(f"PRAGMA user_version = {SCHEMA_VERSION}")
        except BaseException:
            conn.close()
            raise
        return conn

    def close(self) -> None:
        """Close the file. A memory store keeps its connection: closing it would drop the rows."""
        with self.lock:
            if self._conn is not None and not self.in_memory:
                self._conn.close()
                self._conn = None

    # --- write ----------------------------------------------------------

    def write(self, batch: Batch) -> None:
        """Write one batch in one transaction. Raises on any failure, and then writes nothing."""
        with self.lock:
            try:
                conn = self._connection()
                conn.execute("BEGIN IMMEDIATE")
            except sqlite3.Error:
                self.close()  # a file that came back later must be opened again, not kept as it was
                raise
            try:
                conn.executemany(_INSERT_DECISION, batch.decisions)
                conn.executemany(_UPSERT_CASE, list(batch.cases.values()))
                conn.executemany(_INSERT_TRIP, batch.trips)
                conn.executemany(_UPSERT_RUN, list(batch.runs.values()))
                conn.execute("COMMIT")
            except BaseException:
                try:
                    conn.execute("ROLLBACK")
                except sqlite3.Error:
                    pass
                self.close()
                raise

    # --- read -----------------------------------------------------------

    def list_rows(
        self, f: Filters, current_run: str, limit: int, offset: int
    ) -> tuple[list[HistoryRow], int]:
        where, args = _where(f, current_run)
        with self.lock:
            conn = self._connection()
            total = conn.execute(f"SELECT COUNT(*) {_FROM} WHERE {where}", args).fetchone()[0]
            rows = conn.execute(
                f"SELECT {_ROW_COLUMNS} {_FROM} WHERE {where} "
                "ORDER BY d.recorded_at DESC, d.rowid DESC LIMIT ? OFFSET ?",
                [current_run, *args, limit, offset],
            ).fetchall()
        return [_row(r, current_run) for r in rows], total

    def get_row(self, uid: str, current_run: str) -> HistoryRow | None:
        with self.lock:
            r = self._connection().execute(
                f"SELECT {_ROW_COLUMNS} {_FROM} WHERE d.uid = ?", [current_run, uid]
            ).fetchone()
        return _row(r, current_run) if r else None

    def case_rows(self, run: str, incident_id: str, current_run: str) -> list[HistoryRow]:
        with self.lock:
            rows = self._connection().execute(
                f"SELECT {_ROW_COLUMNS} {_FROM} WHERE d.run = ? AND d.incident_id = ? "
                "ORDER BY d.rowid",
                [current_run, run, incident_id],
            ).fetchall()
        return [_row(r, current_run) for r in rows]

    def record_json(self, uid: str) -> tuple[str, str | None, int | None] | None:
        """The stored DecisionRecord (JSON), the id of the policy decision it follows, and how many
        input checks of the case existed when it was made (None for a row from version 1)."""
        with self.lock:
            r = self._connection().execute(
                "SELECT record, policy_decision_id, validations_seen FROM decisions WHERE uid = ?", [uid]
            ).fetchone()
        return (r["record"], r["policy_decision_id"], r["validations_seen"]) if r else None

    def run_hashes(self) -> dict[str, str]:
        """The newest audit hash that each run saw. A run that saw none is not in it."""
        with self.lock:
            rows = self._connection().execute(
                "SELECT run, audit_hash FROM runs WHERE audit_hash IS NOT NULL"
            ).fetchall()
        return {r["run"]: r["audit_hash"] for r in rows}

    def ensure_open(self) -> None:
        """Open the file now, so that a file that cannot be used shows up before anything is written."""
        self._connection()

    def case(self, run: str, incident_id: str) -> sqlite3.Row | None:
        with self.lock:
            return self._connection().execute(
                "SELECT * FROM cases WHERE run = ? AND incident_id = ?", [run, incident_id]
            ).fetchone()

    def trip(self, run: str, incident_id: str) -> list[sqlite3.Row]:
        with self.lock:
            return self._connection().execute(
                "SELECT sequence, time, resource_id, decision_id, phase, previous FROM trips "
                "WHERE run = ? AND incident_id = ? ORDER BY sequence",
                [run, incident_id],
            ).fetchall()

    def audit_hash(self, run: str) -> str | None:
        with self.lock:
            r = self._connection().execute(
                "SELECT audit_hash FROM runs WHERE run = ?", [run]
            ).fetchone()
        return r["audit_hash"] if r else None

    def analytics_data(self, f: Filters, current_run: str) -> dict[str, list[sqlite3.Row]]:
        """The rows that match, and everything about their cases: the decisions, the case rows,
        the trip events and the newest decision that policy made (not an override). Cases are the
        ones that have at least one matching row."""
        where, args = _where(f, current_run)
        keys = f"WITH k AS (SELECT DISTINCT d.run AS run, d.incident_id AS incident_id {_FROM} WHERE {where}) "
        with self.lock:
            conn = self._connection()
            rows = conn.execute(
                "SELECT d.run, d.incident_id, d.recorded_at, d.origin, d.incident_type, d.zone, "
                f"d.priority, d.state, d.policy_result, d.override_type, d.rowid AS rid {_FROM} WHERE {where}",
                args,
            ).fetchall()
            cases = conn.execute(
                keys + "SELECT c.* FROM cases c JOIN k ON k.run = c.run AND k.incident_id = c.incident_id",
                args,
            ).fetchall()
            decisions = conn.execute(
                keys + "SELECT d.run, d.incident_id, d.decision_id, d.decided_at, d.override_type, "
                "d.policy_result, d.state, d.priority FROM decisions d "
                "JOIN k ON k.run = d.run AND k.incident_id = d.incident_id ORDER BY d.rowid",
                args,
            ).fetchall()
            trips = conn.execute(
                keys + "SELECT t.* FROM trips t JOIN k ON k.run = t.run AND k.incident_id = t.incident_id",
                args,
            ).fetchall()
            policy_records = conn.execute(
                keys + "SELECT d.record FROM decisions d "
                "JOIN k ON k.run = d.run AND k.incident_id = d.incident_id "
                "WHERE d.override_type IS NULL AND d.rowid = (SELECT MAX(x.rowid) FROM decisions x "
                "WHERE x.run = d.run AND x.incident_id = d.incident_id AND x.override_type IS NULL)",
                args,
            ).fetchall()
        return {
            "rows": rows,
            "cases": cases,
            "decisions": decisions,
            "trips": trips,
            "policy_records": policy_records,
        }
