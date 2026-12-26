"""Greedy resource allocation (plan §5.7): priority/confidence/impact already decided;
allocator picks best available — and admits contention instead of pretending it succeeded.

Policy position (enhancement 2): RESPONSE_TIME (and EQUITY, whose lever is priority)
pick the shortest estimated road time when the engine supplies one, else local-first;
ECO picks the candidate with the highest eco_score. The router is never called here.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Literal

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


def operator_types(
    incident_type: IncidentType, recommended: list[ResourceType]
) -> tuple[list[ResourceType], str | None]:
    """Unit types for a dispatch, automatic or by an operator: Laya's when all of them suit
    the incident type, else the table's. Returns the types and, when Laya's were replaced, a
    note saying what Laya recommended and what the table used instead (None when Laya's types
    stand)."""
    table = FALLBACK_RESOURCE.get(incident_type, [])
    if not table or (recommended and all(t in table for t in recommended)):
        return list(recommended), None
    used = ", ".join(t.value for t in table)
    if not recommended:
        return list(table), (
            f"Laya recommended no unit type; policy table used {used} for "
            f"{incident_type.value}."
        )
    wanted = ", ".join(t.value for t in recommended)
    return list(table), (
        f"Laya recommended {wanted}, not suitable for {incident_type.value}; "
        f"policy table used {used}."
    )


@dataclass(frozen=True)
class TravelEstimate:
    """Estimated road seconds per unit ID, or why none could be made."""

    seconds: dict[str, float]
    position_source: Literal["simulation", "station_and_report"]
    fallback_reason: str | None = None


def _minutes(seconds: float) -> str:
    return f"{seconds / 60:.1f} min"


def _rank(
    candidates: list[Resource], zone: Zone, eco: bool, seconds: dict[str, float]
) -> tuple[Literal["road_time", "zone_then_id", "eco_score"], Resource]:
    """The ranking in force for these free units and the unit it puts first."""
    if eco:
        # Eco-optimisation: electric-first among all candidate units.
        return "eco_score", min(candidates, key=lambda r: (-r.eco_score, r.resource_id))
    if any(r.resource_id in seconds for r in candidates):
        return "road_time", min(candidates, key=lambda r: (
            r.resource_id not in seconds, seconds.get(r.resource_id, 0.0), r.resource_id
        ))
    return "zone_then_id", min(candidates, key=lambda r: (r.zone != zone, r.resource_id))


@dataclass
class AllocationResult:
    assigned_ids: list[str] = field(default_factory=list)
    available_ids: list[str] = field(default_factory=list)
    contention: bool = False
    tried: bool = True  # False when no unit was looked for (LOW priority, or units kept)
    requested_types: list[ResourceType] = field(default_factory=list)
    review: UnitReview | None = None


def _verdict(
    unit: Resource,
    pick: Resource | None,
    zone: Zone,
    ranking: str | None,
    low: bool,
    seconds: dict[str, float],
) -> tuple[UnitReasonCode, str]:
    """Why one unit was or was not dispatched, under the ranking `_rank` used."""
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
    if ranking == "road_time":
        mine, best = seconds.get(unit.resource_id), seconds[pick.resource_id]
        if unit.resource_id == pick.resource_id:
            return (
                "selected_fastest",
                f"Selected: shortest estimated road time, {_minutes(best)}.",
            )
        if mine is None:
            return (
                "no_route_estimate",
                f"Not selected: no road-time estimate, so ranked after {pick.resource_id}.",
            )
        if mine > best:
            return "slower", (
                f"Not selected: estimated {_minutes(mine)}, longer than "
                f"{pick.resource_id} at {_minutes(best)}."
            )
        return "higher_id", f"Not selected: tie broken by unit ID, {pick.resource_id} is lower."
    eco = ranking == "eco_score"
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
    ranking: Literal["road_time", "zone_then_id", "eco_score"] | None = None,
    travel: TravelEstimate | None = None,
    low: bool = False,
) -> UnitReview:
    """Snapshot the requested units. Call before assigning, so statuses are as seen."""
    by_road = ranking == "road_time"
    seconds = travel.seconds if travel and by_road else {}
    fallback_reason = None
    if ranking == "zone_then_id" and travel:
        fallback_reason = (
            travel.fallback_reason or "No free unit had a road-time estimate."
        )
    units = []
    for unit in sorted(
        (u for u in pool.all() if u.type in types),
        key=lambda u: (types.index(u.type), u.resource_id),
    ):
        code, reason = _verdict(unit, pick, zone, ranking, low, seconds)
        units.append(UnitAssessment(
            resource_id=unit.resource_id,
            type=unit.type,
            zone=unit.zone,
            status=unit.status,
            selected=code.startswith("selected"),
            reason_code=code,
            reason=reason,
            estimated_travel_s=(
                seconds.get(unit.resource_id)
                if unit.status == ResourceStatus.AVAILABLE else None
            ),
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
        ranking=ranking,
        position_source=travel.position_source if by_road else None,
        fallback_reason=fallback_reason,
    )


KEPT_REASON = "Kept: an earlier decision on this incident assigned it."


def keep_units(
    pool: ResourcePool, held: list[str], types: list[ResourceType]
) -> AllocationResult:
    """The units an earlier decision gave this incident stay with it and no other is sent."""
    units = [pool.get(rid) for rid in held]
    return AllocationResult(
        assigned_ids=list(held),
        available_ids=[
            r.resource_id for r in pool.available() if not types or r.type in types
        ],
        tried=False,
        requested_types=list(types),
        review=UnitReview(units=[
            UnitAssessment(
                resource_id=unit.resource_id, type=unit.type, zone=unit.zone,
                status=unit.status, selected=True, reason_code="assigned",
                reason=KEPT_REASON,
            )
            for unit in units if unit is not None
        ]),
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
    travel: TravelEstimate | None = None,
    operator_request: bool = False,
) -> AllocationResult:
    """`operator_request`: a human asked for this dispatch, so the rule that a LOW priority
    dispatches no unit does not apply."""
    types = recommended or FALLBACK_RESOURCE.get(incident_type, [])
    result = AllocationResult(requested_types=list(types))
    eco = policy_position == PolicyPosition.ECO
    result.available_ids = [
        r.resource_id
        for r in pool.available()
        if not types or r.type in types
    ]
    if priority == Priority.LOW and not operator_request:
        result.tried = False
        result.available_ids = [r.resource_id for r in pool.available()]
        result.review = _review(pool, types, pick=None, zone=zone, low=True)
        return result

    for wanted in types:
        candidates = pool.available(wanted)
        if not candidates:
            continue
        ranking, pick = _rank(candidates, zone, eco, travel.seconds if travel else {})
        result.review = _review(
            pool, types, pick=pick, zone=zone, ranking=ranking, travel=travel
        )
        pool.assign(pick.resource_id, incident_id)
        result.assigned_ids.append(pick.resource_id)
        result.available_ids = [
            r.resource_id for r in pool.available() if not types or r.type in types
        ]
        return result

    result.contention = not result.assigned_ids
    result.review = _review(pool, types, pick=None, zone=zone)
    return result
