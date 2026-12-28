"""API request/response contracts (plan §5 endpoint list + dashboard polling payload)."""
from __future__ import annotations

from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from .audit import AuditEntry
from .decision import DecisionRecord, OverrideRecord
from .enums import (
    FeedMode,
    ImpactTier,
    IncidentLifecycle,
    IncidentType,
    InjectionMode,
    LayaMode,
    OverrideContextCode,
    OverrideReasonCode,
    OverrideType,
    PolicyPosition,
    Priority,
    ResourceType,
    SeverityHint,
    WhatIfScenario,
    Zone,
)
from .event import EventEnvelope
from .resources import IncidentRecord, Resource
from .validation import ValidationResult


class StatePayload(BaseModel):
    """GET /api/state — dashboard polls this every 1–2 s."""

    model_config = ConfigDict(extra="forbid")

    simulated_time: datetime
    running: bool
    session_seed: int
    scenario_seed: int
    incident_count: int = Field(ge=0)
    decision_count: int = Field(ge=0)
    open_incident_count: int = Field(ge=0)
    available_resources: dict[ResourceType, int]
    laya_mode: str
    last_laya_status: str | None = None
    laya_live_on: Literal["aws", "this computer"] = Field(
        default="this computer", description="Where the real Laya model runs in live mode.")
    vision_mode: str = "mock"
    feed_mode: FeedMode = FeedMode.MOCK
    policy_position: PolicyPosition = PolicyPosition.RESPONSE_TIME
    objective_weights: dict[str, float] = Field(default_factory=dict)
    audit_write_failed: bool = Field(
        default=False,
        description="True while the append-only audit log rejects writes; the dashboard "
        "shows a banner because the trail may be incomplete (phase-5 UI state).",
    )


class IncidentResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    incident: IncidentRecord
    validation: ValidationResult | None = None
    latest_decision: DecisionRecord | None = None
    reports: list[EventEnvelope] = Field(
        default_factory=list,
        description="Accepted reports, oldest first. The models and Laya read the first one.",
    )
    validations: list[ValidationResult] = Field(
        default_factory=list,
        description="One check result for each received report, also the rejected ones.",
    )


class DecisionListResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    decisions: list[DecisionRecord]


class IncidentListResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    incidents: list[IncidentRecord]


class ResourceListResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    resources: list[Resource]


class AuditListResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    entries: list[AuditEntry]


class DashboardPayload(BaseModel):
    """GET /api/dashboard — combined poll bundle (state + 4 slices)."""

    model_config = ConfigDict(extra="forbid")

    state: StatePayload
    incidents: IncidentListResponse
    decisions: DecisionListResponse
    resources: ResourceListResponse
    audit: AuditListResponse


class AuditVerifyResponse(BaseModel):
    """GET /api/audit/verify — live hash-chain recompute (demo-liveness pack)."""

    model_config = ConfigDict(extra="forbid")

    ok: bool
    entry_count: int = Field(ge=0)
    broken_at: int | None = Field(
        default=None,
        description="1-based position of the first bad entry; None when intact.",
    )


class LayaModeRequest(BaseModel):
    """POST /api/simulation/laya-mode — runtime mock|cache|live adapter switch."""

    model_config = ConfigDict(extra="forbid")

    mode: LayaMode


class LayaModeResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    previous_mode: LayaMode
    mode: LayaMode


