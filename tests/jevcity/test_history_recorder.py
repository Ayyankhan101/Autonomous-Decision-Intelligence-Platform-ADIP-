"""The recorder copies decisions out of the engine and writes them to the history store."""
from __future__ import annotations

import sqlite3
import threading
import time
from datetime import UTC, datetime
from pathlib import Path

import pytest
from history_scenarios import ScriptedLaya, make_engine, report

from jevcity.api.app import build_engine
from jevcity.history.recorder import HistoryRecorder
from jevcity.decision_engine.laya_adapter.adapter import LayaAdapter
from jevcity.history.store import Filters, HistoryStore, default_path
from jevcity.schemas import (
    FeedMode,
    IncidentLifecycle,
    IncidentType,
    InjectionMode,
    LayaMode,
    OverrideContextCode,
    OverrideReasonCode,
    OverrideRequest,
    OverrideType,
    SeverityHint,
    WhatIfRequest,
    WhatIfScenario,
    Zone,
)
from jevcity.simulation.execution import Execution


def recorder_for(engine, feed_mode=FeedMode.MOCK) -> HistoryRecorder:
    return HistoryRecorder(engine, Execution(engine), feed_mode)


def capture(rec: HistoryRecorder) -> None:
    with rec.engine.lock:
        rec.capture()


def saved(rec: HistoryRecorder, **filters):
    """Capture (as the app does after an action), flush, then read every stored row, newest first."""
    capture(rec)
    rec.flush()
    rows, total = rec.store.list_rows(Filters(**filters), rec.run, 500, 0)
    assert total == len(rows)
    return rows


def override(engine, decision_id, kind=OverrideType.MARK_DATA_UNTRUSTED, **extra):
    return engine.apply_override(
        OverrideRequest(
            operator_id=extra.pop("operator_id", "op-1"),
            decision_id=decision_id,
            override_type=kind,
            reason="Person checked",
            reason_code=OverrideReasonCode.EXTERNAL_CONTEXT,
            **extra,
        )
    )


@pytest.fixture
def engine():
    eng = make_engine()
    yield eng
    eng.audit.close()


@pytest.fixture
def rec(engine):
    recorder = recorder_for(engine)
    yield recorder
    recorder.close()


def test_the_hook_stores_every_decision_with_run_and_real_time(rec, engine):
    before = datetime.now(UTC)
    first = report(engine)
    second = report(engine, "accident")
    rows = saved(rec)
    assert [r.decision_id for r in rows] == [second.decision_id, first.decision_id]
    row = rows[1]
    assert row.uid == f"{rec.run}.{first.decision_id}" and row.run == rec.run and row.current_run
    assert before <= row.recorded_at <= datetime.now(UTC) and row.recorded_at.tzinfo is not None
    assert (row.origin, row.laya_mode, row.state, row.priority) == ("demo", "mock", "AUTO_APPROVED", "HIGH")
    assert (row.incident_type, row.zone, row.policy_result) == ("fire", "central", "allowed")
    assert row.laya_status == "ok" and row.laya_priority == "HIGH" and row.laya_needs_human is False
    assert row.unit_ids == first.assigned_resource_ids
    assert row.override_type is None and row.supersedes is None and row.latest and row.case_state == "open"


def test_a_signed_override_is_a_row_of_its_own_and_the_original_stays(rec, engine):
    held = report(engine, point=(24.86, 67.01))
    original = saved(rec)[0]
    changed = override(engine, held.decision_id, OverrideType.CHANGE_PRIORITY, new_priority="LOW")
    rows = saved(rec)
    assert len(rows) == 2
    new, old = rows
    assert old.model_dump() == {**original.model_dump(), "latest": False}  # nothing of it changed but `latest`
    assert (new.decision_id, new.override_type, new.override_by) == (
        changed.decision_id, "CHANGE_PRIORITY", "op-1"
    )
    assert new.override_reason == "Person checked" and new.state == "OVERRIDE_ACTIVE" and new.priority == "LOW"
    assert new.supersedes == held.decision_id and new.latest
    assert new.laya_priority == old.laya_priority == "HIGH"  # Laya's own proposal is not rewritten
    assert new.policy_result == old.policy_result == "held"  # an override does not change what policy decided
    assert rec.store.record_json(new.uid)[1] == held.decision_id  # and it points at the policy decision


