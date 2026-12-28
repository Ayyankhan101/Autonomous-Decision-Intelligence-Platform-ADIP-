"""The numbers of 28 December 2026 about simulated travel in the final report.

Run from the repository root: PYTHONPATH=. python submission/assets/road_trips.py
1. 200 trips: a random unit is sent to a random simulated report. Does it find a route?
2. The example of the report: a severe fire in the Central zone with the scripted Laya.
"""

import random
import sys
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from guardrail_experiment import build_engine  # noqa: E402

from jevcity.schemas import IncidentType, LayaMode, SeverityHint, Zone  # noqa: E402
from jevcity.simulation.execution import Execution  # noqa: E402
from jevcity.simulation.roads import project  # noqa: E402

engine = build_engine(mode=LayaMode.MOCK)
rng = random.Random(2026)
found = Counter()
for i in range(200):
    if i % 40 == 0:
        engine.simulation.start(2026 + i, 2026 + i)
        run = Execution(engine)
        run.enable(1)
    zone = list(Zone)[i % len(Zone)]
    ident = engine.simulation.inject_incident(
        rng.choice(list(IncidentType)), zone, SeverityHint.MODERATE, source_id=f"s{i}"
    )
    place = engine.simulation.incidents[ident]
    unit = rng.choice(engine.simulation.pool.all())
    way = run.roads.route(run.stations[unit.resource_id], project(place.lat, place.lon))
    found["own zone" if unit.zone == zone else "other zone", "route" if way else "no route"] += 1
sizes = Counter(run.roads.components.values())
print("road map:", len(run.roads.graph), "points in", len(sizes), "parts, the largest has", max(sizes.values()))
print("200 trips:", dict(found))

engine.simulation.start(42, 1)
run = Execution(engine)
run.enable(1)
engine.simulation.inject_incident(
    IncidentType.FIRE, Zone.CENTRAL, SeverityHint.SEVERE,
    lat=34.0102105, lon=71.5818, source_id="station-07",
)
decision = engine.process_pending()[-1]
run.sync()
trip = run.trips[decision.assigned_resource_ids[0]]
seconds = 0
while trip.phase != "arrived":
    run.tick(1)
    seconds += 1
print("example:", decision.state.value, decision.priority.value, decision.assigned_resource_ids,
      "overall confidence", decision.overall_confidence, "|", round(trip.total), "m, arrives after", seconds, "s")
print(decision.signals)
