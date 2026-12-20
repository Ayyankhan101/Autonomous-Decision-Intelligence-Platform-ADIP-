"""State-changing operations are serialized (engine.lock).

FastAPI runs sync handlers on a thread pool and the feed daemon appends events from its own
thread. Unserialized, those interleave in process_pending/_counter/the resource pool and
produce duplicate decision ids or a double-allocated unit. These tests assert the contract
deterministically (no reliance on hitting a rare race).
"""
from __future__ import annotations

import threading
import time
from datetime import UTC, datetime

from jevcity.schemas import EventEnvelope, IncidentType, Location, ReportedAttributes, Zone

from jevcity.feeds import FeedManager


def _start(client) -> None:
    assert client.post(
        "/api/simulation/start", json={"session_seed": 1, "scenario_seed": 1}
    ).status_code == 200


def test_mutating_requests_never_overlap(client, engine, monkeypatch):
    """Concurrent injects: process_pending must never run in two threads at once."""
    _start(client)
    real = engine.process_pending
    state = {"now": 0, "max": 0}
    guard = threading.Lock()

    def slow_process_pending():
        with guard:
            state["now"] += 1
            state["max"] = max(state["max"], state["now"])
        time.sleep(0.02)  # widen the window an unserialized server would race in
        try:
            return real()
        finally:
            with guard:
                state["now"] -= 1

    monkeypatch.setattr(engine, "process_pending", slow_process_pending)

    statuses: list[int] = []

    def inject(zone: str) -> None:
        r = client.post(
            "/api/simulation/incident",
            json={"incident_type": "accident", "zone": zone, "severity": "moderate"},
        )
        statuses.append(r.status_code)

    threads = [
        threading.Thread(target=inject, args=(z,))
        for z in ("east", "west", "north", "south", "central", "east")
    ]
    for t in threads:
        t.start()
    for t in threads:
        t.join()

    assert statuses == [200] * 6
    assert state["max"] == 1  # serialized
    ids = [d.decision_id for d in engine.decision_history]
    assert len(ids) == len(set(ids)) == 6


def _event():
    now = datetime.now(UTC)
    return EventEnvelope(event_id="evt-1", incident_id="inc-1", source_id="fixture",
                         incident_type=IncidentType.ACCIDENT, simulated_time=now,
                         ingest_time=now, location=Location(zone=Zone.NORTH, lat=34.01,
                         lon=71.57, road_segment_id="fixture"),
                         reported_attributes=ReportedAttributes())


class _FakePoller:
    name = "fake"

    def poll(self):
        return [_event()]


class _Target:
    def __init__(self, lock) -> None:
        self.raw_events: list[dict] = []
        self.lock = lock
        self.held_during_append: list[bool] = []

    def append_replay(self, _event) -> None:
        self.raw_events.append(_event.model_dump(mode="json"))
        self.held_during_append.append(self.lock._is_owned())  # RLock: owned by this thread


def test_feed_daemon_holds_engine_lock_while_appending(engine):
    target = _Target(engine.lock)
    mgr = FeedManager([_FakePoller()], target, lock=engine.lock)
    assert mgr.poll_once() == (1, 0)
    assert target.held_during_append == [True]
    assert not engine.lock._is_owned()  # released afterwards: polling never blocks the API


def test_feed_manager_without_lock_still_appends():
    target = _Target(threading.RLock())
    mgr = FeedManager([_FakePoller()], target)
    assert mgr.poll_once() == (1, 0)
    assert target.held_during_append == [False]  # no lock supplied: legacy behaviour