def test_what_if_and_dry_runs_never_reach_the_history(rec, engine):
    report(engine)
    rows_before = saved(rec)
    for scenario in WhatIfScenario:
        engine.run_what_if(WhatIfRequest(scenario=scenario))
        with engine.lock:
            rec.capture()
    assert rec.status().pending == 0
    assert [r.model_dump() for r in saved(rec)] == [r.model_dump() for r in rows_before]
    with rec.store.lock:
        cases = rec.store._connection().execute("SELECT COUNT(*) FROM cases").fetchone()[0]
    assert cases == 1


def test_a_reset_keeps_the_earlier_run_and_shows_its_open_case_as_unfinished(rec, engine):
    first = report(engine)
    old_run = rec.run
    with engine.lock:
        rec.capture()  # what `serialized` does before an action
    engine.simulation.reset()
    engine.reset_session()
    rec.execution.reset()
    again = report(engine)
    rows = saved(rec)
    assert rec.run != old_run
    by_id = {r.decision_id: r for r in rows}
    assert by_id[first.decision_id].run == old_run and not by_id[first.decision_id].current_run
    assert by_id[first.decision_id].case_state == "unfinished"
    assert by_id[again.decision_id].case_state == "open" and by_id[again.decision_id].current_run
    assert {r.uid for r in rows} == {f"{old_run}.{first.decision_id}", f"{rec.run}.{again.decision_id}"}


def test_the_run_is_new_for_every_process_and_every_reset(engine):
    one, two = recorder_for(engine), recorder_for(engine)
    assert one.run != two.run
    assert one.run.endswith("-1")
    one.execution.reset()
    assert one.run.endswith("-2")


def _end_the_case(rec, engine, how):
    """Make a case end in one of the three ways. Returns the incident id and the simulated time."""
    if how == "responded":
        engine.simulation.start(1, 1)
        rec.execution.reset()
        rec.execution.enable(16)
        d = report(engine, point=(34.007, 71.575))
        for _ in range(2000):
            rec.execution.tick(1)
            capture(rec)
            if engine.simulation.incidents[d.incident_id].lifecycle.value == "resolved":
                break
        return d.incident_id, engine.simulation.incidents[d.incident_id].latest_simulated
    d = report(engine)
    capture(rec)
    if how == "dismissed":
        done = override(
            engine, d.decision_id, OverrideType.DISMISS_INCIDENT,
            impact_ack=True, context_code=OverrideContextCode.SCENE_REPORT,
        )
        return d.incident_id, done.override.timestamp
    engine.resolve_incident(d.incident_id, operator_id="op-2", reason="Done")
    return d.incident_id, engine.simulation.clock.now


@pytest.mark.parametrize("how", ["dismissed", "closed_by_person", "responded"])
def test_a_case_that_ends_says_how_and_when_from_facts(rec, engine, how):
    incident_id, when = _end_the_case(rec, engine, how)
    row = next(r for r in saved(rec) if r.incident_id == incident_id)
    assert (row.case_state, row.closed_how) == ("closed", how)
    case = rec.store.case(row.run, row.incident_id)
    assert case["closed"] == 1 and datetime.fromisoformat(case["closed_at"]) == when


def test_a_case_that_was_reopened_is_not_closed(rec, engine):
    incident_id, _ = _end_the_case(rec, engine, "closed_by_person")
    assert saved(rec)[0].case_state == "closed"
    engine.simulation.incidents[incident_id].lifecycle = IncidentLifecycle.PRIORITIZED
    assert saved(rec)[0].case_state == "open" and saved(rec)[0].closed_how is None


def test_trip_events_are_stored_once_and_keyed_by_run_and_sequence(engine):
    engine.simulation.start(1, 1)
    execution = Execution(engine)
    rec = HistoryRecorder(engine, execution, FeedMode.MOCK)
    execution.enable(16)
    d = report(engine, point=(34.007, 71.575))
    for _ in range(60):
        execution.tick(1)
        with engine.lock:
            rec.capture()
            rec.capture()
    rec.flush()
    trip = rec.store.trip(rec.run, d.incident_id)
    assert [t["sequence"] for t in trip] == sorted({t["sequence"] for t in trip})
    assert [t["phase"] for t in trip][:3] == ["assigned", "dispatched", "travelling"]
    assert len(trip) == execution.sequence
    rec.close()


