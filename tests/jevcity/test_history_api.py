"""The history, analytics, check, audit-chain and health routes."""
from __future__ import annotations

import sqlite3
import threading
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from jevcity.api.app import build_engine, create_app
from jevcity.schemas import IncidentType, ResourceType, SeverityHint, Zone

KARACHI = {"lat": 24.86, "lon": 67.01}
CHECK_NAMES = [
    "Report is complete and readable",
    "Inside the service area",
    "Reports agree",
    "Critical only with two model signals",
    "Laya cannot raise a case to Critical",
    "Laya did not ask for a person",
    "Overall confidence is at least 0.60",
    "A suitable unit is free",
]


def start(client):
    assert client.post("/api/simulation/start", json={"session_seed": 42, "scenario_seed": 7}).status_code == 200


def inject(client, **body) -> dict:
    body = {"incident_type": "fire", "zone": "east", "severity": "severe", **body}
    response = client.post("/api/simulation/incident", json=body)
    assert response.status_code == 200, response.text
    return response.json()


def held(client, **body) -> str:
    """A report far outside the service area: policy holds it for a person."""
    return inject(client, zone="north", **KARACHI, **body)["decision_ids"][0]


def sign(client, decision_id, kind="MARK_DATA_UNTRUSTED", **body):
    response = client.post(
        "/api/overrides",
        json={"operator_id": "op-1", "decision_id": decision_id, "override_type": kind,
              "reason": "A person looked at it", "reason_code": "EXTERNAL_CONTEXT", **body},
    )
    assert response.status_code == 200, response.text
    return response.json()["decision_id"]


def listing(client, **params):
    response = client.get("/api/history/decisions", params=params)
    assert response.status_code == 200, response.text
    return response.json()


def uid_of(client, decision_id):
    return next(r["uid"] for r in listing(client, limit=500)["rows"] if r["decision_id"] == decision_id)


def recorder_of(engine):
    return engine.on_record.__self__


# --- the list ---------------------------------------------------------------


def test_the_list_is_newest_first_and_total_equals_the_rows_over_all_pages(client):
    start(client)
    ids = [inject(client)["decision_ids"][0] for _ in range(7)]
    body = listing(client)
    assert (body["total"], body["limit"], body["offset"]) == (7, 50, 0)
    assert [r["decision_id"] for r in body["rows"]] == ids[::-1]
    seen = []
    for offset in (0, 3, 6, 9):
        page = listing(client, limit=3, offset=offset)
        assert page["total"] == 7 and (page["limit"], page["offset"]) == (3, offset)
        seen += [r["decision_id"] for r in page["rows"]]
    assert seen == ids[::-1] and len(set(seen)) == 7


def test_a_row_says_what_policy_decided_and_who_signed(client):
    start(client)
    decision_id = held(client)
    signed = sign(client, decision_id, "CHANGE_PRIORITY", new_priority="LOW")
    new, old = listing(client)["rows"]
    assert (old["decision_id"], old["policy_result"], old["latest"], old["supersedes"]) == (decision_id, "held", False, None)
    assert (new["decision_id"], new["override_type"], new["override_by"], new["policy_result"]) == (
        signed, "CHANGE_PRIORITY", "op-1", "held")
    assert new["supersedes"] == decision_id and new["latest"] and new["current_run"]
    assert new["laya_priority"] == old["laya_priority"] and old["laya_priority"] is not None
    assert old["override_type"] is None and old["case_state"] == "open"


@pytest.mark.parametrize(
    "param,field",
    [("type", "incident_type"), ("zone", "zone"), ("policy", "policy_result"), ("origin", "origin")],
)
def test_each_filter_keeps_exactly_the_matching_rows(client, param, field):
    start(client)
    inject(client)
    inject(client, incident_type="accident", zone="north", severity="moderate")
    held(client)
    allrows = listing(client)["rows"]
    values = {r[field] for r in allrows}
    assert len(values) >= 2 or param == "origin"
    for value in values:
        got = listing(client, **{param: value})
        assert [r["uid"] for r in got["rows"]] == [r["uid"] for r in allrows if r[field] == value]
        assert got["total"] == len(got["rows"])


def test_human_status_run_and_date_filters(client):
    start(client)
    decision_id = held(client)
    sign(client, decision_id)
    inject(client)
    everything = listing(client)["rows"]
    assert len(listing(client, human="yes")["rows"]) == 1
    assert len(listing(client, human="no")["rows"]) == 2
    assert len(listing(client, status="open")["rows"]) == len(everything) == 3
    assert listing(client, status="closed")["total"] == listing(client, status="unfinished")["total"] == 0
    assert listing(client, run="current")["total"] == 3
    today = datetime.now(UTC).date()
    assert listing(client, **{"from": today.isoformat(), "to": today.isoformat()})["total"] == 3
    tomorrow = (today + timedelta(days=1)).isoformat()
    assert listing(client, **{"from": tomorrow})["total"] == 0
    assert listing(client, to=(today - timedelta(days=1)).isoformat())["total"] == 0


