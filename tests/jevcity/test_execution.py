"""Exercise real mock-mode evaluations and the same execution clock as the scheduler."""

import math
from copy import deepcopy
import pytest

from jevcity.schemas import IncidentType, Zone, SeverityHint, WhatIfRequest, InjectionMode
from jevcity.simulation.execution import Execution
from jevcity.api.app import build_engine


def report(engine, kind="fire", lat=34.007, lon=71.575):
    engine.simulation.inject_incident(
        IncidentType(kind), Zone.CENTRAL, SeverityHint.SEVERE, lat=lat, lon=lon
    )
    return engine.process_pending()[-1]


@pytest.fixture
def run(engine):
    engine.simulation.start(1, 1)
    run = Execution(engine)
    run.enable(4)
    return run


@pytest.mark.parametrize("category,unit", [("fire", "fire-03"), ("accident", "amb-05")])
def test_lifecycle(engine, run, category, unit):
    d = report(engine, category)
    history = deepcopy(engine.decision_history)
    audit = engine.audit.entries()
    assert unit in d.assigned_resource_ids
    run.tick(3)
    j = run.trips[unit]
    assert j.phase == "travelling" and j.distance == 12
    # every part of the way is a mapped road; the last part can end between two road points
    *way, end = j.path
    assert all(b in run.roads.graph[a] for a, b in zip(way, way[1:], strict=False))
    assert any(
        math.dist(way[-1], end) + math.dist(end, b) == pytest.approx(length, abs=1.5)
        for b, length in run.roads.graph[way[-1]].items()
    )
    sim = engine.simulation
    sim.pause()
    held = run.snapshot()
    run.tick(999)
    assert held == run.snapshot()
    sim.resume()
    run.enable(16)
    run.pulse()
    assert j.distance == 60
    inc = sim.incidents[d.incident_id]
    for _ in range(1000):
        if j.phase == "returning":
            break
        run.tick()
    assert j.phase == "returning" and inc.lifecycle == "resolved"
    assert sim.pool.get(unit).status == "busy"
    run.tick(1000)
    assert sim.pool.get(unit).status == "available"
    assert j.position()[0] == held["events"][0]["position"]
    assert [e["phase"] for e in run.events if e["resource_id"] == unit] == [
        "assigned",
        "dispatched",
        "travelling",
        "arrived",
        "responding",
        "resolved",
        "returning",
        "released",
    ]
    # the trip changes no decision; its end is one record, made by the system
    closed, *before = engine.audit.entries()
    assert engine.decision_history == history and before == audit
    assert (closed.action, closed.actor, closed.incident_id) == (
        "INCIDENT_RESOLVED", "system", d.incident_id)
    assert (closed.before_state, closed.after_state) == ("active", "resolved")
    assert unit in closed.reason
    with pytest.raises(ValueError):
        run.change(j, "arrived")


def test_unreachable(engine, run):
    # Inside the service area (so the location guardrail does not hold it) but more than 350 m from
    # the nearest road in the local street graph. Not (0, 0): that is held for human review.
    report(engine, lat=34.0, lon=71.68)
    run.tick(1000)
    assert run.trips["fire-03"].phase == "route_unavailable"
    assert engine.simulation.pool.get("fire-03").status == "assigned"


def test_compete(engine, run):
    a = report(engine)
    run.tick(5)
    b = report(engine)
    run.tick(5)
    assert a.incident_id != b.incident_id
    assert not set(a.assigned_resource_ids).intersection(b.assigned_resource_ids)
    assert run.trips["fire-03"].incident_id == a.incident_id
    assert engine.simulation.pool.get("fire-03").status == "assigned"


def test_offline(engine, run):
    engine.simulation.pool.take_offline("fire-03")
    report(engine)
    run.tick(5)
    assert "fire-03" not in run.trips


def test_conflict(engine, run):
    engine.simulation.inject_bad_data(InjectionMode("conflicting_reports"))
    d = engine.process_pending()[-1]
    assert d.state == "HOLD_FOR_HUMAN"
    run.tick(300)
    assert not run.events


@pytest.mark.parametrize("scenario", ["remove_one_ambulance", "second_emergency"])
def test_isolation(engine, run, scenario):
    report(engine)
    run.tick(8)
    sim = engine.simulation

    def snapshot():
        return deepcopy(
            (sim.incidents, sim.pool.all(), sim.clock.now, run.snapshot(), engine.decision_history)
        )

    before = snapshot()
    engine.run_what_if(WhatIfRequest(scenario=scenario))
    assert snapshot() == before


