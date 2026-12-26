"""Educational execution, independent of evaluation, policy and audit storage.

All writes happen under JevCityEngine.lock. The only clock is SimulationState.clock.
"""

from __future__ import annotations

import math
from bisect import bisect_right
from collections import deque
from dataclasses import dataclass
from datetime import datetime
from itertools import accumulate, pairwise

from jevcity.schemas import IncidentLifecycle, ResourceType

from jevcity.geo import ZONE_CENTROIDS
from .roads import Point, Roads, coordinates, network, project

DURATIONS = {"fire": 45, "accident": 30, "flood": 60, "traffic_spike": 25}
TRANSITIONS = {
    "assigned": {"dispatched", "route_unavailable"},
    "dispatched": {"travelling"},
    "travelling": {"arrived"},
    "arrived": {"responding"},
    "responding": {"resolved"},
    "resolved": {"returning"},
    "returning": {"released"},
    "route_unavailable": set(),
    "released": set(),
    "cancelled": set(),
}

# Phases a hold can interrupt and a person can continue: the unit still works for the case.
ON_DUTY = ("assigned", "dispatched", "travelling", "arrived", "responding", "route_unavailable")


@dataclass
class Journey:
    resource_id: str
    incident_id: str
    decision_id: str
    station: Point
    path: tuple[Point, ...]
    since: datetime
    phase: str = "assigned"
    distance: float = 0.0
    stopped: str | None = None  # the phase a hold interrupted, while the unit stays reserved

    def __post_init__(self):
        self.set_path(self.path)

    def set_path(self, path):
        self.path = path
        self.distance = 0.0
        self.lengths = list(
            accumulate((math.dist(a, b) for a, b in pairwise(self.path)), initial=0.0)
        )

    @property
    def total(self):
        return self.lengths[-1]

    def position(self):
        if len(self.path) < 2:
            return coordinates(self.station), None
        idx = min(len(self.path) - 1, bisect_right(self.lengths, self.distance))
        x, z = self.path[idx - 1]
        dx, dz = self.path[idx][0] - x, self.path[idx][1] - z
        t = (self.distance - self.lengths[idx - 1]) / (self.lengths[idx] - self.lengths[idx - 1])
        return coordinates((x + dx * t, z + dz * t)), round(
            math.degrees(math.atan2(dx, -dz)) % 360, 2
        )


def policy_approved(record):
    """MODEL_DEGRADED covers two cases: Laya was missing and the rules decided (approved), or
    a model failed and the case waits for a person (not approved)."""
    return record.state == "AUTO_APPROVED" or (
        record.state == "MODEL_DEGRADED"
        and "R-MODEL-FAILURE-HOLD-01" not in record.matched_rules
    )


def approved(record, history):
    if record is None or record.dry_run:
        return False
    if record.state == "OVERRIDE_ACTIVE":
        # A priority edit cannot turn a previous escalation into authorization.
        for item in reversed(history):
            if item.incident_id != record.incident_id or item.dry_run:
                continue
            if item.state != "OVERRIDE_ACTIVE":
                return policy_approved(item)
            if not item.override or item.override.override_type != "CHANGE_PRIORITY":
                return bool(item.override and item.override.override_type == "ASSIGN_RESOURCES")
        return False
    return policy_approved(record)