def test_search_matches_ids_units_names_and_places_and_treats_wildcards_as_text(client):
    start(client)
    first = inject(client, notes="Hayatabad_phase 3")
    second = inject(client, notes="100% sure", incident_type="accident")
    sign(client, second["decision_ids"][0], operator_id="Amina Khan")
    unit = client.get("/api/history/decisions/" + uid_of(client, first["decision_ids"][0])).json()["decision"][
        "assigned_resource_ids"][0]
    ids = lambda **p: {r["decision_id"] for r in listing(client, **p)["rows"]}  # noqa: E731
    assert ids(q=first["incident_id"].upper()) == {first["decision_ids"][0]}
    assert ids(q=first["decision_ids"][0]) == {first["decision_ids"][0]}
    assert first["decision_ids"][0] in ids(q=unit)
    assert len(ids(q="AMINA KHAN")) == 1
    assert ids(q="hayatabad_phase") == {first["decision_ids"][0]}
    assert listing(client, q="%")["total"] == 2 and listing(client, q="_")["total"] == 1
    assert listing(client, q="nothing like this")["total"] == 0
    assert listing(client, q="east")["total"] >= 1  # the zone is a place


@pytest.mark.parametrize(
    "params",
    [
        {"type": "tornado"}, {"zone": "moon"}, {"policy": "maybe"}, {"human": "maybe"}, {"status": "lost"},
        {"origin": "dream"}, {"run": "all"}, {"from": "2026-13-01"}, {"from": "20261225"}, {"to": "yesterday"},
        {"from": "2026-12-25T10:00"}, {"limit": 0}, {"limit": 501}, {"offset": -1}, {"limit": "x"},
    ],
)
def test_bad_values_are_refused_with_422(client, params):
    assert client.get("/api/history/decisions", params=params).status_code == 422


# --- one record ---------------------------------------------------------------


def test_a_record_page_has_the_report_the_checks_and_the_audit_entries(client):
    start(client)
    decision_id = held(client)
    detail = client.get("/api/history/decisions/" + uid_of(client, decision_id)).json()
    assert detail["row"]["decision_id"] == decision_id == detail["decision"]["decision_id"]
    assert detail["incident"]["incident_id"] == detail["row"]["incident_id"]
    assert len(detail["reports"]) == 1 and len(detail["validations"]) == 1
    assert [c["name"] for c in detail["checks"]] == CHECK_NAMES
    assert detail["checks_decision_id"] == decision_id
    assert [c["result"] for c in detail["checks"]][1] == "review"  # outside the service area
    assert [r["decision_id"] for r in detail["case_rows"]] == [decision_id]
    assert detail["trip"] == [] and detail["closed_at"] is None and detail["audit_available"] is True
    assert [(a["action"], a["decision_id"]) for a in detail["audit"]] == [("DECISION_EMITTED", decision_id)]


def test_an_override_page_shows_the_checks_of_the_decision_it_replaced(client):
    start(client)
    decision_id = held(client)
    signed = sign(client, decision_id)
    original = client.get("/api/history/decisions/" + uid_of(client, decision_id)).json()
    detail = client.get("/api/history/decisions/" + uid_of(client, signed)).json()
    assert detail["row"]["override_type"] == "MARK_DATA_UNTRUSTED"
    assert detail["checks_decision_id"] == decision_id
    assert detail["checks"] == original["checks"]
    assert [r["decision_id"] for r in detail["case_rows"]] == [decision_id, signed]  # oldest first
    assert [r["decision_id"] for r in original["case_rows"]] == [decision_id, signed]
    entries = [(a["action"], a["decision_id"]) for a in detail["audit"]]
    assert entries == [("DECISION_EMITTED", decision_id), ("OVERRIDE_APPLIED", decision_id)]


def test_an_unknown_record_is_404(client):
    assert client.get("/api/history/decisions/nope.dec-000001").status_code == 404


def test_a_reset_keeps_the_earlier_run_and_shows_its_open_case_as_unfinished(client):
    start(client)
    old = inject(client)["decision_ids"][0]
    assert client.post("/api/simulation/reset", json={"session_seed": 1, "scenario_seed": 1}).status_code == 200
    new = inject(client)["decision_ids"][0]
    rows = {r["decision_id"]: r for r in listing(client)["rows"]}
    assert rows[old]["run"] != rows[new]["run"] and rows[old]["uid"] != rows[new]["uid"]
    assert (rows[old]["current_run"], rows[old]["case_state"]) == (False, "unfinished")
    assert (rows[new]["current_run"], rows[new]["case_state"]) == (True, "open")
    assert [r["decision_id"] for r in listing(client, run="current")["rows"]] == [new]
    assert [r["decision_id"] for r in listing(client, status="unfinished")["rows"]] == [old]
    assert client.get("/api/history/decisions/" + rows[old]["uid"]).status_code == 200