def test_a_report_nobody_could_read_has_no_invented_type_or_zone(rec, engine):
    rejected = report(engine, bad_data=InjectionMode.OUT_OF_RANGE)
    row = saved(rec)[0]
    assert row.decision_id == rejected.decision_id and row.policy_result == "rejected"
    assert row.incident_type is None and row.zone is None
    case = rec.store.case(row.run, row.incident_id)
    assert case["incident"] is None and case["first_seen"] is None and case["validations"] != "[]"


def test_the_origin_of_a_live_run_is_a_feed_or_a_person(engine):
    rec = recorder_for(engine, FeedMode.LIVE)
    entered = report(engine)
    engine.simulation.inject_incident(
        IncidentType.FIRE, Zone.CENTRAL, SeverityHint.SEVERE, lat=34.007, lon=71.575
    )
    engine.simulation.raw_events[-1]["quality_hints"]["is_synthetic"] = False
    fed = engine.process_pending()[-1]
    origins = {r.decision_id: r.origin for r in saved(rec)}
    assert origins == {entered.decision_id: "entered", fed.decision_id: "live_feed"}
    rec.close()


def test_the_hook_and_capture_never_raise_and_touch_no_file(engine, monkeypatch):
    rec = recorder_for(engine)

    def boom(self):
        raise AssertionError("a file was touched under the engine lock")

    monkeypatch.setattr(HistoryStore, "_connection", boom)
    d = report(engine)
    with engine.lock:
        rec.capture()
    assert rec.status().pending >= 2 and rec.status().last_error is None
    assert d.decision_id
    rec._on_record(None)  # a record that cannot be read must not stop the engine
    assert rec.status().capture_error


def test_a_slow_write_never_makes_the_engine_wait(rec, engine):
    """Whoever holds the store lock (a flush on a slow disk) must not stop the hook or `capture`,
    which run under the engine lock. Proved by order: the engine work ends while the lock is held."""
    report(engine)
    held, release = threading.Event(), threading.Event()

    def slow_flush():
        with rec.store.lock:
            held.set()
            release.wait(10)

    thread = threading.Thread(target=slow_flush)
    thread.start()
    assert held.wait(5)
    try:
        with engine.lock:
            report(engine, "accident")
            rec.capture()
        assert thread.is_alive() and not release.is_set()  # still holding the store lock
        assert rec.status().pending >= 2
    finally:
        release.set()
        thread.join()
    assert len(saved(rec)) == 2


def test_a_flush_waits_for_a_flush_that_is_half_way(rec, engine, monkeypatch):
    """A reader calls `flush` and then reads the file. If another flush holds the rows and is still
    writing, the reader's flush must wait for it, not return at once on an empty queue."""
    report(engine)
    capture(rec)
    entered, go = threading.Event(), threading.Event()

    def slow_failing_write(batch):
        entered.set()
        go.wait(5)
        raise sqlite3.OperationalError("database is locked")

    monkeypatch.setattr(rec.store, "write", slow_failing_write)
    first = threading.Thread(target=rec.flush)
    first.start()
    assert entered.wait(5)
    finished = threading.Event()
    second = threading.Thread(target=lambda: (rec.flush(), finished.set()))
    second.start()
    assert not finished.wait(0.3)  # still waiting for the first flush
    go.set()
    first.join()
    second.join()
    assert finished.is_set() and rec.status().last_error == "database is locked"
    assert rec.status().pending >= 2  # the rows are back in the queue, not lost


def test_flush_with_nothing_waiting_does_not_open_the_file(tmp_path):
    path = tmp_path / "audit.db"
    engine = build_engine(audit_path=path)
    rec = recorder_for(engine)
    for _ in range(3):
        rec.flush()
    assert not (tmp_path / "audit-history.db").exists()
    rec.close()
    engine.audit.close()


