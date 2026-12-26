"""Copies decisions and cases out of the running engine, and writes them to the history store."""
from __future__ import annotations

import json
import logging
import os
import secrets
import threading
import time
from collections import defaultdict
from dataclasses import dataclass
from datetime import UTC, datetime

from pydantic import TypeAdapter

from jevcity.decision_engine.engine import JevCityEngine
from jevcity.history import chain
from jevcity.history.checks import policy_result
from jevcity.audit.log import GENESIS
from jevcity.history.store import Batch, HistoryStore, default_path, safe_error
from jevcity.schemas import (
    DecisionRecord,
    EventEnvelope,
    FeedMode,
    IncidentLifecycle,
    OverrideType,
    ValidationResult,
)
from jevcity.simulation.execution import Execution

MAX_PENDING = 10_000
CLOSE_WAIT_S = 2.0

log = logging.getLogger(__name__.rsplit(".", 1)[0])  # "jevcity.history"

_REPORTS = TypeAdapter(list[EventEnvelope])
_VALIDATIONS = TypeAdapter(list[ValidationResult])


@dataclass(frozen=True)
class RecorderStatus:
    """What health says. `last_error` is the newest write problem (cleared by the next good
    write); `capture_error` is the newest problem with copying out of the engine."""

    pending: int
    dropped: int
    last_error: str | None
    capture_error: str | None


def _now() -> str:
    return datetime.now(UTC).isoformat()