def test_what_if_adds_nothing(client):
    start(client)
    inject(client)
    before = listing(client)
    for scenario in ("remove_one_ambulance", "close_road", "second_emergency"):
        assert client.post("/api/what-if/run", json={"scenario": scenario}).status_code == 200
    assert listing(client) == before


def test_held_cases_are_still_counted_when_the_filter_keeps_only_the_signed_rows(client):
    start(client)
    for _ in range(2):
        sign(client, held(client))
    assert client.get("/api/analytics", params={"human": "yes"}).json()["cases_held"] == 2


def test_a_report_nobody_could_read_shows_no_made_up_type_or_zone(client):
    start(client)
    response = client.post("/api/simulation/bad-data", json={"mode": "out_of_range"})
    assert response.status_code == 200
    row = listing(client)["rows"][0]
    assert (row["policy_result"], row["incident_type"], row["zone"]) == ("rejected", None, None)
    detail = client.get("/api/history/decisions/" + row["uid"]).json()
    assert detail["incident"] is None and detail["reports"] == [] and len(detail["validations"]) == 1
    assert [c["result"] for c in detail["checks"]] == ["failed"] + ["not_applicable"] * 7
    body = client.get("/api/analytics").json()
    assert body["cases"] == 1 and sum(c["n"] for c in body["by_type"] + body["by_zone"]) == 0
    assert all(f["cases"] == 0 for f in body["fairness"])


def test_a_case_that_a_person_closes_says_so_and_when(client):
    start(client)
    decision_id = inject(client)["decision_ids"][0]
    incident_id = listing(client)["rows"][0]["incident_id"]
    done = client.post(f"/api/incidents/{incident_id}/resolve", json={"operator_id": "op-2", "reason": "Done"})
    assert done.status_code == 200
    row = listing(client, status="closed")["rows"][0]
    assert (row["decision_id"], row["case_state"], row["closed_how"]) == (decision_id, "closed", "closed_by_person")
    detail = client.get("/api/history/decisions/" + row["uid"]).json()
    assert detail["closed_at"] is not None
    # the entry of the closing names the newest decision of the case
    assert [a["action"] for a in detail["audit"]] == ["DECISION_EMITTED", "INCIDENT_RESOLVED"]


def test_a_case_that_a_person_rejects_says_so(client):
    start(client)
    decision_id = inject(client)["decision_ids"][0]
    signed = sign(
        client, decision_id, "DISMISS_INCIDENT", impact_ack=True, context_code="SCENE_REPORT",
    )
    rows = {r["decision_id"]: r for r in listing(client)["rows"]}
    assert rows[signed]["closed_how"] == "dismissed" and rows[decision_id]["case_state"] == "closed"
    assert rows[signed]["unit_ids"] == [] and rows[decision_id]["unit_ids"] != []  # the original keeps its units


def test_every_way_of_making_a_decision_reaches_the_history(client, engine):
    """The hook and `capture` swallow their errors, so other tests would stay green if they broke."""
    start(client)
    first = inject(client)["incident_id"]
    inject(client, incident_type="accident", zone="north", severity="moderate")
    assert client.post("/api/policy/position", json={"position": "EQUITY", "reoptimise_active": True}).status_code == 200
    assert client.post("/api/simulation/sybil", json={}).status_code == 200
    assert client.post("/api/simulation/bad-data", json={"mode": "conflicting_reports", "target_incident_id": first}).status_code == 200
    assert client.post("/api/simulation/second-emergency", json={}).status_code == 200
    listing(client)
    status = recorder_of(engine).status()
    assert status.capture_error is None and status.dropped == 0 and status.last_error is None
    assert listing(client, run="current")["total"] == len(engine.decision_history) >= 6


# --- the checks of a live case --------------------------------------------------


def test_the_checks_of_a_live_case(client, engine):
    start(client)
    decision_id = held(client)
    incident_id = listing(client)["rows"][0]["incident_id"]
    body = client.get(f"/api/incidents/{incident_id}/checks").json()
    assert (body["incident_id"], body["decision_id"]) == (incident_id, decision_id)
    assert [c["name"] for c in body["checks"]] == CHECK_NAMES
    signed = sign(client, decision_id)
    after = client.get(f"/api/incidents/{incident_id}/checks").json()
    assert after["decision_id"] == decision_id and after["checks"] == body["checks"] and signed != decision_id


def test_a_case_without_a_decision_has_no_checks_and_an_unknown_one_is_404(client, engine):
    start(client)
    assert client.get("/api/incidents/inc-99999/checks").status_code == 404
    with engine.lock:
        incident_id = engine.simulation.inject_incident(IncidentType.FIRE, Zone.EAST, SeverityHint.SEVERE)
    assert client.get(f"/api/incidents/{incident_id}/checks").json() == {
        "incident_id": incident_id, "decision_id": None, "checks": []}


