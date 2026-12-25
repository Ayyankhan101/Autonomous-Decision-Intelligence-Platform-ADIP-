"""Figures from the stored history: no value without a sample, no verdict, only counts and times."""
from __future__ import annotations

from datetime import UTC, datetime, timedelta

from history_scenarios import make_engine, report

from jevcity.history.analytics import FAIRNESS_MINIMUM, summarise
from jevcity.history.recorder import HistoryRecorder
from jevcity.history.store import Filters
from jevcity.schemas import FeedMode, ResourceType, UnitUse, Zone
from jevcity.simulation.execution import Execution

T0 = datetime(2026, 9, 27, 10, 0, tzinfo=UTC)
NO_DATA = {"rows": [], "cases": [], "decisions": [], "trips": []}


def at(seconds: float) -> str:
    return (T0 + timedelta(seconds=seconds)).isoformat()


def stored_case(i, *, zone="north", responded=True, closed=True, **extra):
    """Fabricated rows of one case, in the shape of the store's query. Times in simulated seconds."""
    run, iid = "r-1", f"inc-{i:05d}"
    case = {"run": run, "incident_id": iid, "zone": zone, "incident_type": "fire", "first_seen": at(0),
            "closed": int(closed), "closed_at": at(117) if closed else None}
    row = {"run": run, "incident_id": iid, "recorded_at": "2026-12-25T08:00:00+00:00", "origin": "demo",
           "incident_type": "fire", "zone": zone, "priority": "HIGH", "state": "AUTO_APPROVED",
           "policy_result": "allowed",
           "override_type": None, "rid": i}
    decision = {"run": run, "incident_id": iid, "decision_id": f"dec-{i:06d}", "decided_at": at(10),
                "override_type": None, "policy_result": "allowed", "state": "AUTO_APPROVED", "priority": "HIGH"}
    steps = [("assigned", 10), ("dispatched", 11), ("travelling", 12), ("arrived", 72),
             ("responding", 73), ("resolved", 117)] if responded else []
    trips = [{"run": run, "incident_id": iid, "sequence": i * 100 + n, "time": at(s),
              "resource_id": "fire-01", "decision_id": decision["decision_id"], "phase": p}
             for n, (p, s) in enumerate(steps)]
    return {"case": {**case, **extra.get("case", {})}, "row": {**row, **extra.get("row", {})},
            "decision": {**decision, **extra.get("decision", {})}, "trips": trips}


def data_of(*stored):
    return {
        "rows": [s["row"] for s in stored],
        "cases": [s["case"] for s in stored],
        "decisions": [s["decision"] for s in stored],
        "trips": [t for s in stored for t in s["trips"]],
    }


def units():
    return [UnitUse(type=t, total=2, in_use=1, offline=0) for t in ResourceType]


def test_with_no_history_every_value_is_missing_and_every_count_is_zero():
    out = summarise(NO_DATA, units())
    assert (out.decisions, out.cases, out.runs, out.cases_held, out.cases_changed_by_person) == (0, 0, 0, 0, 0)
    assert [p.key for p in out.parts] == [
        "report_to_decision", "decision_to_dispatch", "travel", "on_scene", "report_to_close"
    ]
    assert all(p.n == 0 and p.mean_s is None and p.median_s is None and p.min_s is None and p.max_s is None
               for p in out.parts + out.travel_by_zone)
    assert [f.zone for f in out.fairness] == list(Zone) and len(out.travel_by_zone) == 5
    assert all(f.cases == f.responses == f.held == 0 and f.mean_response_s is None and not f.enough_data
               for f in out.fairness)
    assert out.first_recorded_at is None and out.last_recorded_at is None and out.per_day == []
    assert out.units_now == units() and out.fairness_minimum == FAIRNESS_MINIMUM == 30
    assert out.policy_checks == []
    assert [c.key for c in out.policy_results] == ["allowed", "held", "escalated", "rejected"]
    assert sum(c.n for c in out.by_type + out.by_zone + out.by_priority + out.by_origin) == 0


def test_the_five_parts_are_measured_in_simulated_seconds():
    out = summarise(data_of(stored_case(1)), units())
    values = {p.key: p for p in out.parts}
    assert {k: (v.n, v.mean_s) for k, v in values.items()} == {
        "report_to_decision": (1, 10.0),
        "decision_to_dispatch": (1, 1.0),
        "travel": (1, 60.0),
        "on_scene": (1, 45.0),
        "report_to_close": (1, 117.0),
    }
    north = next(d for d in out.travel_by_zone if d.key == "north")
    assert (north.n, north.median_s, north.min_s, north.max_s) == (1, 60.0, 60.0, 60.0)
    assert next(d for d in out.travel_by_zone if d.key == "south").n == 0


