"""What the audit record must still say when something goes wrong: records removed at the end, a
damaged row, a locked file, a write that failed, a new session, a restart."""
from __future__ import annotations

import sqlite3
from contextlib import contextmanager
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from jevcity.api.app import build_engine, create_app
from jevcity.audit.export import AuditExportError, export_jsonl
from jevcity.schemas import FeedMode, IncidentLifecycle, IncidentType, SeverityHint, Zone
from jevcity.simulation.replay import load_recording, stream


@contextmanager
def _app(path):
    engine = build_engine(audit_path=path)
    with TestClient(create_app(engine)) as client:
        yield client, engine
    engine.audit.close()


def _change(path, sql: str, *values) -> None:
    """Edit the file as a person with access to it can: without the append-only triggers."""
    with sqlite3.connect(path) as conn:
        conn.execute("DROP TRIGGER IF EXISTS audit_no_update")
        conn.execute("DROP TRIGGER IF EXISTS audit_no_delete")
        conn.execute(sql, values)
    conn.close()


DELETE_NEWEST = "DELETE FROM audit_log WHERE rowid = (SELECT MAX(rowid) FROM audit_log)"
NEWEST = "WHERE rowid = (SELECT MAX(rowid) FROM audit_log)"


def _report(client, **body) -> dict:
    response = client.post("/api/simulation/incident", json={
        "incident_type": "fire", "zone": "central", "severity": "moderate", **body})
    assert response.status_code == 200, response.text
    return response.json()


def _override(client, decision_id, kind="ESCALATE_TO_HUMAN", **body):
    return client.post("/api/overrides", json={
        "operator_id": "op-1", "decision_id": decision_id, "override_type": kind,
        "reason": "A second source contradicts the report.", **body})


def _entries(client) -> list[dict]:
    return client.get("/api/audit?limit=1000").json()["entries"]


def _chain(client) -> dict:
    return client.get("/api/audit/chain?verify=true").json()


# --- records removed at the end ---------------------------------------------------------------


def test_a_removed_newest_record_stays_reported_after_the_next_one(tmp_path):
    path = tmp_path / "audit.db"
    with _app(path) as (client, _):
        decision = _report(client)["decision_ids"][0]
        assert _override(client, decision).status_code == 200
        assert _chain(client)["newest_seen_missing"] is False
        _change(path, DELETE_NEWEST)
        _report(client)
        assert _chain(client)["newest_seen_missing"] is True
        verdict = client.get("/api/audit/verify").json()
        assert verdict["ok"] is False and verdict["broken_at"] == 2
    with _app(path) as (client, _):  # the history file still holds the hash after a restart
        _report(client)
        assert _chain(client)["newest_seen_missing"] is True


def test_a_removed_policy_switch_is_reported_although_it_has_no_history_row(tmp_path):
    path = tmp_path / "audit.db"
    with _app(path) as (client, _):
        _report(client)
        assert client.post("/api/policy/position", json={"position": "ECO"}).status_code == 200
    _change(path, DELETE_NEWEST)
    with _app(path) as (client, _):
        assert _chain(client)["newest_seen_missing"] is True


def test_records_of_an_untouched_file_are_not_reported_missing(tmp_path):
    path = tmp_path / "audit.db"
    for _ in range(3):
        with _app(path) as (client, _engine):
            _report(client)
            client.post("/api/policy/position", json={"position": "ECO"})
            assert _chain(client)["newest_seen_missing"] is False
            assert client.get("/api/audit/verify").json()["ok"] is True


# --- a damaged row, a locked file -------------------------------------------------------------


@pytest.mark.parametrize("sql, value", [
    (f"UPDATE audit_log SET payload = ? {NEWEST}", "null"),
    (f"UPDATE audit_log SET payload = ? {NEWEST}", '{"later_version": true}'),
    (f"UPDATE audit_log SET payload = CAST(? AS TEXT) {NEWEST}", b'{"a": "\xff\xfe"}'),
    (f"UPDATE audit_log SET reason = CAST(? AS TEXT) {NEWEST}", b"\xff\xfe"),
])
def test_one_damaged_row_does_not_take_the_dashboard_down(tmp_path, sql, value):
    path = tmp_path / "audit.db"
    with _app(path) as (client, _):
        _report(client)
        _report(client)
        _change(path, sql, value)
        page = client.get("/api/dashboard")
        assert page.status_code == 200 and len(page.json()["incidents"]["incidents"]) == 2
        assert client.get("/api/audit").status_code == 200
        verdict = client.get("/api/audit/verify")
        assert verdict.status_code == 200
        assert (verdict.json()["ok"], verdict.json()["broken_at"]) == (False, 2)
    with pytest.raises(AuditExportError):
        export_jsonl(path)