class Execution:
    def __init__(self, engine, roads: Roads | None = None, *, durations=None, speed_mps=12):
        self.engine = engine
        self.roads = roads
        self.durations = {**DURATIONS, **(durations or {})}
        if not 0 < speed_mps <= 50 or any(
            not isinstance(t, int) or t < 1 for t in self.durations.values()
        ):
            raise ValueError("Invalid educational response settings")
        if self.durations.keys() != DURATIONS.keys():
            raise ValueError("Unknown response category")
        self.speed_mps = speed_mps
        self.session = 0
        self.reset()

    def reset(self):
        self.session += 1
        self.enabled = False
        self.speed = 4
        self.credit = 0
        self.events = deque(maxlen=1000)
        self.sequence = 0
        self.trips: dict[str, Journey] = {}
        self.stations = {}
        self.clock = self.engine.simulation.clock
        self.last = self.clock.now

    def enable(self, speed):
        if speed not in (1, 2, 4, 8, 16):
            raise ValueError("Unsupported speed")
        self.speed = speed
        if self.enabled:
            return
        if self.roads is None:
            self.roads = network()
        if not self.roads.graph:
            raise ValueError("Local road data unavailable")
        sim = self.engine.simulation
        for unit in sim.pool.all():
            center = project(*ZONE_CENTROIDS[unit.zone])
            # Synthetic station lots, staggered per category. No live GPS.
            shift = list(ResourceType).index(unit.type)
            desired = (center[0] - 330 - shift * 55, center[1] + 100 + shift * 80)
            node = self.roads.nearest(desired, 650)
            self.stations[unit.resource_id] = node or desired
        self.enabled = True
        self.last = self.clock.now
        self.sync()

    def change(self, j, phase):
        old = j.phase
        if phase == "assigned":
            if old != "assigned" and phase != j.stopped:
                raise ValueError("Invalid assignment")
        elif phase not in TRANSITIONS[old] and not (
            phase == "cancelled" and old not in ("released", "cancelled")
        ) and not (old == "cancelled" and phase == j.stopped):
            raise ValueError(f"Invalid transition {old} to {phase}")
        j.stopped = old if phase == "cancelled" and old in ON_DUTY else None
        j.phase = phase
        j.since = self.clock.now
        self.sequence += 1
        self.events.append(
            dict(
                sequence=self.sequence,
                time=j.since,
                resource_id=j.resource_id,
                incident_id=j.incident_id,
                decision_id=j.decision_id,
                phase=phase,
                previous=None if phase == "assigned" else old,
                position=j.position()[0],
            )
        )

    def _eligible(self, unit, inc, d):
        return (
            approved(d, self.engine.decision_history)
            and inc is not None
            and inc.lifecycle != "resolved"
            and inc.validation_status != "hard_rejected"
            and unit.status in ("assigned", "busy")
            and unit.assigned_incident_id == inc.incident_id
            and unit.resource_id in inc.assigned_resource_ids
            and unit.resource_id in d.assigned_resource_ids
        )

    def sync(self):
        """Reconcile committed decisions only, never sandbox records or proposals."""
        if not self.enabled:
            return
        sim = self.engine.simulation
        for unit in sim.pool.all():
            uid = unit.resource_id
            prior = self.trips.get(uid)
            inc = sim.incidents.get(unit.assigned_incident_id)
            d = self.engine._latest_decision(inc.incident_id) if inc else None
            valid = self._eligible(unit, inc, d)
            if prior and prior.phase not in ("cancelled", "released"):
                if (
                    prior.phase == "returning"
                    and unit.assigned_incident_id == prior.incident_id
                    and unit.status == "busy"
                ):
                    continue
                if valid and prior.incident_id == inc.incident_id:
                    prior.decision_id = d.decision_id
                    continue
                self.change(prior, "cancelled")
            if prior and unit.assigned_incident_id != prior.incident_id:
                prior.stopped = None  # given back meanwhile: the next trip starts at the station
            if not valid:
                continue
            if prior and prior.stopped and prior.incident_id == inc.incident_id:
                prior.decision_id = d.decision_id
                self.change(prior, prior.stopped)  # a person confirmed it: go on from there
                continue
            station = self.stations[uid]
            path = ()
            if station in self.roads.graph and inc.lat is not None and inc.lon is not None:
                target = self.roads.nearest(project(inc.lat, inc.lon), 350, station)
                if target is not None:
                    path = self.roads.path(station, target)
            trip = Journey(uid, inc.incident_id, d.decision_id, station, path, self.clock.now)
            self.trips[uid] = trip
            self.change(trip, "assigned")
            if not path:
                self.change(trip, "route_unavailable")
        if sim.running and self.clock.now > self.last:
            self._progress()

    def tick(self, seconds=1):
        if not self.enabled or not self.engine.simulation.running:
            return
        self.sync()
        for _ in range(seconds):
            self.clock.tick()
            self._progress()

    def pulse(self):
        # Quarter-second scheduler. Fractional credit never advances a paused run.
        if self.enabled and self.engine.simulation.running:
            self.credit += self.speed
            ticks, self.credit = divmod(self.credit, 4)
            if ticks:
                self.tick(ticks)

    def _progress(self):
        now = self.clock.now
        dt = (now - self.last).total_seconds()
        self.last = now
        sim = self.engine.simulation
        for uid, j in self.trips.items():
            if j.since >= now:
                continue
            if j.phase == "assigned":
                self.change(j, "dispatched")
            elif j.phase == "dispatched":
                self.change(j, "travelling")
            elif j.phase in ("travelling", "returning"):
                j.distance = min(j.total, j.distance + dt * self.speed_mps)
                if j.distance >= j.total:
                    if j.phase == "returning":
                        sim.pool.release(uid)
                        self.change(j, "released")
                    else:
                        sim.pool.set_busy(uid)
                        self.change(j, "arrived")
            elif j.phase == "arrived":
                self.change(j, "responding")
                sim.incidents[j.incident_id].lifecycle = IncidentLifecycle.ACTIVE
        # No partial success: every currently assigned unit must complete service.
        for iid in sorted({j.incident_id for j in self.trips.values() if j.phase == "responding"}):
            inc = sim.incidents[iid]
            team = [self.trips.get(uid) for uid in inc.assigned_resource_ids]
            if not team or not all(
                j
                and j.incident_id == iid
                and j.phase == "responding"
                and (now - j.since).total_seconds() >= self.durations[inc.incident_type]
                for j in team
            ):
                continue
            self.engine.audit_event(
                action="INCIDENT_RESOLVED",
                reason="Work at the scene finished; units on the way back: "
                + ", ".join(inc.assigned_resource_ids),
                before_state=inc.lifecycle.value,
                after_state=IncidentLifecycle.RESOLVED.value,
                incident_id=iid,
                decision_id=team[0].decision_id,
            )
            inc.lifecycle = IncidentLifecycle.RESOLVED
            inc.latest_simulated = now
            inc.assigned_resource_ids = []
            for j in team:
                self.change(j, "resolved")
                j.set_path(j.path[::-1])
                self.change(j, "returning")

    def snapshot(self):
        units = []
        for uid, station in self.stations.items():
            resource = self.engine.simulation.pool.get(uid)
            j = self.trips.get(uid)
            moving = j and j.phase in ("travelling", "returning")
            pos, heading = j.position() if j else (coordinates(station), None)
            route = j.path if j and j.phase not in ("cancelled", "released") else ()
            left = max(0, j.total - j.distance) if route else None
            units.append(
                dict(
                    resource_id=uid,
                    category=resource.type,
                    station=coordinates(station),
                    position=pos,
                    heading=heading,
                    speed_mps=self.speed_mps if moving else 0,
                    incident_id=j.incident_id if j else None,
                    decision_id=j.decision_id if j else None,
                    phase=j.phase if j else resource.status,
                    route=[coordinates(p) for p in route],
                    destination=coordinates(route[-1]) if route else None,
                    progress=j.distance / j.total if route and j.total else None,
                    remaining_m=round(left, 1) if route else None,
                    eta_s=math.ceil(left / self.speed_mps) if moving else None,
                )
            )
        return dict(
            session=self.session,
            enabled=self.enabled,
            speed=self.speed,
            updated_at=self.clock.now,
            speed_mps=self.speed_mps,
            response_seconds=self.durations,
            units=units,
            events=list(self.events),
        )