def test_a_failed_write_keeps_the_rows_and_the_next_flush_saves_them_once(rec, engine, monkeypatch):
    first = report(engine)
    capture(rec)
    real_write = rec.store.write
    monkeypatch.setattr(
        rec.store, "write", lambda batch: (_ for _ in ()).throw(sqlite3.OperationalError("database is locked"))
    )
    rec.flush()
    status = rec.status()
    assert status.last_error == "database is locked" and status.pending >= 2
    second = report(engine)  # a newer row waits behind the older one
    capture(rec)
    rec.flush()
    monkeypatch.setattr(rec.store, "write", real_write)
    rec.flush()
    rows = saved(rec)
    assert [r.decision_id for r in rows] == [second.decision_id, first.decision_id]
    assert rec.status().pending == 0 and rec.status().last_error is None


def test_the_queue_is_capped_and_what_was_dropped_is_counted(rec, engine, monkeypatch):
    rec.max_pending = 5
    monkeypatch.setattr(
        rec.store, "write", lambda batch: (_ for _ in ()).throw(sqlite3.OperationalError("database is locked"))
    )
    ids = [report(engine).decision_id for _ in range(8)]
    rec.flush()
    status = rec.status()
    assert status.dropped == 3
    assert len(rec._batch.decisions) == 5
    assert [d["decision_id"] for d in rec._batch.decisions] == ids[3:]  # the oldest were dropped


def test_a_history_file_of_a_newer_version_is_an_error_in_health_not_a_crash(tmp_path):
    path = tmp_path / "audit.db"
    with sqlite3.connect(tmp_path / "audit-history.db") as conn:
        conn.execute("PRAGMA user_version = 99")
    engine = build_engine(audit_path=path)
    rec = recorder_for(engine)
    report(engine)
    rec.flush()
    assert "newer version" in rec.status().last_error
    assert str(tmp_path) not in rec.status().last_error
    rec.close()
    engine.audit.close()


@pytest.mark.parametrize("stopped_half_way", [False, True])
def test_a_version_1_file_is_upgraded_also_after_a_stopped_upgrade(tmp_path, stopped_half_way):
    path = tmp_path / "history.db"
    store = HistoryStore(str(path))
    store.ensure_open()
    store.close()
    with sqlite3.connect(path) as conn:
        if not stopped_half_way:
            conn.execute("ALTER TABLE decisions DROP COLUMN validations_seen")
        conn.execute("PRAGMA user_version = 1")
    conn.close()
    store.ensure_open()
    store.close()
    conn = sqlite3.connect(path)
    assert conn.execute("PRAGMA user_version").fetchone()[0] == 2
    assert "validations_seen" in {row[1] for row in conn.execute("PRAGMA table_info(decisions)")}
    conn.close()


def test_a_locked_file_does_not_break_the_engine_and_is_saved_when_it_is_free(tmp_path):
    engine = build_engine(audit_path=tmp_path / "audit.db")
    rec = recorder_for(engine)
    d = report(engine)
    rec.flush()  # creates the file
    other = sqlite3.connect(tmp_path / "audit-history.db", isolation_level=None)
    other.execute("BEGIN IMMEDIATE")
    again = report(engine)
    override(engine, d.decision_id)  # the engine goes on, unlocked or not
    rec.flush()
    assert rec.status().last_error == "database is locked" and rec.status().pending == 2
    other.execute("ROLLBACK")
    other.close()
    rec.flush()
    assert rec.status().pending == 0
    assert {r.decision_id for r in saved(rec)} >= {d.decision_id, again.decision_id}
    rec.close()
    engine.audit.close()


def test_a_read_only_file_is_an_error_in_health_and_the_override_still_works(tmp_path):
    engine = build_engine(audit_path=tmp_path / "audit.db")
    rec = recorder_for(engine)
    d = report(engine)
    rec.flush()
    rec.store.close()
    (tmp_path / "audit-history.db").chmod(0o444)
    for suffix in ("-wal", "-shm"):
        (tmp_path / f"audit-history.db{suffix}").unlink(missing_ok=True)
    try:
        override(engine, d.decision_id)
        rec.flush()
        assert rec.status().last_error and "readonly" in rec.status().last_error
        assert str(tmp_path) not in rec.status().last_error
    finally:
        for name in ("audit-history.db", "audit-history.db-wal", "audit-history.db-shm"):
            if (tmp_path / name).exists():  # the side files copy the mode of the file
                (tmp_path / name).chmod(0o644)
    rec.flush()
    assert rec.status().pending == 0
    assert len(saved(rec)) == 2
    rec.close()
    engine.audit.close()


