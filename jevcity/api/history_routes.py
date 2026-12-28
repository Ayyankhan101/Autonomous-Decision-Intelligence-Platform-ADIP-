"""Routes for the decision history, the reports, the policy checks, the audit chain and health.

Every history read first asks the recorder to write what is waiting, so a page shows what just
happened. Lock order: `engine.lock` first, then the store lock. A route never holds the store lock
while it waits for `engine.lock`, and never holds `engine.lock` while it reads a file.
"""
from __future__ import annotations

import re
import sqlite3
import time
from collections.abc import Callable
from datetime import UTC, date, datetime
from typing import Annotated, TypeVar

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import TypeAdapter

from jevcity.history import chain
from jevcity.history.analytics import summarise
from jevcity.history.checks import policy_checks
from jevcity.history.recorder import HistoryRecorder
from jevcity.history.store import Filters, HistorySchemaError, safe_error
from jevcity.schemas import (
    AnalyticsResponse,
    ChainResponse,
    CopyTestRequest,
    CopyTestResponse,
    DecisionRecord,
    EventEnvelope,
    HealthCheck,
    HealthResponse,
    HistoryDetail,
    HistoryListResponse,
    IncidentType,
    PolicyChecksResponse,
    ResourceStatus,
    ResourceType,
    TripEvent,
    UnitUse,
    ValidationResult,
    Zone,
)
from jevcity.schemas.decision import POLICY_VERSION
from jevcity.schemas.history import CaseState, Origin, PolicyResult
from jevcity.schemas.resources import IncidentRecord

T = TypeVar("T")
MAX_OFFSET = 1_000_000_000
_DAY = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_REPORTS = TypeAdapter(list[EventEnvelope])
_VALIDATIONS = TypeAdapter(list[ValidationResult])
_LAYA = {
    "mock": "Laya's answers come from a built-in stand-in, not from the trained model.",
    "cache": "Laya's answers are replayed from a cache of earlier answers.",
    "live": "The trained Laya model runs in this process.",
}


def _day(value: str | None, name: str) -> str | None:
    if value is None:
        return None
    try:
        if not _DAY.match(value):
            raise ValueError
        return date.fromisoformat(value).isoformat()
    except ValueError:
        raise HTTPException(422, f"`{name}` must be a real date written YYYY-MM-DD") from None


def _filters(
    incident_type: Annotated[IncidentType | None, Query(alias="type")] = None,
    zone: Zone | None = None,
    policy: PolicyResult | None = None,
    human: Annotated[str | None, Query(pattern="^(yes|no)$")] = None,
    status: CaseState | None = None,
    origin: Origin | None = None,
    run: Annotated[str | None, Query(pattern="^current$")] = None,
    since: Annotated[str | None, Query(alias="from")] = None,
    until: Annotated[str | None, Query(alias="to")] = None,
    q: Annotated[str | None, Query(max_length=200)] = None,
) -> Filters:
    return Filters(
        type=incident_type.value if incident_type else None,
        zone=zone.value if zone else None,
        policy=policy,
        human=human,
        status=status,
        origin=origin,
        current_only=run == "current",
        since=_day(since, "from"),
        until=_day(until, "to"),
        q=(q or "").strip() or None,
    )