# --- analytics -------------------------------------------------------------------


def test_analytics_without_history_has_no_value_and_all_five_zones(client):
    body = client.get("/api/analytics").json()
    assert (body["decisions"], body["cases"], body["runs"]) == (0, 0, 0)
    assert body["policy_checks"] == []
    assert all(p["n"] == 0 and p["mean_s"] is None for p in body["parts"])
    assert [f["zone"] for f in body["fairness"]] == ["north", "south", "east", "west", "central"]
    assert all(not f["enough_data"] for f in body["fairness"]) and body["fairness_minimum"] == 30
    assert sum(u["total"] for u in body["units_now"]) == 17


def test_analytics_counts_cases_and_follows_the_filters(client, engine):
    start(client)
    inject(client)
    inject(client, incident_type="accident", zone="north", severity="moderate")
    decision_id = held(client)
    sign(client, decision_id)
    body = client.get("/api/analytics").json()
    assert (body["decisions"], body["cases"], body["runs"]) == (4, 3, 1)
    assert body["cases_held"] == 1 and body["cases_changed_by_person"] == 1
    assert {c["key"]: c["n"] for c in body["human_actions"]}["MARK_DATA_UNTRUSTED"] == 1
    assert sum(c["n"] for c in body["policy_results"]) == 3  # the signed override is not a policy result
    assert {c["key"]: c["n"] for c in body["by_origin"]} == {"demo": 3, "live_feed": 0, "entered": 0}
    assert body["per_day"][0]["n"] == 4 and body["first_recorded_at"] and body["last_recorded_at"]
    assert body["units_now"] == [
        {"type": t, "total": n, "in_use": used, "offline": 0}
        for t, n, used in _pool_counts(engine)
    ]
    only_fire = client.get("/api/analytics", params={"type": "fire"}).json()
    assert only_fire["cases"] == 2 and {c["key"]: c["n"] for c in only_fire["by_type"]}["accident"] == 0
    assert client.get("/api/analytics", params={"type": "tornado"}).status_code == 422
    assert client.get("/api/analytics", params={"limit": 5}).status_code == 200  # extra values are ignored


def test_the_check_counts_equal_what_the_per_incident_endpoint_says(client):
    start(client)
    inject(client)
    inject(client, incident_type="accident", zone="north", severity="moderate")
    decision_id = held(client)
    sign(client, decision_id)  # the override runs no checks: the case counts with the decision it replaced
    assert client.post("/api/simulation/bad-data", json={"mode": "out_of_range"}).status_code == 200
    incident_ids = {r["incident_id"] for r in listing(client, limit=500)["rows"]}
    assert len(incident_ids) == 4
    expected = {}
    for incident_id in incident_ids:
        for check in client.get(f"/api/incidents/{incident_id}/checks").json()["checks"]:
            expected.setdefault((check["id"], check["name"]), {"passed": 0, "review": 0, "failed": 0, "not_applicable": 0})
            expected[(check["id"], check["name"])][check["result"]] += 1
    counts = client.get("/api/analytics").json()["policy_checks"]
    assert [c["name"] for c in counts] == CHECK_NAMES
    assert {(c["id"], c["name"]): {k: c[k] for k in ("passed", "review", "failed", "not_applicable")} for c in counts} == expected
    assert all(sum(c[k] for k in ("passed", "review", "failed", "not_applicable")) == 4 for c in counts)
    only_held = client.get("/api/analytics", params={"policy": "held"}).json()["policy_checks"]
    assert all(sum(c[k] for k in ("passed", "review", "failed", "not_applicable")) == 1 for c in only_held)
    assert next(c for c in only_held if c["name"] == "Inside the service area")["review"] == 1


def _pool_counts(engine):
    pool = engine.simulation.pool.all()
    return [
        (t.value, sum(1 for r in pool if r.type == t), sum(1 for r in pool if r.type == t and r.status in ("assigned", "busy")))
        for t in ResourceType
    ]


# --- the audit chain ----------------------------------------------------------------


def test_the_chain_is_checked_afresh_and_paged_newest_first(client):
    start(client)
    for _ in range(5):
        inject(client)
    body = client.get("/api/audit/chain").json()
    assert body["ok"] is True and body["broken_at"] is None and body["entry_count"] == body["total"] == 5
    assert [r["position"] for r in body["rows"]] == [5, 4, 3, 2, 1]
    assert all(r["result"] == "ok" and r["entry"]["entry_id"] == r["entry_id"] for r in body["rows"])
    page = client.get("/api/audit/chain", params={"limit": 2, "offset": 1}).json()
    assert [r["position"] for r in page["rows"]] == [4, 3] and page["total"] == 5
    found = client.get("/api/audit/chain", params={"q": "DECISION_EMITTED"}).json()
    assert found["total"] == 5 and found["entry_count"] == 5
    assert client.get("/api/audit/chain", params={"q": "aud-000003"}).json()["rows"][0]["position"] == 3
    assert client.get("/api/audit/chain", params={"q": "no such text"}).json()["rows"] == []
    for params in ({"limit": 0}, {"limit": 501}, {"offset": -1}):
        assert client.get("/api/audit/chain", params=params).status_code == 422