class FeedStatus(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str
    ok: bool
    last_poll: datetime | None = None
    consecutive_failures: int = Field(default=0, ge=0)
    events_last_poll: int = Field(default=0, ge=0)
    total_events: int = Field(default=0, ge=0)
    detail: str | None = None


class WeatherSnapshot(BaseModel):
    model_config = ConfigDict(extra="forbid")

    temperature_c: float | None = None
    precipitation_mm: float | None = None
    wind_speed_kmh: float | None = None
    weather_code: int | None = None
    summary: str | None = None
    flood_risk: bool = False


class AirQualitySnapshot(BaseModel):
    """Modeled air quality (Open-Meteo, CAMS). Context only."""

    model_config = ConfigDict(extra="forbid")

    us_aqi: int = Field(ge=0, description="US Air Quality Index")
    pm2_5: float = Field(ge=0, description="µg/m³")
    pm10: float = Field(ge=0, description="µg/m³")
    summary: str


class RiverDay(BaseModel):
    """Modeled river discharge of one day (Open-Meteo). A forecast, not a flood report."""

    model_config = ConfigDict(extra="forbid")

    day: str
    discharge_m3s: float = Field(ge=0)


class FeedLocation(BaseModel):
    """Where a feed advisory happened, exactly as the source record states it. Filled only
    from the source's own coordinates or place name; never geocoded or guessed."""

    model_config = ConfigDict(extra="forbid")

    lat: float | None = Field(default=None, ge=-90, le=90)
    lon: float | None = Field(default=None, ge=-180, le=180)
    place: str | None = None


class FeedAdvisory(BaseModel):
    """Public feed advisory — context only, never an incident."""

    model_config = ConfigDict(extra="forbid")

    title: str
    incident_inferred: Literal[False] = Field(
        default=False,
        description="Always false: an advisory is context and never becomes an incident.",
    )
    location: FeedLocation | None = Field(
        default=None,
        description="Source-stated coordinates/place (USGS, GDACS); null when the source "
        "record carries none.",
    )
    url: str | None = None
    published: datetime | None = None
    source: str | None = None
    retrieved_at: datetime | None = None
    stale_at: datetime | None = Field(
        default=None, description="Age limit two polling cycles after retrieval. A failed poll marks data stale sooner."
    )
    stale: bool = False


class FeedsResponse(BaseModel):
    """GET /api/feeds — live-feed health (workstream B1)."""

    model_config = ConfigDict(extra="forbid")

    mode: FeedMode
    running: bool
    feeds: list[FeedStatus]
    weather: WeatherSnapshot | None = None
    air_quality: AirQualitySnapshot | None = None
    river: list[RiverDay] = Field(default_factory=list)
    advisories: list[FeedAdvisory] = Field(default_factory=list)


class FeedRefreshResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    events_ingested: int = Field(ge=0)
    feed_errors: int = Field(ge=0)


class SimulationStartRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    session_seed: int = 42
    scenario_seed: int = 7
    recording: str | None = Field(
        default=None,
        description="JSONL recording filename under datasets/jevcity/ (replay mode)",
    )
    speed: float = Field(default=1.0, gt=0, le=100, description="wall pacing multiplier")


class SimulationResetRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    session_seed: int = 42
    scenario_seed: int = 7


class SimulationIncidentRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    incident_type: IncidentType
    zone: Zone
    severity: SeverityHint = SeverityHint.MODERATE
    source_id: str = Field(default="sensor-auto-01", max_length=64)
    notes: str | None = Field(default=None, max_length=500)
    multi_report: bool = False
    lat: float | None = Field(
        default=None, ge=-90, le=90,
        description="Optional real coord (workstream B2); None = zone-centroid jitter.",
    )
    lon: float | None = Field(
        default=None, ge=-180, le=180,
        description="Optional real coord (workstream B2); None = zone-centroid jitter.",
    )


class SimulationBadDataRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    mode: InjectionMode
    target_incident_id: str | None = None


class SybilFloodRequest(BaseModel):
    """Enhancement 1: Sybil-style flood of fabricated reports from fake identities."""

    model_config = ConfigDict(extra="forbid")

    incident_type: IncidentType = IncidentType.ACCIDENT
    zone: Zone = Zone.EAST
    severity: SeverityHint = SeverityHint.SEVERE
    reports: int = Field(default=5, ge=2, le=10)


class SybilFloodResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    ok: bool = True
    incident_id: str
    fake_sources: list[str]
    decision_ids: list[str] = Field(default_factory=list)


class SecondEmergencyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    incident_type: IncidentType = IncidentType.FIRE
    zone: Zone = Zone.NORTH


class OverrideRequest(BaseModel):
    """Invariant 7: operator_id and reason are required (min_length=1).

    Enhancement 3 (hyper-explainable audit): when present, cited_clause names the policy
    clause the operator overrode (or a gap marker) and reason_code classifies the
    attribution. Both optional at the API for backward compatibility; the dashboard
    enforces selection before submit.

    Enhancement 4 (zero-trust override friction): the server classifies every override
    into an impact tier (LOW / HIGH / BREAK_GLASS). HIGH-tier overrides require
    impact_ack=true and a context_code; life-safety priority raises are BREAK_GLASS and
    require break_glass=true (flagged for post-event review). LOW-tier overrides need no
    extra fields.
    """

    model_config = ConfigDict(extra="forbid")

    # Trimmed like the close request below: the audit never records a blank actor or reason.
    operator_id: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)
    ]
    decision_id: str = Field(min_length=1)
    override_type: OverrideType
    # 1000, not the audit entry's 2000: the audit reason also carries the route/release
    # notes appended on top of this text, and an overlong reason must be a 422 for the
    # client, not a 503 "audit write failed".
    reason: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1000)
    ]
    new_priority: Priority | None = None
    cited_clause: str | None = Field(default=None, max_length=120)
    reason_code: OverrideReasonCode | None = None
    impact_ack: bool = False
    context_code: OverrideContextCode | None = None
    break_glass: bool = False


