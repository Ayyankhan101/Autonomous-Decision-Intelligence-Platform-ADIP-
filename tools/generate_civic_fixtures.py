from __future__ import annotations

import json
from itertools import combinations
from pathlib import Path

from jevcity.audit.log import AuditLog
from jevcity.decision_engine.engine import JevCityEngine
from jevcity.schemas import IncidentType, ResourceType, SeverityHint, Zone
from jevcity.simulation.seeds import SeedConfig
from jevcity.simulation.state import SimulationState

FLEET = [
    ("A-01", ResourceType.AMBULANCE, Zone.CENTRAL, 0.8, 34.009, 71.567, "Cantonment fixture base"),
    ("A-02", ResourceType.AMBULANCE, Zone.CENTRAL, 0.6, 34.012, 71.572, "Central reserve fixture base"),
    ("F-01", ResourceType.FIRE_TRUCK, Zone.CENTRAL, 0.7, 34.008, 71.567, "Central fire fixture base"),
    ("W-01", ResourceType.FLOOD_RESPONSE_UNIT, Zone.EAST, 0.5, 34.015, 71.601, "East flood fixture base"),
    ("T-01", ResourceType.TRAFFIC_MANAGEMENT_UNIT, Zone.CENTRAL, 0.5, 34.009, 71.573, "Central traffic fixture base"),
    ("P-01", ResourceType.POLICE_UNIT, Zone.CENTRAL, 0.5, 34.012, 71.579, "Central police fixture base"),
]

SCENARIOS = [
    ("accident", "Road accident", "Grand Trunk Road", "accident", "central", "severe", 34.01221, 71.58579,
     "Four vehicles collided. Two lanes are blocked and three injuries were reported."),
    ("fire", "Structure fire", "Cantonment", "fire", "central", "severe", 34.01042, 71.58537,
     "A structure fire was reported near the Cantonment. One lane is blocked."),
    ("conflict", "Conflicting reports", "Central and east Peshawar", "accident", "central", "moderate", 34.01221, 71.58579,
     "A caller reported a collision on Grand Trunk Road. A second caller placed it in a different zone."),
    ("flood", "Urban flooding", "East Peshawar", "flood", "east", "severe", 34.019, 71.613,
     "Standing water was reported across two lanes."),
    ("traffic", "Traffic congestion", "University Road", "traffic_spike", "central", "moderate", 34.005, 71.551,
     "Traffic has backed up around a blocked lane."),
    ("exhausted", "Ambulances unavailable", "Grand Trunk Road", "accident", "central", "severe", 34.01221, 71.58579,
     "Two lanes are blocked after a collision. Both fixture ambulances are offline."),
]


def capture(scenario, offline=()):
    key, _, _, kind, zone, severity, lat, lon, note = scenario
    sim = SimulationState(SeedConfig(42, 7), fleet=[unit[:4] for unit in FLEET])
    for unit_id in offline:
        sim.pool.take_offline(unit_id)
    fleet = [
        {**unit.model_dump(mode="json"), "lat": lat, "lon": lon, "base": base}
        for unit, (_, _, _, _, lat, lon, base) in zip(sim.pool.all(), FLEET, strict=True)
    ]
    sim.inject_incident(
        IncidentType(kind), Zone(zone), SeverityHint(severity),
        source_id="sensor-auto-01", notes=note, lat=lat, lon=lon,
    )
    if key == "conflict":
        first = sim.events[0]
        sim.clock.tick()
        second = sim.generator.second_report(first, when=sim.clock.now, source_id="sensor-inject-01")
        second.location = second.location.model_copy(
            update={"zone": Zone.EAST, "lat": 34.024, "lon": 71.612, "road_segment_id": "east-fixture"}
        )
        sim.append_replay(second)

    engine = JevCityEngine(sim, audit=AuditLog(":memory:"))
    decision = engine.process_pending()[0].model_dump(mode="json")
    if decision["laya"]:
        decision["laya"].pop("latency_ms")
    reports = [
        {
            "id": event.event_id,
            "source": event.source_id,
            "time": event.simulated_time.isoformat(),
            "zone": event.location.zone,
            "lat": event.location.lat,
            "lon": event.location.lon,
            "note": note if index == 0 else "The second report places the collision in east Peshawar.",
            "validation": engine.validation_by_event[event.event_id].validation_status,
        }
        for index, event in enumerate(sim.events)
    ]
    return fleet, reports, decision


def main():
    fixtures = []
    for scenario in SCENARIOS:
        key, title, place, *_ = scenario
        fleet, reports, decision = capture(scenario, ("A-01", "A-02") if key == "exhausted" else ())
        previews = {}
        candidates = [
            u["resource_id"] for u in fleet
            if u["type"] in decision["recommended_resources"] and u["status"] == "available"
        ]
        for size in range(1, len(candidates) + 1):
            for unavailable in combinations(sorted(candidates), size):
                previews[",".join(unavailable)] = capture(scenario, unavailable)[2]
        fixtures.append(dict(id=key, title=title, place=place, reports=reports,
                             fleet=fleet, decision=decision, previews=previews))
    target = Path(__file__).resolve().parents[1] / "dashboard/src/data/civicFixtures.ts"
    declaration = "import type { Scenario } from '../civic/replay';\n\nexport const scenarios: Scenario[] = "
    target.write_text(declaration + json.dumps(fixtures, indent=2) + ";\n", encoding="utf-8")
    for fixture in fixtures:
        d = fixture["decision"]
        print(fixture["id"], d["priority"], d["state"], d["assigned_resource_ids"], d["reasons"])


if __name__ == "__main__":
    main()