def test_a_case_without_a_trip_is_not_in_any_time():
    out = summarise(data_of(stored_case(1), stored_case(2, responded=False, closed=False)), units())
    assert out.cases == 2 and all(p.n == 1 for p in out.parts[:4])
    assert next(p for p in out.parts if p.key == "report_to_close").n == 1


def test_average_and_middle_are_of_the_sample():
    cases = [stored_case(i, case={"closed_at": at(100 + 20 * i)}) for i in (1, 2, 3)]
    close = next(p for p in summarise(data_of(*cases), units()).parts if p.key == "report_to_close")
    assert (close.n, close.mean_s, close.median_s, close.min_s, close.max_s) == (3, 140.0, 140.0, 120.0, 160.0)


def test_a_time_that_would_be_negative_is_left_out():
    broken = stored_case(1, decision={"decided_at": at(-5)})
    out = summarise(data_of(broken), units())
    assert next(p for p in out.parts if p.key == "report_to_decision").n == 0


def test_fairness_needs_thirty_responses_and_gives_counts_not_a_verdict():
    for responses, enough in ((FAIRNESS_MINIMUM - 1, False), (FAIRNESS_MINIMUM, True)):
        out = summarise(data_of(*[stored_case(i) for i in range(1, responses + 1)]), units())
        north = next(f for f in out.fairness if f.zone == Zone.NORTH)
        assert (north.cases, north.responses, north.enough_data) == (responses, responses, enough)
        assert north.mean_response_s == 72.0  # from the report to the first arrival
        south = next(f for f in out.fairness if f.zone == Zone.SOUTH)
        assert south.cases == 0 and south.mean_response_s is None and not south.enough_data
        assert not {"verdict", "difference", "percent"} & set(north.model_dump())


def test_a_rejected_report_is_left_out_of_fairness_but_counted_as_a_case():
    rejected = stored_case(2, responded=False, decision={"policy_result": "rejected"}, row={"policy_result": "rejected"})
    out = summarise(data_of(stored_case(1), rejected), units())
    north = next(f for f in out.fairness if f.zone == Zone.NORTH)
    assert north.cases == 1 and out.cases == 2
    assert next(c for c in out.policy_results if c.key == "rejected").n == 1


def test_a_case_nobody_could_read_has_no_zone_in_any_count():
    unread = stored_case(1, responded=False, case={"zone": None, "incident_type": None, "first_seen": None},
                         row={"zone": None, "incident_type": None, "policy_result": "rejected"},
                         decision={"policy_result": "rejected"})
    out = summarise(data_of(unread), units())
    assert out.cases == 1 and sum(c.n for c in out.by_zone + out.by_type) == 0
    assert all(f.cases == 0 for f in out.fairness)


def test_overrides_count_as_human_actions_and_not_as_policy_results():
    held = stored_case(1, responded=False, row={"policy_result": "held"}, decision={"policy_result": "held"})
    signed = stored_case(1, responded=False, row={"policy_result": "held", "override_type": "ASSIGN_RESOURCES", "rid": 9})
    out = summarise(data_of(held, signed), units())
    assert out.decisions == 2 and out.cases == 1
    assert {c.key: c.n for c in out.policy_results}["held"] == 1
    assert {c.key: c.n for c in out.human_actions}["ASSIGN_RESOURCES"] == 1
    assert (out.cases_held, out.cases_changed_by_person) == (1, 1)
    assert {c.key: c.n for c in out.by_priority}["HIGH"] == 1  # one case, counted once


def test_a_filler_priority_is_not_counted_as_a_decided_priority():
    rejected = stored_case(1, responded=False, row={"policy_result": "rejected", "state": "REJECTED_INPUT", "priority": "LOW"},
                           decision={"policy_result": "rejected", "state": "REJECTED_INPUT"})
    model_failure = stored_case(2, responded=False, row={"policy_result": "held", "state": "MODEL_DEGRADED", "priority": "LOW"},
                                decision={"policy_result": "held", "state": "MODEL_DEGRADED", "priority": "LOW"})
    # a person who sets the priority of a held case decides it; a person who only signs does not
    decided = stored_case(3, responded=False, row={"policy_result": "held", "state": "OVERRIDE_ACTIVE", "priority": "MEDIUM",
                                                    "override_type": "CHANGE_PRIORITY", "rid": 30},
                          decision={"policy_result": "held", "state": "MODEL_DEGRADED", "priority": "LOW"})
    data = data_of(rejected, model_failure, decided, stored_case(4))
    data["decisions"].append({"run": "r-1", "incident_id": "inc-00003", "decision_id": "dec-30", "decided_at": at(30),
                              "override_type": "CHANGE_PRIORITY", "policy_result": "held", "state": "OVERRIDE_ACTIVE"})
    out = summarise(data, units())
    assert out.cases == 4
    assert {c.key: c.n for c in out.by_priority} == {"LOW": 0, "MEDIUM": 1, "HIGH": 1, "CRITICAL": 0}