def test_chain_search_matches_record_number_action_actor_decision_and_incident(client):
    start(client)
    decision_id = held(client)
    incident_id = listing(client)["rows"][0]["incident_id"]
    sign(client, decision_id)  # actor op-1, action OVERRIDE_APPLIED
    inject(client)

    def positions(q):
        return [r["position"] for r in client.get("/api/audit/chain", params={"q": q}).json()["rows"]]

    assert positions("3") == [3]  # the record number
    assert 2 in positions("2")  # and the numbers inside ids, as text
    assert positions("override_applied") == [2]
    assert positions("OP-1") == [2]
    assert positions("system") == [3, 1]  # the decisions were emitted by the system
    assert positions(decision_id) == [2, 1]
    assert positions(incident_id) == [2, 1]
    assert positions("A person looked at it") == []  # the reason text is not searched
    assert client.get("/api/audit/chain", params={"q": "OP-1"}).json()["total"] == 1


def test_an_empty_chain_is_ok_and_has_nothing_to_change_in_a_copy(client):
    body = client.get("/api/audit/chain").json()
    assert (body["ok"], body["entry_count"], body["rows"], body["total"]) == (True, 0, [], 0)
    assert client.post("/api/audit/verify-copy", json={}).status_code == 409


def test_a_test_on_a_copy_finds_the_change_and_leaves_the_stored_rows_alone(client, engine):
    start(client)
    for _ in range(5):
        inject(client)
    stored = engine.audit._conn.execute("SELECT * FROM audit_log ORDER BY rowid").fetchall()
    engine.audit._conn.execute("PRAGMA query_only = ON")  # the test must need no write at all
    try:
        default = client.post("/api/audit/verify-copy", json={}).json()
        assert default["changed_position"] == 3 and default["entry_count"] == 5
        picked = client.post("/api/audit/verify-copy", json={"position": 2}).json()
    finally:
        engine.audit._conn.execute("PRAGMA query_only = OFF")
    assert picked["changed_position"] == 2 and picked["changed_field"] == "reason"
    assert picked["detected"] is True and picked["broken_at"] == 2 and picked["real_chain_ok"] is True
    assert picked["changed_value"].startswith("[edited]") and len(picked["original_value"]) <= 40
    assert picked["changed_entry_id"] == "aud-000002"
    assert engine.audit._conn.execute("SELECT * FROM audit_log ORDER BY rowid").fetchall() == stored
    assert client.get("/api/audit/chain").json()["ok"] is True
    assert client.post("/api/audit/verify-copy", json={"position": 6}).status_code == 404
    assert client.post("/api/audit/verify-copy", json={"position": 0}).status_code == 422


def test_a_changed_row_in_the_audit_file_is_found_and_the_rows_after_it_cannot_be_proven(tmp_path):
    engine = build_engine(audit_path=tmp_path / "audit.db")
    with TestClient(create_app(engine)) as client:
        start(client)
        for _ in range(4):
            inject(client)
        with sqlite3.connect(tmp_path / "audit.db") as other:
            other.execute("DROP TRIGGER audit_no_update")
            other.execute("UPDATE audit_log SET reason = 'changed later' WHERE entry_id = 'aud-000002'")
        body = client.get("/api/audit/chain").json()
        assert body["ok"] is False and body["broken_at"] == 2
        assert [(r["position"], r["result"]) for r in body["rows"]] == [
            (4, "after_break"), (3, "after_break"), (2, "broken"), (1, "ok")]
        copy = client.post("/api/audit/verify-copy", json={"position": 3}).json()
        assert copy["real_chain_ok"] is False and copy["detected"] is False and copy["broken_at"] == 2
        # the record that is already broken proves nothing about a change to it; one before it does
        assert client.post("/api/audit/verify-copy", json={"position": 2}).json()["detected"] is False
        assert client.post("/api/audit/verify-copy", json={"position": 1}).json()["detected"] is True
    engine.audit.close()


# --- health -----------------------------------------------------------------------------


def test_health_names_its_checks_and_gives_no_path_or_secret(client):
    body = client.get("/api/health").json()
    assert [c["name"] for c in body["checks"]] == [
        "API", "Audit chain writes", "Decision history", "Policy engine", "Laya mode", "Data feeds",
        "Simulation clock"]
    assert body["status"] == "ok" and all(c["ok"] and c["detail"] for c in body["checks"])
    assert body["uptime_s"] >= 0 and datetime.fromisoformat(body["checked_at"])
    for check in body["checks"]:
        assert "/" not in check["detail"] and "\\" not in check["detail"] and ".db" not in check["detail"]
        assert "token" not in check["detail"].lower() and "password" not in check["detail"].lower()
    feeds = next(c for c in body["checks"] if c["name"] == "Data feeds")
    assert "simulated" in feeds["detail"].lower()


