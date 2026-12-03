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
    ResourceType,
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
    result.available_ids = [
        r.resource_id
        for r in pool.available()
        if not types or r.type in types
    ]
    if priority == Priority.LOW:
        result.available_ids = [r.resource_id for r in pool.available()]
        return result

    for wanted in types:
        candidates = [
            r
            for r in pool.available(wanted)
        ]
        if not candidates:
            continue
        if policy_position == PolicyPosition.ECO:
            # Eco-optimisation: electric-first among all candidate units.
            pick = sorted(candidates, key=lambda r: (-r.eco_score, r.resource_id))[0]
        else:
            same_zone = [r for r in candidates if r.zone == zone]
            pick = sorted(same_zone or candidates, key=lambda r: r.resource_id)[0]
        pool.assign(pick.resource_id, incident_id)
        result.assigned_ids.append(pick.resource_id)
        result.available_ids = [
            r.resource_id for r in pool.available() if not types or r.type in types
        ]
        return result

    result.contention = not result.assigned_ids
    return result
