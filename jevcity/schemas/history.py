"""Decision history, reports, audit chain and health (additive contract for the product UI).

Durations are simulated seconds, because the clock of a run is simulated. `recorded_at` is the
real time at which the row was stored. A value without a sample is null, never zero.
"""
from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from .audit import AuditEntry
from .decision import DecisionRecord
from .enums import (
    DecisionState,
    IncidentType,
    LayaStatus,
    OverrideType,
    Priority,
    ResourceType,
    Zone,
)
from .event import EventEnvelope
from .resources import IncidentRecord
from .validation import ValidationResult

PolicyResult = Literal["allowed", "held", "escalated", "rejected"]
# `unfinished`: the run was reset or stopped while the case was still open.
CaseState = Literal["open", "closed", "unfinished"]
# How a closed case ended: the units finished, a person rejected it, or a person closed it.
ClosedHow = Literal["responded", "dismissed", "closed_by_person"]
CheckResult = Literal["passed", "review", "failed", "not_applicable"]
# `demo`: a run with simulated feeds. In a run with live feeds a report comes from a feed or a person.
Origin = Literal["demo", "live_feed", "entered"]


class _Model(BaseModel):
    model_config = ConfigDict(extra="forbid")


class PolicyCheck(_Model):
    """One policy rule in the order of the guardrail, and what it said about this decision."""

    id: str
    name: str
    result: CheckResult
    detail: str
    rule_id: str | None = Field(default=None, description="Matched rule that gave this result.")


class PolicyChecksResponse(_Model):
    incident_id: str
    decision_id: str | None = None
    checks: list[PolicyCheck] = Field(default_factory=list)


class TripEvent(_Model):
    """One movement step of a simulated unit. Never a GPS fix."""

    sequence: int
    time: datetime
    resource_id: str
    decision_id: str
    phase: str
    previous: str | None = None


class HistoryRow(_Model):
    """One stored decision record. A signed override is a record of its own."""

    uid: str
    run: str
    current_run: bool
    decision_id: str
    incident_id: str
    recorded_at: datetime
    decided_at: datetime = Field(description="Simulated time; for an override, when it was signed.")
    origin: Origin
    laya_mode: str
    incident_type: IncidentType | None = None
    zone: Zone | None = None
    state: DecisionState
    priority: Priority
    policy_result: PolicyResult = Field(
        description="What policy itself decided. An override does not change it."
    )
    laya_status: LayaStatus | None = None
    laya_priority: Priority | None = None
    laya_needs_human: bool | None = None
    override_type: OverrideType | None = None
    override_by: str | None = None
    override_reason: str | None = None
    unit_ids: list[str] = Field(default_factory=list)
    supersedes: str | None = Field(default=None, description="The decision before this one, same case.")
    latest: bool = Field(description="True for the newest record of its case.")
    case_state: CaseState
    closed_how: ClosedHow | None = None


class HistoryListResponse(_Model):
    rows: list[HistoryRow]
    total: int = Field(ge=0, description="Rows that match the filters, before limit and offset.")
    limit: int
    offset: int


class HistoryDetail(_Model):
    row: HistoryRow
    decision: DecisionRecord
    incident: IncidentRecord | None = None
    reports: list[EventEnvelope] = Field(default_factory=list)
    validations: list[ValidationResult] = Field(default_factory=list)
    checks: list[PolicyCheck] = Field(default_factory=list)
    checks_decision_id: str | None = Field(
        default=None, description="The decision that these checks belong to. An override runs none."
    )
    trip: list[TripEvent] = Field(default_factory=list)
    case_rows: list[HistoryRow] = Field(
        default_factory=list, description="Every record of the same case, oldest first."
    )
    closed_at: datetime | None = None
    audit: list[AuditEntry] = Field(
        default_factory=list,
        description="Audit entries that name a decision of this case, oldest first.",
    )
    audit_available: bool = Field(
        default=True, description="False when the audit file is not the one that this run wrote to."
    )


class Duration(_Model):
    """Average, middle and range of one kind of waiting time, in simulated seconds."""

    key: str
    n: int = Field(ge=0)
    mean_s: float | None = None
    median_s: float | None = None
    min_s: float | None = None
    max_s: float | None = None