def test_health_follows_the_real_result_of_the_last_audit_write(client, engine, monkeypatch):
    from jevcity.audit.log import AuditLog

    def audit_check():
        body = client.get("/api/health").json()
        return body["status"], next(c for c in body["checks"] if c["name"] == "Audit chain writes")

    start(client)
    decision_id = inject(client)["decision_ids"][0]
    assert audit_check()[0] == "ok"
    real = AuditLog._append_locked
    monkeypatch.setattr(AuditLog, "_append_locked", lambda *a, **k: (_ for _ in ()).throw(OSError("disk full")))
    refused = client.post(
        "/api/overrides",
        json={"operator_id": "op-1", "decision_id": decision_id, "override_type": "MARK_DATA_UNTRUSTED",
              "reason": "x", "reason_code": "EXTERNAL_CONTEXT"},
    )
    assert refused.status_code == 503  # the engine flag stays false here, but the write failed
    status, check = audit_check()
    assert status == "degraded" and check["ok"] is False and "failed" in check["detail"]
    monkeypatch.setattr(AuditLog, "_append_locked", real)
    sign(client, decision_id)
    assert audit_check()[0] == "ok"


def test_health_does_not_call_a_count_of_dropped_records_all_saved(client, engine):
    recorder_of(engine)._dropped = 3
    check = next(c for c in client.get("/api/health").json()["checks"] if c["name"] == "Decision history")
    assert check["ok"] is False and "3 records were dropped" in check["detail"] and "All records are saved" not in check["detail"]


def test_removing_the_newest_audit_records_is_not_reported_as_intact(tmp_path):
    engine = build_engine(audit_path=tmp_path / "audit.db")
    with TestClient(create_app(engine)) as client:
        start(client)
        for _ in range(5):
            inject(client)
        listing(client)  # the history has now seen the newest hash
        assert client.get("/api/audit/chain").json()["newest_seen_missing"] is False
        with sqlite3.connect(tmp_path / "audit.db") as other:
            other.execute("DROP TRIGGER audit_no_delete")
            other.execute("DELETE FROM audit_log WHERE entry_id IN ('aud-000004', 'aud-000005')")
        body = client.get("/api/audit/chain").json()
        assert body["ok"] is True and body["entry_count"] == 3  # what is there still links
        assert body["newest_seen_missing"] is True
        health = client.get("/api/health").json()
        check = next(c for c in health["checks"] if c["name"] == "Audit chain writes")
        assert health["status"] == "degraded" and check["ok"] is False
        assert "newest record that the history saw is not in the audit file" in check["detail"]
    engine.audit.close()


def test_a_hash_of_an_earlier_run_counts_only_for_an_audit_file(client, engine, tmp_path):
    start(client)
    inject(client)
    assert client.post("/api/simulation/reset", json={"session_seed": 1, "scenario_seed": 1}).status_code == 200
    inject(client)
    recorder = recorder_of(engine)
    with recorder.store.lock:  # make the earlier run's hash a hash that the audit does not have
        recorder.store._connection().execute("UPDATE runs SET audit_hash = 'sha256:nope' WHERE run != ?", [recorder.run])
    assert client.get("/api/audit/chain").json()["newest_seen_missing"] is False  # a throwaway audit log: no alarm


def test_a_damaged_audit_row_is_broken_not_an_error(tmp_path):
    engine = build_engine(audit_path=tmp_path / "audit.db")
    with TestClient(create_app(engine)) as client:
        start(client)
        for _ in range(3):
            inject(client)
        with sqlite3.connect(tmp_path / "audit.db") as other:
            other.execute("DROP TRIGGER audit_no_update")
            other.execute("UPDATE audit_log SET reason = CAST(X'ff61' AS TEXT) WHERE entry_id = 'aud-000002'")
            other.execute("UPDATE audit_log SET entry_id = NULL WHERE entry_id = 'aud-000003'")
        body = client.get("/api/audit/chain")
        assert body.status_code == 200 and body.json()["ok"] is False and body.json()["broken_at"] == 2
        assert {r["position"]: r["entry_id"] for r in body.json()["rows"]}[3] is None
        assert client.post("/api/audit/verify-copy", json={"position": 1}).status_code == 200
        assert client.post("/api/audit/verify-copy", json={"position": 3}).status_code == 200
        assert client.get("/api/audit/chain", params={"q": "none"}).json()["total"] == 0
    engine.audit.close()