def test_a_locked_audit_file_is_a_503_and_works_again_afterwards(tmp_path):
    path = tmp_path / "audit.db"
    with _app(path) as (client, _):
        _report(client)
        lock = sqlite3.connect(path, isolation_level=None)
        lock.execute("BEGIN EXCLUSIVE")
        try:
            answer = client.get("/api/audit/verify")
            assert answer.status_code == 503 and "try again" in answer.json()["detail"]
        finally:
            lock.execute("ROLLBACK")
            lock.close()
        assert client.get("/api/audit/verify").json()["ok"] is True


# --- a write that failed ----------------------------------------------------------------------


def test_a_decision_that_could_not_be_recorded_is_named_by_the_next_good_write(
    tmp_path, monkeypatch
):
    path = tmp_path / "audit.db"

    def full(*_args, **_kwargs):
        raise OSError("disk full")

    with _app(path) as (client, engine):
        _report(client)
        with monkeypatch.context() as patch:
            patch.setattr(engine.audit, "append", full)
            lost = _report(client)["decision_ids"][0]
        assert client.get("/api/state").json()["audit_write_failed"] is True
        stored = _report(client)["decision_ids"][0]
        newest, gap, *_ = _entries(client)
        assert newest["decision_id"] == stored
        assert (gap["action"], gap["actor"]) == ("RECORDS_LOST", "system")
        assert f"DECISION_EMITTED {lost}" in gap["reason"]
        assert client.get("/api/audit/verify").json()["ok"] is True
        _report(client)
        assert [e["action"] for e in _entries(client)].count("RECORDS_LOST") == 1


# --- a new session, a mode switch, the end of a case --------------------------------------------


@pytest.mark.parametrize("control", ["start", "reset"])
def test_start_and_reset_record_the_cases_and_units_they_drop(client, engine, control):
    url, body = f"/api/simulation/{control}", {"session_seed": 1, "scenario_seed": 2}
    assert client.post(url, json=body).status_code == 200
    assert _entries(client) == []  # nothing was open
    _report(client)
    unit = engine.simulation.incidents["inc-00001"].assigned_resource_ids[0]
    assert client.post(url, json=body).status_code == 200
    newest = _entries(client)[0]
    assert (newest["action"], newest["actor"]) == ("SESSION_ENDED", "operator")
    assert "1 open case" in newest["reason"] and unit in newest["reason"]


@pytest.mark.parametrize("url, mode, action", [
    ("/api/simulation/laya-mode", "cache", "LAYA_MODE_SWITCHED"),
    ("/api/vision/mode", "live", "VISION_MODE_SWITCHED"),
])
def test_a_mode_switch_is_recorded_once(client, url, mode, action):
    for _ in range(2):
        assert client.post(url, json={"mode": mode}).status_code == 200
    entries = _entries(client)
    assert [e["action"] for e in entries] == [action]
    assert (entries[0]["before_state"], entries[0]["after_state"]) == ("mock", mode)


def test_a_case_that_ended_by_itself_is_not_shown_as_closed_by_a_person(tmp_path):
    from jevcity.history import chain
    with _app(tmp_path / "audit.db") as (_, engine):
        engine.audit_event(action="INCIDENT_RESOLVED", incident_id="inc-00001")
        assert chain.audit_resolved_at(engine.audit, "inc-00001") is None
        engine.audit_event(action="INCIDENT_RESOLVED", incident_id="inc-00001", actor="op-1")
        assert chain.audit_resolved_at(engine.audit, "inc-00001") is not None


# --- what an entry holds ------------------------------------------------------------------------


def test_a_decision_entry_holds_the_state_before_the_decision_and_the_real_time(client):
    _report(client)
    entry = _entries(client)[0]
    assert entry["before_state"] == "detected"
    written = datetime.fromisoformat(entry["recorded_at"])
    assert abs(datetime.now(UTC) - written) < timedelta(minutes=1)
    assert datetime.fromisoformat(entry["timestamp"]).year == 2026  # simulated time


def test_an_override_record_id_is_not_given_out_again_after_a_restart(tmp_path):
    path = tmp_path / "audit.db"
    with _app(path) as (client, _):
        decision = _report(client)["decision_ids"][0]
        signed = _override(client, decision).json()["decision_id"]
        assert _entries(client)[0]["new_decision_id"] == signed
    with _app(path) as (client, _):
        assert _report(client)["decision_ids"][0] > signed


@pytest.mark.parametrize("field", ["operator_id", "reason"])
def test_an_override_with_a_blank_name_or_reason_is_refused(client, field):
    decision = _report(client)["decision_ids"][0]
    assert _override(client, decision, **{field: "  \t"}).status_code == 422
    assert len(_entries(client)) == 1


# --- the case the person meant --------------------------------------------------------------------