def test_api_reset_and_compatibility(client):
    url = "/api/dashboard?include_execution=true"
    assert "execution" not in client.get("/api/dashboard").json()
    assert client.post("/api/simulation/execution", json={"speed": 0}).status_code == 422
    client.post("/api/simulation/start", json={})
    assert client.post("/api/simulation/execution", json={"speed": 8}).status_code == 200
    client.post(
        "/api/simulation/incident",
        json={
            "zone": "central",
            "incident_type": "fire",
            "severity": "severe",
            "lat": 34.007,
            "lon": 71.575,
        },
    )
    client.post("/api/simulation/pause")
    first = client.get(url).json()
    assert first["execution"]["events"]
    assert first == client.get(url).json()
    client.post("/api/simulation/reset", json={})
    after = client.get(url).json()["execution"]
    assert after["session"] != first["execution"]["session"]
    assert not after["enabled"] and not after["events"] and not after["units"]


def test_escalation_stops_authority(client, engine, run):
    d = report(engine)
    run.tick(6)
    trip = run.trips["fire-03"]
    distance = trip.distance
    assert distance > 0
    response = client.post(
        "/api/overrides",
        json={
            "operator_id": "operator",
            "decision_id": d.decision_id,
            "override_type": "ESCALATE_TO_HUMAN",
            "reason": "A second source contradicts the report.",
        },
    )
    assert response.status_code == 200
    run.tick(1000)
    assert trip.phase == "cancelled" and trip.distance == distance
    assert all(e["phase"] != "arrived" for e in run.events)


def test_reproducible_ticks(engine, run):
    report(engine)
    run.tick(80)
    first = run.snapshot()
    # A session reset intentionally retains the durable audit decision counter.
    # Reproduce from identical initial conditions with a fresh in-memory engine.
    other = build_engine()
    try:
        other.simulation.start(1, 1)
        replay = Execution(other)
        replay.enable(4)
        report(other)
        for _ in range(80):
            replay.pulse()
        assert first == replay.snapshot()
    finally:
        other.audit.close()


def test_response_reset(engine, run):
    report(engine)
    for _ in range(500):
        run.tick()
        if run.trips["fire-03"].phase == "responding":
            break
    assert run.trips["fire-03"].phase == "responding"
    engine.simulation.start(1, 1)
    engine.reset_session()
    run.reset()
    run.enable(1)
    run.tick(200)
    assert not run.events and not run.trips
    assert engine.simulation.pool.get("fire-03").status == "available"


def test_invalid_config(engine):
    with pytest.raises(ValueError):
        Execution(engine, durations={"fire": 0})
    with pytest.raises(ValueError):
        Execution(engine, speed_mps=-1)


@pytest.fixture
def busy(engine):
    """The same run, on roads with simulated traffic."""
    engine.simulation.start(42, 1)
    run = Execution(engine, traffic=True)
    run.enable(4)
    return run


def shown(run, unit):
    return next(u for u in run.snapshot()["units"] if u["resource_id"] == unit)


def jam(engine):
    """A report of a traffic jam: the roads around it are full, so every trip there has a red part."""
    return report(engine, "traffic_spike").assigned_resource_ids[0]


def test_without_traffic_a_trip_has_one_way_and_free_roads(engine, run):
    unit = jam(engine)
    run.tick(3)
    trip = shown(run, unit)
    assert trip["alternatives"] == [] and set(trip["traffic"]) == {0}


def test_a_trip_takes_the_fastest_way_and_shows_the_others(engine, busy):
    unit = jam(engine)
    busy.tick(3)
    trip = shown(busy, unit)
    assert 1 <= len(trip["alternatives"]) <= 2
    for way in (trip, *trip["alternatives"]):
        assert len(way["traffic"]) == len(way["route"]) - 1
        assert set(way["traffic"]) <= {0, 1, 2}
        assert way["route"][0] == trip["station"] and way["route"][-1] == trip["destination"]
    times = [way["duration_s"] for way in (trip, *trip["alternatives"])]
    assert times == sorted(times)
    assert 2 in trip["traffic"]


def test_the_time_shown_is_the_time_the_trip_takes(engine, busy):
    unit = jam(engine)
    busy.tick(2)
    assert busy.trips[unit].phase == "travelling"
    start = shown(busy, unit)
    assert start["eta_s"] == start["duration_s"] > start["remaining_m"] / busy.speed_mps + 5
    ticks = 0
    while busy.trips[unit].phase == "travelling":
        busy.tick()
        ticks += 1
    assert ticks == start["eta_s"]