class ResolveIncidentRequest(BaseModel):
    """POST /api/incidents/{incident_id}/resolve — close an incident and free its units.

    Like an override, the operator and reason are required (Invariant 7) and audited."""

    model_config = ConfigDict(extra="forbid")

    # Trimmed before the length checks, so blank text (" ") is empty and 422s, and the audit
    # never records a blank actor or a padded reason.
    operator_id: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)
    ]
    reason: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1000)
    ] = Field(
        description="Audit reason; the released-unit note is appended to it (audit cap 2000).",
    )
    decision_id: str | None = Field(
        default=None,
        min_length=1,
        description="The decision on screen when the person closed the case. A 409 when the case "
        "has a newer one, or when a new run has given the incident id to another case.",
    )


class ResolveIncidentResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    incident_id: str
    lifecycle: Literal[IncidentLifecycle.RESOLVED] = IncidentLifecycle.RESOLVED
    released_resource_ids: list[str] = Field(
        default_factory=list, description="Units returned to the pool by this resolution."
    )


class ImpactPreviewRequest(BaseModel):
    """POST /api/overrides/impact — dry risk preview; never mutates state or audit."""

    model_config = ConfigDict(extra="forbid")

    decision_id: str
    override_type: OverrideType
    new_priority: Priority | None = None


class ImpactPreviewResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    decision_id: str
    tier: ImpactTier
    warning: str
    requires_ack: bool
    requires_context_code: bool
    requires_break_glass: bool
    projected: dict[str, str | int | bool] = Field(default_factory=dict)


class OverrideApplyResponse(BaseModel):
    """POST /api/overrides result: the new override decision's id plus its audit
    record. The override is an immutable NEW decision (previous id keeps its
    original record); clients need the new id to track the override chain."""

    model_config = ConfigDict(extra="forbid")

    decision_id: str
    override: OverrideRecord


class WhatIfRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    scenario: WhatIfScenario
    session_seed: int | None = None


class PolicyPositionRequest(BaseModel):
    """POST /api/policy/position — runtime three-position policy selector (E2)."""

    model_config = ConfigDict(extra="forbid")

    position: PolicyPosition
    reoptimise_active: bool = False


class PolicyPositionResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    previous_position: PolicyPosition
    position: PolicyPosition
    objective_weights: dict[str, float]
    affected_decisions: list[str] = Field(default_factory=list)
    reoptimised: int = Field(ge=0)


class SimulationActionResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    ok: bool = True
    incident_id: str | None = None
    decision_ids: list[str] = Field(default_factory=list)


class WhatIfResult(BaseModel):
    model_config = ConfigDict(extra="forbid")

    sandbox_id: str
    scenario: WhatIfScenario
    dry_run: bool = True
    laya_mode: str
    decision: DecisionRecord
    audit_written: bool = False
    live_state_mutated: bool = False