def history_router(
    recorder: HistoryRecorder, can_verify: Callable[[Request], bool] = lambda request: True
) -> APIRouter:
    """`can_verify(request)`: may this caller run the checks of the audit chain (the `verify`
    permission)? Without it, the chain page is returned without any check or verdict."""
    router = APIRouter(prefix="/api")
    engine, store = recorder.engine, recorder.store

    def read(fn: Callable[[], T]) -> T:
        """Save what is waiting, then read the file. A page must not look complete when it is not."""
        recorder.flush()
        status = recorder.status()
        if status.last_error:  # the write failed, so the file lacks what is waiting
            raise HTTPException(
                503,
                f"The history is behind: {status.pending} records are waiting to be saved "
                f"({status.last_error}). Try again.",
            )
        try:
            return fn()
        except HistorySchemaError as exc:
            raise HTTPException(503, str(exc)) from exc
        except (sqlite3.Error, OSError) as exc:
            raise HTTPException(503, f"The history file cannot be read now ({safe_error(exc)}).") from exc

    @router.get("/history/decisions", response_model=HistoryListResponse)
    def list_decisions(
        f: Annotated[Filters, Depends(_filters)],
        limit: Annotated[int, Query(ge=1, le=500)] = 50,
        offset: Annotated[int, Query(ge=0, le=MAX_OFFSET)] = 0,
    ) -> HistoryListResponse:
        rows, total = read(lambda: store.list_rows(f, recorder.run, limit, offset))
        return HistoryListResponse(rows=rows, total=total, limit=limit, offset=offset)

    @router.get("/history/decisions/{uid}", response_model=HistoryDetail)
    def decision_detail(uid: str) -> HistoryDetail:
        detail = read(lambda: _detail(uid))
        if detail is None:
            raise HTTPException(404, f"unknown record {uid}")
        return detail

    def _detail(uid: str) -> HistoryDetail | None:
        current = recorder.run
        row = store.get_row(uid, current)
        found = store.record_json(uid)
        if row is None or found is None:
            return None
        decision = DecisionRecord.model_validate_json(found[0])
        case = store.case(row.run, row.incident_id)
        case_rows = store.case_rows(row.run, row.incident_id, current)
        trip = [TripEvent(**dict(t)) for t in store.trip(row.run, row.incident_id)]
        policy, policy_id, stored = decision, decision.decision_id, None
        if decision.override is not None:
            policy_id = found[1] or next(
                (r.decision_id for r in reversed(case_rows[: _position(case_rows, uid)]) if r.override_type is None),
                None,
            )
            stored = store.record_json(f"{row.run}.{policy_id}") if policy_id else None
            policy = DecisionRecord.model_validate_json(stored[0]) if stored else None
        available, entries = _audit_for(row.run, [r.decision_id for r in case_rows])
        all_validations = _VALIDATIONS.validate_json(case["validations"]) if case else []
        # the input checks that existed when the checked decision was made, not the later ones
        seen = (stored if decision.override is not None and stored else found)[2]
        validations = all_validations if seen is None else all_validations[:seen]
        return HistoryDetail(
            row=row,
            decision=decision,
            incident=IncidentRecord.model_validate_json(case["incident"]) if case and case["incident"] else None,
            reports=_REPORTS.validate_json(case["reports"]) if case else [],
            validations=all_validations,
            checks=policy_checks(policy, validations) if policy else [],
            checks_decision_id=policy_id if policy else None,
            trip=trip,
            case_rows=case_rows,
            closed_at=datetime.fromisoformat(case["closed_at"]) if case and case["closed_at"] else None,
            audit=entries,
            audit_available=available,
        )

    def _position(case_rows, uid: str) -> int:
        return next((i for i, r in enumerate(case_rows) if r.uid == uid), len(case_rows))

    def _audit_for(run: str, decision_ids: list[str]):
        """The audit file may have been replaced since this run wrote to it. Ids repeat then, so
        entries are shown only when the newest hash that the run saw is in the file, and only the
        entries up to that hash."""
        try:
            newest = store.audit_hash(run)
            if not chain.audit_has_hash(engine.audit, newest):
                return False, []
            return True, chain.audit_entries(engine.audit, decision_ids, newest)
        except sqlite3.Error:
            return False, []

    def _newest_seen_missing() -> bool:
        """True when the newest audit hash that the history saw is not in the audit file. The
        current run counts always; earlier runs only when the audit log is a file, because a
        throwaway audit log beside a stored history would give a false alarm."""
        recorder.flush()
        try:
            if engine.audit.tail_missing():
                return True
            hashes = store.run_hashes()
            wanted = [h for r, h in hashes.items() if r == recorder.run or engine.audit.path != ":memory:"]
            return bool(wanted) and not set(wanted) <= chain.audit_hashes_present(engine.audit, wanted)
        except (sqlite3.Error, OSError, HistorySchemaError):
            return False

    @router.get("/analytics", response_model=AnalyticsResponse)
    def analytics(f: Annotated[Filters, Depends(_filters)]) -> AnalyticsResponse:
        with engine.lock:
            pool = engine.simulation.pool.all()
            units = [
                UnitUse(
                    type=t,
                    total=sum(1 for r in pool if r.type == t),
                    in_use=sum(
                        1 for r in pool
                        if r.type == t and r.status in (ResourceStatus.ASSIGNED, ResourceStatus.BUSY)
                    ),
                    offline=sum(1 for r in pool if r.type == t and r.status == ResourceStatus.OFFLINE),
                )
                for t in ResourceType
            ]
        return summarise(read(lambda: store.analytics_data(f, recorder.run)), units)

    @router.get("/incidents/{incident_id}/checks", response_model=PolicyChecksResponse)
    def incident_checks(incident_id: str) -> PolicyChecksResponse:
        with engine.lock:
            if incident_id not in engine.simulation.incidents:
                raise HTTPException(404, f"unknown incident {incident_id}")
            # the decision that policy made last: an override runs no checks, so it has none of its own
            policy = next(
                (d for d in reversed(engine.decision_history)
                 if d.incident_id == incident_id and d.override is None),
                None,
            )
            validations = engine.validations_for(incident_id)
        if policy is None:
            return PolicyChecksResponse(incident_id=incident_id)
        return PolicyChecksResponse(
            incident_id=incident_id,
            decision_id=policy.decision_id,
            checks=policy_checks(policy, validations),
        )

    @router.get("/audit/chain", response_model=ChainResponse)
    def audit_chain(
        request: Request,
        limit: Annotated[int, Query(ge=1, le=500)] = 50,
        offset: Annotated[int, Query(ge=0, le=MAX_OFFSET)] = 0,
        q: Annotated[str | None, Query(max_length=200)] = None,
    ) -> ChainResponse:
        return chain.chain_page(
            engine.audit.rows(),
            limit=limit,
            offset=offset,
            q=q,
            newest_seen_missing=_newest_seen_missing(),
            verify=can_verify(request),
        )

    @router.post("/audit/verify-copy", response_model=CopyTestResponse)
    def verify_copy(body: CopyTestRequest | None = None) -> CopyTestResponse:
        rows = engine.audit.rows()
        try:
            return chain.verify_copy(rows, body.position if body else None)
        except chain.EmptyChain:
            raise HTTPException(409, "The audit chain has no record yet, so there is nothing to change in a copy.") from None
        except chain.UnknownPosition:
            raise HTTPException(404, f"The audit chain has no record at that position (it has {len(rows)}).") from None

    @router.get("/health", response_model=HealthResponse)
    def health(request: Request) -> HealthResponse:
        saved = recorder.status()
        missing = _newest_seen_missing()
        problem = None
        if not saved.last_error:  # a file that cannot be used shows here even with nothing waiting
            try:
                store.ensure_open()
            except (HistorySchemaError, sqlite3.Error, OSError) as exc:
                problem = safe_error(exc)
        with engine.lock:
            sim = engine.simulation
            position = engine.policy_position.value
            mode = engine.adapter.mode.value
            loaded = bool(engine.adapter.health().get("live_agent_loaded"))
            # A rejected report asks Laya nothing, so it must not hide the answer before it.
            last = next((d.laya for d in reversed(engine.decision_history) if d.laya), None)
            clock = (sim.running, sim.paused, sim.clock.now)
        checks = [
            HealthCheck(name="API", ok=True, detail="Answering requests."),
            _audit_check(engine.audit.last_append_ok, missing),
            _history_check(saved, problem),
            HealthCheck(
                name="Policy engine",
                ok=True,
                detail=f"Deterministic rules, version {POLICY_VERSION}, position {position}.",
            ),
            _laya_check(mode, loaded, last),
            _feeds_check(recorder, getattr(request.app.state, "feed_manager", None)),
            HealthCheck(name="Simulation clock", ok=True, detail=_clock_text(*clock)),
        ]
        return HealthResponse(
            status="ok" if all(c.ok for c in checks) else "degraded",
            checked_at=datetime.now(UTC),
            uptime_s=round(time.monotonic() - recorder.started, 1),
            checks=checks,
        )

    return router


