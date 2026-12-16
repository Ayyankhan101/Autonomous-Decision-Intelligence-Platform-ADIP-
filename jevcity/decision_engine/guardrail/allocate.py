"""Greedy resource allocation (plan §5.7): priority/confidence/impact already decided;
allocator picks best available — and admits contention instead of pretending it succeeded.

Policy position (enhancement 2): RESPONSE_TIME (and EQUITY, whose lever is priority)
keep the baseline local-first pick; ECO picks the candidate with the highest eco_score.
"""
from __future__ import annotations

from dataclasses import dataclass, field

from jevcity.schemas import (
    IncidentType,
    PolicyPosition,
    Priority,
    Resource,
    ResourceStatus,
    ResourceType,
    UnitAssessment,
    UnitReasonCode,
    UnitReview,
    Zone,
)
from jevcity.simulation.resource_pool import ResourcePool


FALLBACK_RESOURCE: dict[IncidentType, list[ResourceType]] = {
    IncidentType.ACCIDENT: [ResourceType.AMBULANCE, ResourceType.POLICE_UNIT],
    IncidentType.FIRE: [ResourceType.FIRE_TRUCK, ResourceType.AMBULANCE],
    IncidentType.FLOOD: [ResourceType.FLOOD_RESPONSE_UNIT, ResourceType.POLICE_UNIT],
    IncidentType.TRAFFIC_SPIKE: [ResourceType.TRAFFIC_MANAGEMENT_UNIT, ResourceType.POLICE_UNIT],
}


@dataclass
class AllocationResult:
    assigned_ids: list[str] = field(default_factory=list)
    available_ids: list[str] = field(default_factory=list)
    contention: bool = False
    requested_types: list[ResourceType] = field(default_factory=list)
    review: UnitReview | None = None


def _verdict(
    unit: Resource,
    pick: Resource | None,
    zone: Zone,
    eco: bool,
    low: bool,
) -> tuple[UnitReasonCode, str]:
    """Why one unit was or was not dispatched; must mirror the selection below."""
    if unit.status != ResourceStatus.AVAILABLE:
        incident = unit.assigned_incident_id
        if unit.status == ResourceStatus.ASSIGNED:
            return "assigned", f"Not available: already assigned to {incident}."
        if unit.status == ResourceStatus.BUSY:
            detail = f" with {incident}" if incident else ""
            return "busy", f"Not available: busy{detail}."
        return "offline", "Not available: offline."
    if low:
        return "low_priority", "Free, but policy dispatches no unit for LOW priority."
    # A dispatch always exists here: a free unit of a requested type guarantees a pick.
    assert pick is not None
    if unit.type != pick.type:
        return "type_not_needed", f"Not needed: {pick.resource_id} already covers the request."
    if unit.resource_id == pick.resource_id:
        if eco:
            return "selected_eco", "Selected: highest eco score among free units."
        if unit.zone == zone:
            return "selected_same_zone", "Selected: free unit in the incident's zone."
        return (
            "selected_no_same_zone",
            "Selected: no free unit in the incident's zone, so the lowest unit ID.",
        )
    if eco and unit.eco_score < pick.eco_score:
        return "lower_eco", f"Not selected: lower eco score than {pick.resource_id}."
    if not eco and unit.zone != zone and pick.zone == zone:
        return "other_zone", "Not selected: a free unit in the incident's zone is preferred."
    return "higher_id", f"Not selected: tie broken by unit ID, {pick.resource_id} is lower."


def _review(
    pool: ResourcePool,
    types: list[ResourceType],
    *,
    pick: Resource | None,
    zone: Zone,
    eco: bool,
    low: bool = False,
) -> UnitReview:
    """Snapshot the requested units. Call before assigning, so statuses are as seen."""
    units = []
    for unit in sorted(
        (u for u in pool.all() if u.type in types),
        key=lambda u: (types.index(u.type), u.resource_id),
    ):
        code, reason = _verdict(unit, pick, zone, eco, low)
        units.append(UnitAssessment(
            resource_id=unit.resource_id,
            type=unit.type,
            zone=unit.zone,
            status=unit.status,
            selected=code.startswith("selected"),
            reason_code=code,
            reason=reason,
        ))
    # A shortage is a type that was needed and had no free unit: with a dispatch,
    # only the types tried before the picked one; under LOW priority, none.
    if low:
        needed = []
    elif pick:
        needed = types[: types.index(pick.type)]
    else:
        needed = types
    return UnitReview(
        units=units,
        unavailable_types=[t for t in needed if not pool.available(t)],
    )


def allocate_for_incident(
    pool: ResourcePool,
    *,
    incident_id: str,
    zone,
    incident_type: IncidentType,
    priority: Priority,
    recommended: list[ResourceType],
    policy_position: PolicyPosition = PolicyPosition.RESPONSE_TIME,
) -> AllocationResult:
    types = recommended or FALLBACK_RESOURCE.get(incident_type, [])
    result = AllocationResult(requested_types=list(types))
    eco = policy_position == PolicyPosition.ECO
    result.available_ids = [
        r.resource_id
        for r in pool.available()
        if not types or r.type in types
    ]
    if priority == Priority.LOW:
        result.available_ids = [r.resource_id for r in pool.available()]
        result.review = _review(pool, types, pick=None, zone=zone, eco=eco, low=True)
        return result

    for wanted in types:
        candidates = [
            r
            for r in pool.available(wanted)
        ]
        if not candidates:
            continue
        if eco:
            # Eco-optimisation: electric-first among all candidate units.
            pick = sorted(candidates, key=lambda r: (-r.eco_score, r.resource_id))[0]
        else:
            same_zone = [r for r in candidates if r.zone == zone]
            pick = sorted(same_zone or candidates, key=lambda r: r.resource_id)[0]
        result.review = _review(pool, types, pick=pick, zone=zone, eco=eco)
        pool.assign(pick.resource_id, incident_id)
        result.assigned_ids.append(pick.resource_id)
        result.available_ids = [
            r.resource_id for r in pool.available() if not types or r.type in types
        ]
        return result

    result.contention = not result.assigned_ids
    result.review = _review(pool, types, pick=None, zone=zone, eco=eco)
    return result