def test_rows_survive_a_restart_with_the_same_file(tmp_path):
    engine = build_engine(audit_path=tmp_path / "audit.db")
    rec = recorder_for(engine)
    first = report(engine)
    rec.close()
    engine.audit.close()

    engine = build_engine(audit_path=tmp_path / "audit.db")
    again = recorder_for(engine)
    second = report(engine)
    rows = saved(again)
    assert {r.decision_id for r in rows} == {first.decision_id, second.decision_id}
    old, new = (next(r for r in rows if r.decision_id == d.decision_id) for d in (first, second))
    assert not old.current_run and old.case_state == "unfinished" and new.current_run
    assert old.run != new.run
    again.close()
    engine.audit.close()


def test_a_decision_row_can_never_be_changed_or_deleted(rec, engine):
    report(engine)
    rec.flush()
    conn = rec.store._connection()
    with pytest.raises(sqlite3.DatabaseError, match="never changed"):
        conn.execute("UPDATE decisions SET priority = 'LOW'")
    with pytest.raises(sqlite3.DatabaseError, match="never deleted"):
        conn.execute("DELETE FROM decisions")


def test_the_newest_audit_hash_of_the_run_is_stored(rec, engine):
    report(engine)
    rec.flush()
    assert rec.store.audit_hash(rec.run) == engine.audit.last_hash


def test_capture_is_cheap_when_nothing_changed(rec, engine):
    for _ in range(40):
        report(engine, "accident" if _ % 2 else "fire", severity=SeverityHint.MODERATE)
    with engine.lock:
        rec.capture()
    rec.flush()
    started = time.perf_counter()
    for _ in range(200):
        with engine.lock:
            rec.capture()
    assert time.perf_counter() - started < 2.0
    assert rec.status().pending == 0


def test_history_path_follows_the_audit_file(monkeypatch, tmp_path):
    assert default_path(":memory:") == ":memory:"
    assert default_path("/data/audit.db") == str(Path("/data/audit-history.db"))
    monkeypatch.setenv("JEVCITY_HISTORY_PATH", str(tmp_path / "mine.db"))
    assert default_path("/data/audit.db") == str(tmp_path / "mine.db")


def test_search_text_and_filters_use_the_stored_columns(rec, engine):
    a = report(engine, "fire", Zone.CENTRAL, notes="Hayatabad_phase 3")
    b = report(engine, "accident", Zone.NORTH, (34.036, 71.565), notes="100% sure")
    override(engine, b.decision_id, operator_id="Amina Khan")
    assert {r.decision_id for r in saved(rec, q="hayatabad_phase")} == {a.decision_id}
    assert {r.incident_id for r in saved(rec, q="100%")} == {b.incident_id}
    # `%` and `_` mean themselves, not "anything" and "one character"
    assert {r.incident_id for r in saved(rec, q="%")} == {b.incident_id} and len(saved(rec, q="%")) == 2
    assert {r.incident_id for r in saved(rec, q="_")} == {a.incident_id} and len(saved(rec, q="_")) == 1
    assert saved(rec, q="no such text") == []
    assert {r.override_by for r in saved(rec, q="AMINA khan")} == {"Amina Khan"}
    assert {r.decision_id for r in saved(rec, human="yes")} == {r.decision_id for r in saved(rec) if r.override_type}
    assert len(saved(rec, human="no")) == 2
    assert [r.zone for r in saved(rec, zone="north")] == ["north", "north"]
    assert len(saved(rec, type="fire")) == 1 and len(saved(rec, origin="demo")) == 3
    assert saved(rec, current_only=True) == saved(rec)
    today = datetime.now(UTC).date().isoformat()
    assert len(saved(rec, since=today, until=today)) == 3
    assert saved(rec, since="2999-01-01") == [] and saved(rec, until="2000-01-01") == []
    assert len(saved(rec, status="open")) == 3 and saved(rec, status="closed") == []