def test_a_close_made_for_an_earlier_run_does_not_reach_the_new_one(client):
    start = {"session_seed": 42, "scenario_seed": 7, "recording": "sim-session-v1.jsonl"}
    client.post("/api/simulation/start", json=start)

    def seen(incident_id="inc-00001"):
        return [d["decision_id"] for d in client.get("/api/decisions").json()["decisions"]
                if d["incident_id"] == incident_id][-1]

    old = seen()
    client.post("/api/simulation/start", json=start)
    url, body = "/api/incidents/inc-00001/resolve", {"operator_id": "op-1", "reason": "Fire is out."}
    refused = client.post(url, json={**body, "decision_id": old})
    assert refused.status_code == 409 and "reload" in refused.json()["detail"]
    assert client.post(url, json={**body, "decision_id": seen()}).status_code == 200


def test_there_is_no_hold_to_lift_on_an_approved_case(client, engine):
    decision = _report(client)["decision_ids"][0]
    unit = engine.decisions[decision].assigned_resource_ids[0]
    client.post("/api/simulation/resume")
    refused = _override(client, decision, "OVERRIDE_AUTOMATION_HOLD")
    assert refused.status_code == 422 and "no hold" in refused.json()["detail"]
    client.post("/api/simulation/execution", json={"speed": 4})
    client.app.state.execution.tick(3)
    assert client.app.state.execution.trips[unit].phase == "travelling"


def test_untrusted_data_stops_the_unit_until_a_person_confirms_it(client, engine):
    decision = _report(client)["decision_ids"][0]
    unit = engine.decisions[decision].assigned_resource_ids[0]
    client.post("/api/simulation/resume")
    client.post("/api/simulation/execution", json={"speed": 4})
    run = client.app.state.execution
    run.tick(3)
    marked = _override(client, decision, "MARK_DATA_UNTRUSTED").json()["decision_id"]
    assert run.trips[unit].phase == "cancelled"
    confirmed = _override(client, marked, "ASSIGN_RESOURCES", impact_ack=True,
                          context_code="SCENE_REPORT")
    assert confirmed.status_code == 200, confirmed.text
    run.tick(3)
    assert run.trips[unit].phase == "travelling"


# --- ids, time and scores ---------------------------------------------------------------------------


def test_new_reports_after_a_replay_do_not_reuse_its_event_ids(engine):
    sim = engine.simulation
    stream(sim, load_recording("sim-session-v1.jsonl"), sleeper=lambda _s: None)
    engine.process_pending()
    incident_id, fakes = sim.inject_sybil(reports=5)
    decision = engine.process_pending()[0]
    ids = [e.event_id for e in sim.events]
    assert len(ids) == len(set(ids))
    assert decision.incident_id == incident_id and "R-TRUST-DOWNWEIGHT-01" in decision.matched_rules


def test_the_live_clock_stays_on_real_time_after_a_reset():
    engine = build_engine(feed_mode=FeedMode.LIVE)
    engine.simulation.reset()
    assert abs(datetime.now(UTC) - engine.simulation.clock.now) < timedelta(minutes=1)
    engine.audit.close()


def test_a_comparison_of_policy_positions_changes_no_source_score(client, engine):
    _report(client, source_id="s-1")
    _report(client, source_id="s-2")
    before = (dict(engine.trust.availability), dict(engine.trust.veracity))
    for position in ("ECO", "EQUITY", "RESPONSE_TIME"):
        client.post("/api/policy/position", json={"position": position})
    assert (engine.trust.availability, engine.trust.veracity) == before


def test_a_comparison_asks_the_models_once_per_incident(client, engine, monkeypatch):
    _report(client)
    asked = []
    predict = engine.severity.predict
    monkeypatch.setattr(engine.severity, "predict", lambda f: asked.append(1) or predict(f))
    client.post("/api/policy/position", json={"position": "ECO"})
    assert len(asked) == 1


def test_a_finished_response_keeps_its_place_in_the_record(client, engine):
    """The trip ends the case: one record by the system, and the unit is free again."""
    decision = engine.decisions[_report(client)["decision_ids"][0]]
    client.post("/api/simulation/start", json={"session_seed": 42, "scenario_seed": 7})
    sim = engine.simulation
    incident_id = sim.inject_incident(IncidentType.FIRE, Zone.CENTRAL, SeverityHint.MODERATE)
    decision = engine.process_pending()[0]
    run = client.app.state.execution
    run.sync()
    run.enable(16)
    run.tick(3000)
    assert sim.incidents[incident_id].lifecycle == IncidentLifecycle.RESOLVED
    entry = _entries(client)[0]
    assert (entry["action"], entry["actor"], entry["decision_id"]) == (
        "INCIDENT_RESOLVED", "system", decision.decision_id)