class Count(_Model):
    key: str
    n: int = Field(ge=0)


class CheckCount(_Model):
    """How often one policy check gave each result, over the newest policy decision of each case."""

    id: str
    name: str
    passed: int = Field(default=0, ge=0)
    review: int = Field(default=0, ge=0)
    failed: int = Field(default=0, ge=0)
    not_applicable: int = Field(default=0, ge=0)


class UnitUse(_Model):
    type: ResourceType
    total: int = Field(ge=0)
    in_use: int = Field(ge=0)
    offline: int = Field(ge=0)


class ZoneFairness(_Model):
    """Counts only. Station places and speeds are simulated, so a gap between zones proves nothing
    about a real service, and the contract holds no verdict. Unreadable reports are left out.
    """

    zone: Zone
    cases: int = Field(ge=0)
    held: int = Field(ge=0)
    responses: int = Field(ge=0, description="Cases in which a unit arrived.")
    mean_response_s: float | None = None
    enough_data: bool


class AnalyticsResponse(_Model):
    generated_at: datetime
    decisions: int = Field(ge=0)
    cases: int = Field(ge=0)
    runs: int = Field(ge=0)
    by_origin: list[Count] = Field(default_factory=list)
    first_recorded_at: datetime | None = None
    last_recorded_at: datetime | None = None
    parts: list[Duration] = Field(
        description="report_to_decision, decision_to_dispatch, travel, on_scene, report_to_close. "
        "Only cases with a simulated trip, because no other case has these times."
    )
    travel_by_zone: list[Duration] = Field(default_factory=list)
    policy_results: list[Count] = Field(default_factory=list)
    human_actions: list[Count] = Field(default_factory=list)
    policy_checks: list[CheckCount] = Field(default_factory=list)
    cases_held: int = Field(default=0, ge=0)
    cases_changed_by_person: int = Field(default=0, ge=0)
    by_type: list[Count] = Field(default_factory=list)
    by_priority: list[Count] = Field(default_factory=list)
    by_zone: list[Count] = Field(default_factory=list)
    per_day: list[Count] = Field(default_factory=list, description="Key is the real UTC date.")
    units_now: list[UnitUse] = Field(default_factory=list)
    fairness: list[ZoneFairness] = Field(default_factory=list)
    fairness_minimum: int = 30


class ChainRow(_Model):
    """`after_break`: an earlier record is broken, so this one cannot be proven. `result` is null
    when the role that asked may not run the check (no `verify` permission): nothing was checked."""

    position: int = Field(ge=1)
    entry: AuditEntry | None = Field(
        default=None, description="Null when the stored record can no longer be read."
    )
    entry_id: str | None = Field(default=None, description="Null when the stored id is missing.")
    result: Literal["ok", "broken", "after_break"] | None


class ChainResponse(_Model):
    """`ok`, `broken_at` and `checked_at` are null when the role that asked has no `verify`
    permission: the check did not run, and the rows carry no `result`."""

    ok: bool | None
    entry_count: int = Field(ge=0)
    broken_at: int | None = None
    checked_at: datetime | None
    rows: list[ChainRow] = Field(default_factory=list, description="Newest first.")
    total: int = Field(ge=0)
    newest_seen_missing: bool = Field(
        default=False,
        description="True when the newest audit hash that the history has seen is not in the audit "
        "file: records were removed from the end, or the file was replaced. `ok` only covers the "
        "records that are there.",
    )


class CopyTestRequest(_Model):
    position: int | None = Field(
        default=None, ge=1, description="Record to change in the copy. Default: the middle one."
    )


class CopyTestResponse(_Model):
    """Result of a test on a copy in memory. The stored records are only read."""

    changed_position: int
    changed_entry_id: str
    changed_field: str
    original_value: str
    changed_value: str
    detected: bool
    broken_at: int | None = None
    entry_count: int
    real_chain_ok: bool


class HealthCheck(_Model):
    name: str
    ok: bool
    detail: str


class HealthResponse(_Model):
    status: Literal["ok", "degraded"]
    checked_at: datetime
    uptime_s: float = Field(ge=0)
    checks: list[HealthCheck]
