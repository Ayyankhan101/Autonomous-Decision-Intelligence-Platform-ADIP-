"""Incident ids continue after a restart on a durable audit DB, as decision ids already do.

Before: a restarted server on the same audit file issued inc-00001 again while the audit chain
already held inc-00001, so one id named two incidents. The counter is now seeded from the audit
(AuditLog.max_incident_seq), and stays monotonic across start/reset like the decision counter
(JevCityEngine.reset_session) so a dashboard Start or Reset cannot bring the old ids back.
"""
from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from jevcity.api.app import build_engine, create_app
from jevcity.audit.log import AuditLog
from jevcity.schemas import IncidentType, SeverityHint, Zone

SEEDS = {"session_seed": 42, "scenario_seed": 7}


def _inject(engine, n: int) -> list[str]:
    """n incidents through the live path, so each one lands in the audit as DECISION_EMITTED."""
    ids = []
    for _ in range(n):
        ids.append(
            engine.simulation.inject_incident(
                IncidentType.ACCIDENT, Zone.NORTH, SeverityHint.SEVERE
            )
        )
        engine.process_pending()
    return ids


def test_max_incident_seq_reads_the_highest_audited_incident_number(tmp_path):
    log = AuditLog(tmp_path / "a.db")
    assert log.max_incident_seq() == 0
    for incident_id in ("inc-00007", "inc-00003", None, "rec-99999", "inc-live-x"):
        log.append(actor="system", action="DECISION_EMITTED", incident_id=incident_id)
    assert log.max_incident_seq() == 7
    assert log.max_incident_seq(prefix="rec-") == 99999
    log.close()


def test_second_engine_on_the_same_file_continues_incident_numbering(tmp_path):
    db = str(tmp_path / "ids.db")
    first = build_engine(audit_path=db)
    assert _inject(first, 3) == ["inc-00001", "inc-00002", "inc-00003"]
    first.audit.close()

    second = build_engine(audit_path=db)
    try:
        assert _inject(second, 1) == ["inc-00004"]
        assert second.audit.chain_report()["ok"] is True
    finally:
        second.audit.close()


def test_in_memory_audit_still_starts_at_one():
    engine = build_engine(audit_path=":memory:")
    try:
        assert _inject(engine, 2) == ["inc-00001", "inc-00002"]
    finally:
        engine.audit.close()


def test_restart_then_dashboard_start_does_not_bring_old_ids_back(tmp_path):
    """The real flow: restart, operator clicks Start (or Reset), injects an incident."""
    db = str(tmp_path / "flow.db")
    first = build_engine(audit_path=db)
    _inject(first, 3)
    first.audit.close()

    for route in ("/api/simulation/start", "/api/simulation/reset"):
        engine = build_engine(audit_path=db)
        try:
            with TestClient(create_app(engine)) as client:
                assert client.post(route, json=SEEDS).status_code == 200
                body = client.post(
                    "/api/simulation/incident", json={"incident_type": "fire", "zone": "north"}
                ).json()
                assert int(body["incident_id"].removeprefix("inc-")) >= 4, route
        finally:
            engine.audit.close()


def test_ids_stay_monotonic_across_an_in_process_reset():
    engine = build_engine(audit_path=":memory:")
    try:
        assert _inject(engine, 2) == ["inc-00001", "inc-00002"]
        engine.simulation.reset()
        engine.reset_session()
        assert _inject(engine, 1) == ["inc-00003"]
        engine.simulation.start(1, 1)
        engine.reset_session()
        assert _inject(engine, 1) == ["inc-00004"]
    finally:
        engine.audit.close()


def test_reset_without_incidents_keeps_numbering_at_one():
    engine = build_engine(audit_path=":memory:")
    try:
        engine.simulation.reset()
        engine.reset_session()
        engine.simulation.start(42, 7)
        assert _inject(engine, 1) == ["inc-00001"]
    finally:
        engine.audit.close()


def test_what_if_does_not_consume_incident_numbers(tmp_path):
    engine = build_engine(audit_path=":memory:")
    try:
        _inject(engine, 1)
        client = TestClient(create_app(engine))
        client.post("/api/what-if/run", json={"scenario": "second_emergency"})
        assert _inject(engine, 1) == ["inc-00002"]
    finally:
        engine.audit.close()


@pytest.mark.parametrize("count", [1, 12])
def test_restart_after_many_incidents(tmp_path, count):
    db = str(tmp_path / "many.db")
    first = build_engine(audit_path=db)
    _inject(first, count)
    first.audit.close()
    second = build_engine(audit_path=db)
    try:
        assert _inject(second, 1) == [f"inc-{count + 1:05d}"]
    finally:
        second.audit.close()


# --- a replay audits its recording's fixed ids; the next session must not reuse them ---------


def _audited_incident_ids(client) -> set[str]:
    entries = client.get("/api/audit?limit=1000").json()["entries"]
    return {e["incident_id"] for e in entries if e["incident_id"]}


@pytest.mark.parametrize("route", ["/api/simulation/reset", "/api/simulation/start"])
def test_new_incident_after_replay_and_restart_does_not_reuse_a_replayed_id(engine, route):
    """Replay writes inc-00001..inc-00008 to the audit but never moves the generator's counter,
    so a reset took its id floor from a counter at 0 and handed out inc-00001 a second time."""
    with TestClient(create_app(engine)) as client:
        started = client.post(
            "/api/simulation/start", json={**SEEDS, "recording": "sim-session-v1.jsonl"}
        )
        assert started.status_code == 200
        replayed = _audited_incident_ids(client)
        assert replayed == {f"inc-{n:05d}" for n in range(1, 9)}

        assert client.post(route, json=SEEDS).status_code == 200
        body = client.post(
            "/api/simulation/incident", json={"incident_type": "fire", "zone": "north"}
        ).json()

        assert body["incident_id"] not in replayed
        assert int(body["incident_id"].removeprefix("inc-")) == 9
        assert engine.audit.max_incident_seq() == 9