class HistoryRecorder:
    """`capture` copies under the engine lock. `flush` writes without it, so a slow or locked
    file never stops the clock or a request. Neither one raises.

    Lock order: `engine.lock`, then `self._lock` (memory only, never held during file access).
    `flush` takes the store lock, then `self._lock` for a moment; it never waits for `engine.lock`.
    """

    def __init__(self, engine: JevCityEngine, execution: Execution, feed_mode: FeedMode) -> None:
        self.engine = engine
        self.execution = execution
        self.feed_mode = feed_mode
        path = default_path(engine.audit.path)
        if path != ":memory:" and os.path.realpath(path) == os.path.realpath(engine.audit.path):
            raise ValueError(
                "The history file must not be the audit file: check JEVCITY_HISTORY_PATH and "
                "JEVCITY_AUDIT_PATH."
            )
        self.store = HistoryStore(path)
        self.close_wait_s = CLOSE_WAIT_S
        self.started = time.monotonic()
        self.max_pending = MAX_PENDING
        self._process = secrets.token_hex(4)
        self._lock = threading.RLock()
        self._batch = Batch()
        self._dropped = 0
        self._inflight = 0  # rows that a flush holds while it writes: they still count as waiting
        self._last_error: str | None = None
        self._capture_error: str | None = None
        self._tracked_run: str | None = None
        self._marked_tip = engine.audit.tip
        self._sync_run()
        engine.on_record = self._on_record

    @property
    def run(self) -> str:
        """Random per process, plus the session number, which grows with every reset."""
        return f"{self._process}-{self.execution.session}"

    def status(self) -> RecorderStatus:
        with self._lock:
            return RecorderStatus(
                len(self._batch) + self._inflight, self._dropped, self._last_error, self._capture_error
            )

    # --- under the engine lock: copy into memory, touch no file ----------

    def _sync_run(self) -> None:
        """Forget what belongs to an earlier run. A reset starts a new run, and ids can repeat."""
        run = self.run
        if run == self._tracked_run:
            return
        self._tracked_run = run
        self._seen_sequence = 0
        self._fingerprints: dict[str, tuple] = {}
        self._latest: dict[str, str] = {}  # incident -> newest decision of this run
        self._policy_base: dict[str, str] = {}  # incident -> newest decision that policy made
        self._facts: dict[str, tuple[str, datetime]] = {}  # incident -> (closed_how, time)
        self._origins: dict[str, str] = {}
        self._laya_modes: dict[str, str] = {}  # incident -> Laya mode of its newest policy decision

    def _note_capture_error(self, exc: BaseException) -> None:
        with self._lock:
            self._capture_error = safe_error(exc)

    def _mark_run(self, run: str) -> None:
        now = _now()
        self._batch.runs.setdefault(
            run,
            {
                "run": run,
                "feed_mode": self.feed_mode.value,
                "audit_hash": None,
                "first_recorded_at": now,
                "updated_at": now,
            },
        )

    def _trim(self) -> None:
        for items in (self._batch.decisions, self._batch.trips):
            extra = len(items) - self.max_pending
            if extra > 0:
                del items[:extra]
                self._dropped += extra

    def _origin(self, incident_id: str) -> str:
        found = self._origins.get(incident_id)
        if found:
            return found
        origin = "demo"
        if self.feed_mode != FeedMode.MOCK:
            raw = next(
                (e for e in self.engine.simulation.raw_events if e.get("incident_id") == incident_id),
                None,
            )
            hints = (raw or {}).get("quality_hints")
            # `is_synthetic` false is the only marker of a report that did not come from a person.
            # No poller makes incident reports today (they make advisories), so a report is `entered`.
            synthetic = hints.get("is_synthetic", True) if isinstance(hints, dict) else True
            origin = "entered" if synthetic is not False else "live_feed"
        self._origins[incident_id] = origin
        return origin

    def _on_record(self, record: DecisionRecord) -> None:
        """`engine.on_record`: runs under the engine lock for every record that is kept."""
        try:
            if record.dry_run:
                return
            with self._lock:
                self._sync_run()
                self._add_decision(record)
        except Exception as exc:  # the engine must go on whatever happens here
            self._note_capture_error(exc)

    def _add_decision(self, record: DecisionRecord) -> None:
        sim = self.engine.simulation
        run, iid = self.run, record.incident_id
        incident = sim.incidents.get(iid)
        # a report that could not be read has a placeholder incident with a made-up type and zone
        readable = incident is not None and bool(incident.source_ids)
        override = record.override
        if override is None:
            self._policy_base[iid] = record.decision_id
            self._laya_modes[iid] = self.engine.adapter.mode.value
        # a signed record keeps the mode that gave the advice, not the mode that is set now
        laya_mode = self._laya_modes.get(iid, self.engine.adapter.mode.value)
        laya = record.laya
        words = [record.decision_id, iid, *record.assigned_resource_ids]
        if override is not None:
            words.append(override.operator_id)
        if readable:
            words += [incident.zone.value, incident.notes or ""]
            words += [e.location.road_segment_id for e in sim.reports_for(iid)]
        self._batch.decisions.append(
            {
                "uid": f"{run}.{record.decision_id}",
                "run": run,
                "decision_id": record.decision_id,
                "incident_id": iid,
                "recorded_at": _now(),
                "decided_at": (
                    override.timestamp if override else record.decision_time_simulated
                ).isoformat(),
                "origin": self._origin(iid),
                "laya_mode": laya_mode,
                "feed_mode": self.feed_mode.value,
                "incident_type": incident.incident_type.value if readable else None,
                "zone": incident.zone.value if readable else None,
                "state": record.state.value,
                "priority": record.priority.value,
                "policy_result": policy_result(record),
                "policy_decision_id": self._policy_base.get(iid),
                "laya_status": laya.status.value if laya else None,
                "laya_priority": (
                    laya.suggested_priority.value if laya and laya.suggested_priority else None
                ),
                "laya_needs_human": (
                    None
                    if laya is None or laya.suggested_needs_human_review is None
                    else int(laya.suggested_needs_human_review)
                ),
                "override_type": override.override_type.value if override else None,
                "override_by": override.operator_id if override else None,
                "override_reason": override.reason if override else None,
                "unit_ids": json.dumps(record.assigned_resource_ids),
                "supersedes": self._latest.get(iid),
                "search": " ".join(words).casefold(),
                "record": record.model_dump_json(),
                "validations_seen": len(self.engine.validations_for(iid)),
            }
        )
        self._latest[iid] = record.decision_id
        if override is not None and override.override_type == OverrideType.DISMISS_INCIDENT:
            self._facts[iid] = ("dismissed", override.timestamp)
        self._mark_run(run)
        self._trim()

    def capture(self) -> None:
        """Queue what changed since the last call. The caller holds `engine.lock`."""
        try:
            with self._lock:
                self._sync_run()
                self._capture_trips()
                self._capture_cases()
                if self.engine.audit.tip != self._marked_tip:
                    # also for an audit entry that gives no history row, such as a policy switch
                    self._mark_run(self.run)
                    self._marked_tip = self.engine.audit.tip
        except Exception as exc:
            self._note_capture_error(exc)

    def _capture_trips(self) -> None:
        execution = self.execution
        if execution.sequence <= self._seen_sequence:
            return
        new = []
        for event in reversed(execution.events):
            if event["sequence"] <= self._seen_sequence:
                break
            new.append(event)
        new.reverse()
        # events that left the window of the execution log before this call were never seen
        self._dropped += max(0, execution.sequence - self._seen_sequence - len(new))
        run = self.run
        for event in new:
            self._batch.trips.append(
                {
                    "run": run,
                    "sequence": event["sequence"],
                    "incident_id": event["incident_id"],
                    "time": event["time"].isoformat(),
                    "resource_id": event["resource_id"],
                    "decision_id": event["decision_id"],
                    "phase": event["phase"],
                    "previous": event["previous"],
                }
            )
            if event["phase"] == "resolved":
                self._facts[event["incident_id"]] = ("responded", event["time"])
        self._seen_sequence = execution.sequence
        self._mark_run(run)
        self._trim()

    def _capture_cases(self) -> None:
        sim = self.engine.simulation
        changed = []
        for iid in self._latest:
            incident = sim.incidents.get(iid)
            if incident is None:
                continue
            resolved = incident.lifecycle == IncidentLifecycle.RESOLVED
            if not resolved:
                self._facts.pop(iid, None)  # a case that was reopened has not ended
            validations = self.engine.validations_for(iid)
            vision = incident.vision
            fingerprint = (
                incident.lifecycle,
                incident.validation_status,
                incident.report_count,
                incident.latest_simulated,
                tuple(incident.assigned_resource_ids),
                (vision.image_id, vision.latest_decision_id) if vision else None,
                len(validations),
                self._facts.get(iid),
            )
            if self._fingerprints.get(iid) != fingerprint:
                changed.append((iid, incident, validations, resolved, fingerprint))
        if not changed:
            return
        reports_by_incident = defaultdict(list)
        for event in sim.events:
            reports_by_incident[event.incident_id].append(event)
        run, now = self.run, _now()
        for iid, incident, validations, resolved, fingerprint in changed:
            try:
                self._batch.cases[(run, iid)] = self._case_row(
                    run, now, iid, incident, validations, resolved, reports_by_incident[iid]
                )
            except Exception as exc:  # one case that cannot be copied must not hold back the others
                self._note_capture_error(exc)
                continue
            self._fingerprints[iid] = fingerprint  # only once it is queued, so a failure is tried again
        self._mark_run(run)

    def _case_row(self, run, now, iid, incident, validations, resolved, reports) -> dict:
        readable = bool(incident.source_ids)
        how, closed_at = self._facts.get(iid, (None, None)) if resolved else (None, None)
        return {
            "run": run,
            "incident_id": iid,
            "origin": self._origin(iid),
            "incident_type": incident.incident_type.value if readable else None,
            "zone": incident.zone.value if readable else None,
            "first_seen": incident.first_seen_simulated.isoformat() if readable else None,
            "incident": incident.model_dump_json() if readable else None,
            "reports": _REPORTS.dump_json(reports).decode(),
            "validations": _VALIDATIONS.dump_json(validations).decode(),
            "closed": int(resolved),
            "closed_at": closed_at.isoformat() if closed_at else None,
            "closed_how": how,
            "updated_at": now,
            # Not a column. Closed, and no dismissal and no finished response explains it:
            # `flush` looks for the INCIDENT_RESOLVED audit entry of a person.
            "confirm_person": resolved and how is None,
        }

    # --- outside the engine lock ----------------------------------------

    def flush(self) -> None:
        """Write the queue. The caller does not hold `engine.lock`."""
        try:
            # The store lock first, also when nothing waits: a flush that is half way holds the
            # batch in its hands, and a reader must not look at the file before that flush ends.
            with self.store.lock:
                with self._lock:
                    batch, self._batch = self._batch, Batch()
                    self._inflight = len(batch)
                if not len(batch):
                    return
                try:
                    self._complete(batch)
                    self.store.write(batch)
                except Exception as exc:
                    with self._lock:
                        self._requeue(batch)
                        self._inflight = 0
                        self._last_error = safe_error(exc)
                else:
                    with self._lock:
                        self._inflight = 0
                        self._last_error = None
        except Exception as exc:
            self._last_error = safe_error(exc)

    def _complete(self, batch: Batch) -> None:
        """What needs the audit file is read here, not under the engine lock."""
        audit = self.engine.audit
        try:
            newest = chain.audit_last_hash(audit)
        except Exception:
            newest = None
        for row in batch.runs.values():
            # An empty audit has no record that the run could have seen. A hash that is no longer
            # in the audit file is never replaced: it is the proof that records were removed.
            seen = self.store.audit_hash(row["run"])
            lost = bool(seen) and not chain.audit_has_hash(audit, seen)
            row["audit_hash"] = None if newest == GENESIS or lost else newest
        for case in batch.cases.values():
            if not case.get("confirm_person"):
                continue
            try:
                found = chain.audit_resolved_at(audit, case["incident_id"])
            except Exception:
                continue  # the flag stays, so a batch that is queued again asks again
            case.pop("confirm_person")
            if found is not None:
                case["closed_how"], case["closed_at"] = "closed_by_person", found.isoformat()

    def _requeue(self, batch: Batch) -> None:
        self._batch.decisions[:0] = batch.decisions
        self._batch.trips[:0] = batch.trips
        for key, case in batch.cases.items():
            self._batch.cases.setdefault(key, case)
        for run, row in batch.runs.items():
            self._batch.runs.setdefault(run, row)
        self._trim()

    def close(self) -> None:
        """Write what is left, trying for `close_wait_s` seconds, then close the file. A later
        `flush` opens it again. Records that still wait after that are lost, and the log says how many."""
        deadline = time.monotonic() + self.close_wait_s
        self.flush()
        while self.status().pending and time.monotonic() < deadline:
            time.sleep(0.1)
            self.flush()
        left = self.status().pending
        if left:
            log.error("The history file could not be written: %d records are lost.", left)
        self.store.close()