def _audit_check(last_write_ok: bool | None, newest_seen_missing: bool) -> HealthCheck:
    """The result of the last audit write, as the audit log itself recorded it, and whether the
    audit file still holds the newest record that the history saw."""
    parts = []
    if newest_seen_missing:
        parts.append(
            "The newest record that the history saw is not in the audit file. "
            "Records were removed, or the file was replaced."
        )
    parts.append(
        "No audit write has been made yet." if last_write_ok is None
        else "The last audit write worked." if last_write_ok
        else "The last audit write failed."
    )
    return HealthCheck(
        name="Audit chain writes", ok=last_write_ok is not False and not newest_seen_missing,
        detail=" ".join(parts),
    )


def _history_check(saved, file_problem: str | None) -> HealthCheck:
    problems = []
    if saved.last_error:
        problems.append(f"Could not save to the history file ({saved.last_error}).")
    if file_problem:
        problems.append(f"The history file cannot be used ({file_problem}).")
    if saved.capture_error:
        problems.append(f"Copying from the engine failed ({saved.capture_error}).")
    if saved.dropped:
        problems.append(f"{saved.dropped} records were dropped because too many were waiting.")
    if saved.pending:
        again = " and will be tried again" if saved.last_error else ""
        problems_or_not = f"{saved.pending} records are waiting to be saved{again}."
    else:
        problems_or_not = "" if problems else "All records are saved."
    return HealthCheck(
        name="Decision history", ok=not problems, detail=" ".join([*problems, problems_or_not]).strip()
    )