def test_odd_but_valid_input_is_not_a_500(client):
    assert client.get("/api/history/decisions", params={"offset": 10**20}).status_code == 422
    assert client.get("/api/audit/chain", params={"q": "\u00b2"}).status_code == 200
    assert client.get("/api/history/decisions", params={"q": "\u00b2"}).status_code == 200


def test_health_says_live_mode_is_selected_until_the_model_is_loaded(client, engine):
    from jevcity.decision_engine.laya_adapter.adapter import LayaAdapter
    from jevcity.schemas import LayaMode

    engine.adapter = LayaAdapter(mode=LayaMode.LIVE)
    check = next(c for c in client.get("/api/health").json()["checks"] if c["name"] == "Laya mode")
    assert "Live mode is selected" in check["detail"] and "runs in this process" not in check["detail"]


def test_a_rejected_report_does_not_hide_a_failed_laya_answer_in_health(client, engine):
    from jevcity.decision_engine.laya_adapter.adapter import LayaAdapter
    from jevcity.schemas import LayaMode

    def laya_check():
        return next(c for c in client.get("/api/health").json()["checks"] if c["name"] == "Laya mode")

    start(client)
    inject(client)
    answered = engine.decision_history[-1]
    failed = answered.laya.model_copy(update={"status": type(answered.laya.status)("timeout")})
    engine.decision_history[-1] = answered.model_copy(update={"laya": failed})
    engine.adapter = LayaAdapter(mode=LayaMode.LIVE)
    engine.adapter.health = lambda: {"live_agent_loaded": True}
    before = laya_check()
    assert before["ok"] is False
    assert client.post("/api/simulation/bad-data", json={"mode": "out_of_range"}).status_code == 200
    assert engine.decision_history[-1].laya is None
    assert laya_check() == before


def test_the_checks_of_an_older_decision_do_not_use_a_later_report(client, engine):
    start(client)
    first = inject(client)
    assert client.post(
        "/api/simulation/bad-data", json={"mode": "adversarial_notes", "target_incident_id": first["incident_id"]}
    ).status_code == 200
    rows = {r["decision_id"]: r for r in listing(client)["rows"]}
    old, new = first["decision_ids"][0], max(rows)
    assert old != new
    old_text = client.get("/api/history/decisions/" + rows[old]["uid"]).json()["checks"][0]["detail"]
    new_text = client.get("/api/history/decisions/" + rows[new]["uid"]).json()["checks"][0]["detail"]
    assert old_text == "The report passed the input checks." and "soft warning" in new_text


def test_a_locked_history_file_shows_in_health_and_the_override_still_works(tmp_path):
    engine = build_engine(audit_path=tmp_path / "audit.db")
    with TestClient(create_app(engine)) as client:
        start(client)
        decision_id = held(client)
        listing(client)  # a read saves what is waiting, so the file exists now
        other = sqlite3.connect(tmp_path / "audit-history.db", isolation_level=None)
        other.execute("BEGIN IMMEDIATE")
        try:
            signed = sign(client, decision_id)  # the engine and the audit go on
            body = client.get("/api/health").json()
            check = next(c for c in body["checks"] if c["name"] == "Decision history")
            assert body["status"] == "degraded" and check["ok"] is False
            assert "database is locked" in check["detail"] and "waiting" in check["detail"]
            assert str(tmp_path) not in client.get("/api/health").text
            assert client.get("/api/history/decisions").status_code == 503
        finally:
            other.execute("ROLLBACK")
            other.close()
        rows = listing(client)["rows"]
        assert {r["decision_id"] for r in rows} == {decision_id, signed}
        assert client.get("/api/health").json()["status"] == "ok"
        assert client.get("/api/audit/chain").json()["ok"] is True
    engine.audit.close()


def test_a_read_only_history_file_shows_in_health_and_the_override_still_works(tmp_path):
    engine = build_engine(audit_path=tmp_path / "audit.db")
    with TestClient(create_app(engine)) as client:
        start(client)
        decision_id = held(client)
        listing(client)
        recorder_of(engine).store.close()
        files = [tmp_path / name for name in ("audit-history.db", "audit-history.db-wal", "audit-history.db-shm")]
        files[0].chmod(0o444)
        for side in files[1:]:
            side.unlink(missing_ok=True)
        try:
            signed = sign(client, decision_id)
            check = next(c for c in client.get("/api/health").json()["checks"] if c["name"] == "Decision history")
            assert check["ok"] is False and "readonly" in check["detail"] and str(tmp_path) not in check["detail"]
            assert client.get("/api/audit/chain").json()["entry_count"] == 2  # the audit has both entries
        finally:
            for path in files:
                if path.exists():
                    path.chmod(0o644)
        recorder_of(engine).flush()  # the first try after the fix closes the old read-only connection
        assert {r["decision_id"] for r in listing(client)["rows"]} == {decision_id, signed}
    engine.audit.close()