def test_a_held_model_failure_with_a_real_priority_counts_as_decided():
    # only the traffic or anomaly model failed: policy kept the classifier's priority
    partly = stored_case(1, responded=False, row={"policy_result": "held", "state": "MODEL_DEGRADED", "priority": "HIGH"},
                         decision={"policy_result": "held", "state": "MODEL_DEGRADED", "priority": "HIGH"})
    assert {c.key: c.n for c in summarise(data_of(partly), units()).by_priority}["HIGH"] == 1


def test_counts_by_day_use_the_real_date_of_the_row():
    a = stored_case(1)
    b = stored_case(2, row={"recorded_at": "2026-12-26T00:00:01+00:00"})
    out = summarise(data_of(a, b), units())
    assert [(c.key, c.n) for c in out.per_day] == [("2026-12-25", 1), ("2026-12-26", 1)]
    assert out.first_recorded_at == datetime.fromisoformat("2026-12-25T08:00:00+00:00")
    assert out.last_recorded_at == datetime.fromisoformat("2026-12-26T00:00:01+00:00")


def test_times_of_a_real_run_come_from_the_trip_events():
    engine = make_engine()
    engine.simulation.start(1, 1)
    execution = Execution(engine)
    rec = HistoryRecorder(engine, execution, FeedMode.MOCK)
    execution.enable(16)
    d = report(engine, point=(34.007, 71.575))
    for _ in range(3000):
        execution.tick(1)
        with engine.lock:
            rec.capture()
        if engine.simulation.incidents[d.incident_id].lifecycle.value == "resolved":
            break
    rec.flush()
    out = summarise(rec.store.analytics_data(Filters(), rec.run), units())
    assert [p.n for p in out.parts] == [1, 1, 1, 1, 1]
    parts = {p.key: p.mean_s for p in out.parts}
    assert parts["report_to_decision"] == 0.0 and parts["on_scene"] == 46.0  # from arrival: one step, then the 45 s of a fire
    assert parts["travel"] > 0 and parts["report_to_close"] > parts["travel"] + parts["on_scene"]
    central = next(f for f in out.fairness if f.zone == Zone.CENTRAL)
    assert (central.cases, central.responses, central.enough_data) == (1, 1, False)
    rec.close()


def test_held_is_counted_from_the_policy_decision_even_when_the_filter_shows_only_the_signed_rows():
    held = stored_case(1, responded=False, row={"policy_result": "held", "override_type": "ASSIGN_RESOURCES", "rid": 9},
                       decision={"policy_result": "held"})
    out = summarise(data_of(held), units())  # the rows that match are the signed ones only
    assert out.cases_held == 1 and next(f for f in out.fairness if f.zone == Zone.NORTH).held == 1


def test_a_priority_that_a_person_set_stays_after_a_later_signature():
    case = stored_case(1, responded=False, row={"policy_result": "rejected", "state": "OVERRIDE_ACTIVE", "priority": "HIGH",
                                                 "override_type": "ESCALATE_TO_HUMAN", "rid": 20},
                       decision={"policy_result": "rejected", "state": "REJECTED_INPUT"})
    first = {"run": "r-1", "incident_id": "inc-00001", "decision_id": "dec-9", "decided_at": at(20),
             "override_type": "CHANGE_PRIORITY", "policy_result": "rejected", "state": "OVERRIDE_ACTIVE"}
    data = data_of(case)
    data["decisions"].append(first)
    assert {c.key: c.n for c in summarise(data, units()).by_priority}["HIGH"] == 1


def test_travel_is_measured_from_the_last_start_when_a_trip_was_cancelled_and_made_again():
    one = stored_case(1)
    base = one["trips"][0]
    extra = [
        {**base, "sequence": 1, "phase": "travelling", "time": at(12)},
        {**base, "sequence": 2, "phase": "cancelled", "time": at(20)},
        {**base, "sequence": 3, "phase": "travelling", "time": at(300)},
        {**base, "sequence": 4, "phase": "arrived", "time": at(330)},
    ]
    one["trips"] = extra
    travel = next(p for p in summarise(data_of(one), units()).parts if p.key == "travel")
    assert travel.mean_s == 30.0