def test_a_unit_is_slower_where_the_traffic_is_heavy(engine, busy):
    unit = jam(engine)
    busy.tick(2)
    trip, speeds = busy.trips[unit], set()
    while trip.phase == "travelling":
        before, speed = trip.distance, shown(busy, unit)["speed_mps"]
        speeds.add(speed)
        busy.tick()
        assert 0 < trip.distance - before <= busy.speed_mps + 1e-6
    assert min(speeds) == pytest.approx(busy.speed_mps * 0.3)


def test_the_way_back_has_no_choice_and_the_jam_is_gone(engine, busy):
    unit = jam(engine)
    busy.tick(3)
    there = shown(busy, unit)
    for _ in range(2000):
        if busy.trips[unit].phase == "returning":
            break
        busy.tick()
    back = shown(busy, unit)
    assert back["phase"] == "returning" and back["alternatives"] == []
    assert back["route"] == there["route"][::-1]
    assert len(back["traffic"]) == len(there["traffic"])
    assert back["traffic"].count(2) < there["traffic"].count(2)
    assert back["duration_s"] < there["duration_s"]


def test_a_jam_that_nobody_confirmed_sends_no_unit_another_way(engine, busy):
    """A report that waits for a person can be false: it must not change where units drive."""
    engine.simulation.inject_incident(
        IncidentType.TRAFFIC_SPIKE, Zone.CENTRAL, SeverityHint.SEVERE, lat=34.007, lon=71.575
    )
    held = engine.process_pending()[-1]
    held.state = "HOLD_FOR_HUMAN"
    assert busy._jams() == []
    held.state = "AUTO_APPROVED"
    assert len(busy._jams()) == 1


def test_the_same_session_has_the_same_traffic_again(engine, busy):
    jam(engine)
    report(engine)
    busy.tick(40)
    first = busy.snapshot()
    assert any(any(unit["traffic"]) for unit in first["units"])
    other = build_engine()
    try:
        other.simulation.start(42, 1)
        again = Execution(other, traffic=True)
        again.enable(4)
        jam(other)
        report(other)
        again.tick(40)
        assert again.snapshot() == first
    finally:
        other.audit.close()


def test_the_app_runs_with_traffic(client):
    assert client.app.state.execution.traffic is True


def test_operator_resolve_cancels_the_journey_even_while_paused(client):
    """An operator closing an incident is authoritative. While the clock runs the next tick
    reconciles it, but a paused run never ticks, so the resolve route must reconcile itself or
    the dashboard keeps showing a vehicle travelling to an incident that is already closed."""
    url = "/api/dashboard?include_execution=true"
    client.post("/api/simulation/start", json={})
    assert client.post("/api/simulation/execution", json={"speed": 8}).status_code == 200
    reported = client.post(
        "/api/simulation/incident",
        json={
            "zone": "central",
            "incident_type": "fire",
            "severity": "severe",
            "lat": 34.007,
            "lon": 71.575,
        },
    ).json()
    incident_id = reported["incident_id"]
    client.post("/api/simulation/pause")

    before = client.get(url).json()["execution"]["units"]
    moving = [u for u in before if u["incident_id"] == incident_id]
    assert moving and all(u["phase"] not in ("cancelled", "released") for u in moving)
    unit_ids = [u["resource_id"] for u in moving]

    response = client.post(
        f"/api/incidents/{incident_id}/resolve",
        json={"operator_id": "operator", "reason": "Cleared by the crew on scene."},
    )
    assert response.status_code == 200
    assert sorted(response.json()["released_resource_ids"]) == sorted(unit_ids)

    after = client.get(url).json()
    by_id = {u["resource_id"]: u for u in after["execution"]["units"]}
    assert all(by_id[uid]["phase"] == "cancelled" for uid in unit_ids)
    assert all(by_id[uid]["route"] == [] for uid in unit_ids)
    pool = {r["resource_id"]: r["status"] for r in after["resources"]["resources"]}
    assert all(pool[uid] == "available" for uid in unit_ids)

    # Resuming the clock must not bring the closed incident or its vehicles back.
    client.post("/api/simulation/resume")
    client.post("/api/simulation/pause")
    later = client.get(url).json()
    assert next(i for i in later["incidents"]["incidents"] if i["incident_id"] == incident_id)[
        "lifecycle"
    ] == "resolved"
    assert all(u["phase"] == "cancelled" for u in later["execution"]["units"] if u["incident_id"] == incident_id)