def test_an_audit_row_that_cannot_be_read_has_no_entry_and_breaks_the_chain(tmp_path):
    engine = build_engine(audit_path=tmp_path / "audit.db")
    with TestClient(create_app(engine)) as client:
        start(client)
        for _ in range(3):
            inject(client)
        with sqlite3.connect(tmp_path / "audit.db") as other:
            other.execute("DROP TRIGGER audit_no_update")
            other.execute("UPDATE audit_log SET payload = 'not json' WHERE entry_id = 'aud-000002'")
        body = client.get("/api/audit/chain").json()
        assert body["ok"] is False and body["broken_at"] == 2
        broken = next(r for r in body["rows"] if r["position"] == 2)
        assert broken["entry"] is None and broken["entry_id"] == "aud-000002" and broken["result"] == "broken"
    engine.audit.close()


def test_a_history_file_of_a_newer_version_is_a_clear_error_and_not_a_crash(tmp_path):
    with sqlite3.connect(tmp_path / "audit-history.db") as conn:
        conn.execute("PRAGMA user_version = 99")
    engine = build_engine(audit_path=tmp_path / "audit.db")
    with TestClient(create_app(engine)) as client:
        before = next(c for c in client.get("/api/health").json()["checks"] if c["name"] == "Decision history")
        assert before["ok"] is False and "newer version" in before["detail"]  # even with nothing waiting
        start(client)
        assert inject(client)["decision_ids"]  # the engine goes on
        body = client.get("/api/health").json()
        check = next(c for c in body["checks"] if c["name"] == "Decision history")
        assert check["ok"] is False and "newer version" in check["detail"] and body["status"] == "degraded"
        response = client.get("/api/history/decisions")
        assert response.status_code == 503 and "newer version" in response.json()["detail"]
    engine.audit.close()


# --- files: restart, and an audit file that was replaced -----------------------------------------


def test_the_rows_are_still_there_after_a_restart(tmp_path):
    engine = build_engine(audit_path=tmp_path / "audit.db")
    with TestClient(create_app(engine)) as client:
        start(client)
        first = inject(client)["decision_ids"][0]
    engine.audit.close()

    engine = build_engine(audit_path=tmp_path / "audit.db")
    with TestClient(create_app(engine)) as client:
        start(client)
        second = inject(client)["decision_ids"][0]
        rows = {r["decision_id"]: r for r in listing(client)["rows"]}
        assert set(rows) == {first, second}
        assert (rows[first]["current_run"], rows[first]["case_state"]) == (False, "unfinished")
        assert rows[second]["current_run"] and rows[first]["run"] != rows[second]["run"]
        old = client.get("/api/history/decisions/" + rows[first]["uid"]).json()
        assert old["audit_available"] is True and [a["decision_id"] for a in old["audit"]] == [first]
    engine.audit.close()


def test_a_replaced_audit_file_means_no_audit_entries_for_the_old_run(tmp_path, monkeypatch):
    monkeypatch.setenv("JEVCITY_HISTORY_PATH", str(tmp_path / "history.db"))
    engine = build_engine(audit_path=tmp_path / "audit-a.db")
    with TestClient(create_app(engine)) as client:
        start(client)
        first = inject(client)["decision_ids"][0]
    engine.audit.close()

    engine = build_engine(audit_path=tmp_path / "audit-b.db")  # ids start again in a new file
    with TestClient(create_app(engine)) as client:
        start(client)
        second = inject(client, incident_type="accident", zone="north")["decision_ids"][0]
        assert first == second  # the same id now names a different decision
        rows = listing(client)["rows"]
        old = next(r for r in rows if not r["current_run"])
        new = next(r for r in rows if r["current_run"])
        old_detail = client.get("/api/history/decisions/" + old["uid"]).json()
        assert old_detail["audit_available"] is False and old_detail["audit"] == []
        new_detail = client.get("/api/history/decisions/" + new["uid"]).json()
        assert new_detail["audit_available"] is True and len(new_detail["audit"]) == 1
    engine.audit.close()


# --- two threads ----------------------------------------------------------------------------------


def test_two_threads_capture_and_read_at_the_same_time(client, engine):
    start(client)
    recorder = recorder_of(engine)
    errors, done = [], threading.Event()

    def write():
        try:
            for _ in range(25):
                with engine.lock:
                    engine.simulation.inject_incident(IncidentType.FIRE, Zone.EAST)
                    engine.process_pending()
                    recorder.capture()
                recorder.flush()
        except Exception as exc:  # noqa: BLE001
            errors.append(exc)
        finally:
            done.set()

    writer = threading.Thread(target=write)
    writer.start()
    totals = []
    while not done.is_set():
        totals.append(listing(client, limit=5)["total"])
    writer.join()
    assert not errors
    assert totals == sorted(totals)
    assert listing(client)["total"] == 25
    assert len({r["uid"] for r in listing(client, limit=500)["rows"]}) == 25
