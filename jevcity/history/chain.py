"""Reads of the audit chain for the history pages.

The audit log has no public way to read its raw rows, so the one place that reaches its connection
is here. Every read takes the log's own lock first: without it a read could see a row that an
append has not yet committed. The hash check is the one in `jevcity.audit.log` (`verify_rows`),
never a second implementation.
"""
from __future__ import annotations

import json
from datetime import UTC, datetime

from jevcity.audit.log import AUDIT_ROWS_SQL, GENESIS, verify_rows
from jevcity.schemas import AuditEntry, ChainResponse, ChainRow, CopyTestResponse

SHOWN = 40  # characters of a changed value that a person is shown


class EmptyChain(Exception):
    """There is no record to change in a copy."""


class UnknownPosition(Exception):
    """The chain has no record at that position."""


def audit_rows(audit) -> list[tuple]:
    with audit._lock:
        conn = audit._conn
        previous = conn.text_factory
        # Bytes that are not valid text in a damaged row must show as a broken record, not stop the read.
        conn.text_factory = lambda raw: raw.decode("utf-8", "backslashreplace")
        try:
            return conn.execute(AUDIT_ROWS_SQL).fetchall()
        finally:
            conn.text_factory = previous


def audit_last_hash(audit) -> str:
    with audit._lock:
        row = audit._conn.execute(
            "SELECT entry_hash FROM audit_log ORDER BY rowid DESC LIMIT 1"
        ).fetchone()
    return row[0] if row else GENESIS


def audit_has_hash(audit, entry_hash: str | None) -> bool:
    if not entry_hash:
        return False
    with audit._lock:
        return (
            audit._conn.execute(
                "SELECT 1 FROM audit_log WHERE entry_hash = ? LIMIT 1", (entry_hash,)
            ).fetchone()
            is not None
        )


def audit_hashes_present(audit, hashes: list[str]) -> set[str]:
    if not hashes:
        return set()
    marks = ", ".join("?" for _ in hashes)
    with audit._lock:
        rows = audit._conn.execute(
            f"SELECT entry_hash FROM audit_log WHERE entry_hash IN ({marks})", hashes
        ).fetchall()
    return {r[0] for r in rows}


def audit_entries(audit, decision_ids: list[str], newest_hash: str | None) -> list[AuditEntry]:
    """Entries that name one of these decisions, oldest first, and no newer than the newest record
    that the run saw: an id that is issued again later (a write that failed, then a restart) must
    not bring in the entry of another decision. An entry that cannot be read is left out."""
    if not decision_ids or not newest_hash:
        return []
    marks = ", ".join("?" for _ in decision_ids)
    with audit._lock:
        rows = audit._conn.execute(
            f"SELECT payload FROM audit_log WHERE decision_id IN ({marks}) AND rowid <= "
            "(SELECT rowid FROM audit_log WHERE entry_hash = ? LIMIT 1) ORDER BY rowid",
            [*decision_ids, newest_hash],
        ).fetchall()
    entries = []
    for (payload,) in rows:
        try:
            entries.append(AuditEntry.model_validate_json(payload))
        except ValueError:
            continue
    return entries


def audit_resolved_at(audit, incident_id: str) -> datetime | None:
    """Simulated time of the newest INCIDENT_RESOLVED entry of this incident, if there is one."""
    with audit._lock:
        row = audit._conn.execute(
            "SELECT timestamp FROM audit_log WHERE incident_id = ? AND action = 'INCIDENT_RESOLVED' "
            "ORDER BY rowid DESC LIMIT 1",
            (incident_id,),
        ).fetchone()
    return datetime.fromisoformat(row[0]) if row else None


def _results(count: int, report: dict) -> list[str]:
    broken = report["broken_at"]
    if broken is None:
        return ["ok"] * count
    return ["ok"] * (broken - 1) + ["broken"] + ["after_break"] * (count - broken)


def _matches(wanted: str, position: int, row: tuple) -> bool:
    """What the search box promises: record number, action, actor, decision id, incident id (and
    the record id, which is how the record is named). The reason text is not searched."""
    entry_id, _time, actor, action, _reason, decision_id, incident_id = row[:7]
    if wanted.isdecimal() and int(wanted) == position:
        return True
    text = " ".join("" if v is None else str(v) for v in (entry_id, actor, action, decision_id, incident_id))
    return wanted in text.casefold()


def chain_page(
    rows: list[tuple], *, limit: int, offset: int, q: str | None, newest_seen_missing: bool = False,
    verify: bool = True,
) -> ChainResponse:
    """Verify the whole chain now, then return one page, newest first. `position` is the place in
    the chain, not in the filtered list. With `verify=False` the check does not run, and `ok`,
    `broken_at`, `checked_at` and the `result` of every row are null."""
    report = verify_rows(rows) if verify else None
    results = _results(len(rows), report) if report is not None else [None] * len(rows)
    wanted = q.casefold() if q else None
    matching = [
        position
        for position in range(len(rows), 0, -1)
        if wanted is None or _matches(wanted, position, rows[position - 1])
    ]
    page = []
    for position in matching[offset : offset + limit]:
        row = rows[position - 1]
        try:
            entry = AuditEntry.model_validate_json(row[9])
        except (ValueError, TypeError):
            entry = None
        page.append(ChainRow(position=position, entry=entry, entry_id=row[0], result=results[position - 1]))
    return ChainResponse(
        ok=report["ok"] if report is not None else None,
        entry_count=len(rows),
        broken_at=report["broken_at"] if report is not None else None,
        checked_at=datetime.now(UTC) if report is not None else None,
        rows=page,
        total=len(matching),
        newest_seen_missing=newest_seen_missing,
    )


def _short(text: str) -> str:
    return text if len(text) <= SHOWN else text[: SHOWN - 1] + "…"


def verify_copy(rows: list[tuple], position: int | None) -> CopyTestResponse:
    """Change one field in a copy of the rows (in memory) and verify the copy. The stored rows are
    only read. The field is `reason`, changed in the column and in the stored payload alike, so only
    the hash can tell."""
    if not rows:
        raise EmptyChain
    place = position if position is not None else len(rows) // 2 + 1
    if place > len(rows):
        raise UnknownPosition
    row = list(rows[place - 1])
    original = row[4] if isinstance(row[4], str) else str(row[4])
    changed = f"[edited] {original}"
    row[4] = changed
    try:
        payload = json.loads(row[9])
        payload["reason"] = changed
        row[9] = json.dumps(payload)
    except (ValueError, TypeError):
        pass  # an unreadable payload stays as it is; the column change is still tested
    copy = list(rows)
    copy[place - 1] = tuple(row)
    result = verify_rows(copy)
    real = verify_rows(rows)
    return CopyTestResponse(
        changed_position=place,
        changed_entry_id=row[0] or "",
        changed_field="reason",
        original_value=_short(original),
        changed_value=_short(changed),
        # a chain that is already broken at or before this record proves nothing about the change
        detected=(real["broken_at"] is None or real["broken_at"] > place)
        and result["broken_at"] == place,
        broken_at=result["broken_at"],
        entry_count=len(rows),
        real_chain_ok=real["ok"],
    )