def _laya_check(mode: str, loaded: bool, last) -> HealthCheck:
    if mode == "live" and not loaded:
        return HealthCheck(
            name="Laya mode", ok=True, detail="Mode: live. Live mode is selected; the model loads when it first answers."
        )
    detail = f"Mode: {mode}. {_LAYA.get(mode, '')}".strip()
    if mode == "live" and last is not None and last.status.value != "ok":
        return HealthCheck(name="Laya mode", ok=False, detail=f"{detail} Its last answer was {last.status.value}.")
    return HealthCheck(name="Laya mode", ok=True, detail=detail)


def _feeds_check(recorder: HistoryRecorder, manager) -> HealthCheck:
    simulated = recorder.feed_mode.value == "mock"
    if simulated and manager is None:
        return HealthCheck(name="Data feeds", ok=True, detail="Feeds are simulated. No live feed is connected.")
    if manager is None:
        return HealthCheck(name="Data feeds", ok=True, detail="Live feeds are on. Their state is not reported here.")
    statuses, _ = manager.context_snapshot()
    failing = [s.name for s in statuses if not s.ok]
    ok = manager.running and not failing
    count = f"{len(statuses) - len(failing)} of {len(statuses)}"
    detail = (f"Feeds are simulated. For information only, {count} public sources are answering."
              if simulated else f"{count} live feeds are answering.")
    if failing:
        detail += f" Not answering: {', '.join(failing)}."
    if not manager.running and not simulated:
        detail += " The feed loop is not running."
    return HealthCheck(name="Data feeds", ok=ok or simulated, detail=detail)


def _clock_text(running: bool, paused: bool, now: datetime) -> str:
    state = "Running" if running else "Paused" if paused else "Not started"
    return f"{state}. Simulated time {now.strftime('%Y-%m-%d %H:%M:%S')} UTC."