def test_the_row_keeps_the_advice_of_laya_when_it_asked_for_a_person():
    rec = recorder_for(make_engine(adapter=ScriptedLaya(review=True)))
    d = report(rec.engine)
    row = saved(rec)[0]
    assert row.decision_id == d.decision_id and row.laya_needs_human is True and row.policy_result == "held"
    rec.close()


def test_a_signed_row_keeps_the_laya_mode_that_gave_the_advice(rec, engine):
    d = report(engine)
    engine.adapter = LayaAdapter(mode=LayaMode.CACHE)  # the mode is switched after the decision
    signed = override(engine, d.decision_id)
    modes = {r.decision_id: r.laya_mode for r in saved(rec)}
    assert modes == {d.decision_id: "mock", signed.decision_id: "mock"}
    assert report(engine, "accident") and saved(rec)[0].laya_mode == "cache"


def test_each_decision_remembers_how_many_input_checks_it_had_seen(rec, engine):
    first = report(engine)
    engine.simulation.inject_bad_data(InjectionMode.ADVERSARIAL_NOTES, first.incident_id)
    second = engine.process_pending()[-1]
    rec.flush()
    counts = {d.decision_id: rec.store.record_json(f"{rec.run}.{d.decision_id}")[2] for d in (first, second)}
    assert counts == {first.decision_id: 1, second.decision_id: 2}


def test_what_is_still_waiting_at_close_is_retried_for_a_while_and_then_logged(rec, engine, monkeypatch, caplog):
    report(engine)
    monkeypatch.setattr(
        rec.store, "write", lambda batch: (_ for _ in ()).throw(sqlite3.OperationalError("database is locked"))
    )
    rec.close_wait_s = 0.3
    started = time.monotonic()
    with caplog.at_level("ERROR", logger="jevcity.history"):
        rec.close()
    assert time.monotonic() - started < 3
    assert any("1 records" in r.getMessage() and r.levelname == "ERROR" for r in caplog.records)


def test_the_history_file_must_not_be_the_audit_file(tmp_path, monkeypatch):
    engine = build_engine(audit_path=tmp_path / "audit.db")
    monkeypatch.setenv("JEVCITY_HISTORY_PATH", str(tmp_path / "." / "audit.db"))
    with pytest.raises(ValueError, match="audit file"):
        recorder_for(engine)
    engine.audit.close()


def test_a_blank_audit_path_gives_a_memory_history():
    assert default_path("") == ":memory:"


def test_an_unreadable_folder_is_a_503_not_a_500(rec, engine, monkeypatch):
    from fastapi.testclient import TestClient

    from jevcity.api.app import create_app

    with TestClient(create_app(engine)) as client:
        recorder = engine.on_record.__self__
        monkeypatch.setattr(recorder.store, "list_rows", lambda *a: (_ for _ in ()).throw(PermissionError(13, "Permission denied", "/secret/x")))
        response = client.get("/api/history/decisions")
        assert response.status_code == 503 and "/secret" not in response.text


def test_the_audit_entries_of_a_record_stop_at_the_hash_that_its_run_saw():
    from jevcity.history import chain

    engine = make_engine()
    first = report(engine)
    seen = engine.audit.last_hash
    later = engine.audit.append(actor="system", action="DECISION_EMITTED", decision_id=first.decision_id)
    names = [e.entry_id for e in chain.audit_entries(engine.audit, [first.decision_id], seen)]
    assert later.entry_id not in names and len(names) == 1
    assert chain.audit_entries(engine.audit, [first.decision_id], None) == []  # no hash seen: no entries


def test_a_failed_case_does_not_stop_the_other_cases_of_the_same_capture(rec, engine, monkeypatch):
    report(engine)
    report(engine, "accident")
    from jevcity.history import recorder as module

    real = module._REPORTS.dump_json
    calls = []

    def flaky(items):
        calls.append(1)
        if len(calls) == 1:
            raise ValueError("cannot serialise")
        return real(items)

    monkeypatch.setattr(module._REPORTS, "dump_json", flaky)
    capture(rec)
    assert rec.status().capture_error and len(rec._batch.cases) == 1
    capture(rec)  # the case that failed is tried again
    assert len(rec._batch.cases) == 2
