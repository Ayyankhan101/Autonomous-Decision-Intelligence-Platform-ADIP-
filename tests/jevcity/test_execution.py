"""Exercise real mock-mode evaluations and the same execution clock as the scheduler."""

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
    assert all(b in run.roads.graph[a] for a, b in zip(j.path, j.path[1:], strict=False))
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
    assert engine.decision_history == history and engine.audit.entries() == audit
    with pytest.raises(ValueError):
        run.change(j, "arrived")


def test_unreachable(engine, run):
    report(engine, lat=0, lon=0)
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
