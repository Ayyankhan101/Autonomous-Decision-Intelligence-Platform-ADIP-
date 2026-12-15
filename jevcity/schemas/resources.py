"""Resource and incident state model (plan §5.7). Frozen contract."""
from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from .enums import (
    IncidentLifecycle,
    IncidentType,
    ResourceType,
    ResourceStatus,
    SeverityHint,
    ValidationStatus,
    Zone,
)
from .vision_api import VisionAttachment


class Resource(BaseModel):
    model_config = ConfigDict(extra="forbid")

    resource_id: str
    type: ResourceType
    zone: Zone
    status: ResourceStatus = ResourceStatus.AVAILABLE
    assigned_incident_id: str | None = None
    lat: float | None = Field(
        default=None, ge=-90, le=90,
        description="Live-mode station latitude (workstream B2); None in mock mode.",
    )
    lon: float | None = Field(
        default=None, ge=-180, le=180,
        description="Live-mode station longitude (workstream B2); None in mock mode.",
    )
    eco_score: float = Field(
        default=0.0,
        ge=0.0,
        le=1.0,
        description="Eco-optimisation fitness (1 = electric/zero-emission response "
        "vehicle, 0 = highest-emission). Used only when the policy position is ECO.",
    )


class IncidentProvenance(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kind: Literal["external_inference", "recorded", "simulation"]
    source_id: str
    report_id: str
    observed_at: datetime | None = None
    retrieved_at: datetime | None = None


class IncidentRecord(BaseModel):
    model_config = ConfigDict(extra="forbid")

    incident_id: str
    incident_type: IncidentType
    zone: Zone
    lifecycle: IncidentLifecycle = IncidentLifecycle.DETECTED
    validation_status: ValidationStatus = ValidationStatus.VALID
    first_seen_simulated: datetime
    latest_simulated: datetime
    source_ids: list[str] = Field(default_factory=list)
    report_count: int = Field(default=0, ge=0)
    provenance: IncidentProvenance | None = Field(
        default=None, description="Origin of the first registered report."
    )
    assigned_resource_ids: list[str] = Field(default_factory=list)
    severity_hint: SeverityHint | None = Field(
        default=None,
        description="Severity hint carried from the first registered report "
        "(used by vision soft-flag comparison; display/audit only).",
    )
    notes: str | None = Field(
        default=None,
        max_length=500,
        description="Free-text notes carried from the originating report "
        "(display-only; never enters the Laya state, Invariant 16).",
    )
    vision: VisionAttachment | None = Field(
        default=None,
        description="Vision evidence attached post-decision (display + soft "
        "flags only; never writes severity).",
    )
    lat: float | None = Field(
        default=None, ge=-90, le=90,
        description="Incident latitude (workstream B2): real coords from live "
        "feeds, zone-centroid jitter in mock mode.",
    )
    lon: float | None = Field(
        default=None, ge=-180, le=180,
        description="Incident longitude (workstream B2): real coords from live "
        "feeds, zone-centroid jitter in mock mode.",
    )
