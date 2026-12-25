from __future__ import annotations

from fastapi.testclient import TestClient

from jevcity.api.app import build_engine, create_app
from jevcity.schemas import LayaMode



def test_state_payload_shape(client):
    resp = client.get("/api/state")
    assert resp.status_code == 200
    body = resp.json()
    for key in (
        "simulated_time", "running", "session_seed", "scenario_seed",
        "incident_count", "decision_count", "available_resources",
        "laya_mode", "last_laya_status",
    ):
        assert key in body
    assert body["laya_mode"] == "mock"


def test_full_simulation_flow(client):
    # start seeded session
    r = client.post("/api/simulation/start", json={"session_seed": 42, "scenario_seed": 7})
    assert r.status_code == 200

    # inject incident → decision produced
    r = client.post(
        "/api/simulation/incident",
        json={
            "incident_type": "accident",
            "zone": "north",
            "severity": "severe",
            "multi_report": True,
        },
    )
    assert r.status_code == 200
    body = r.json()
    assert body["incident_id"]
    assert len(body["decision_ids"]) == 1

    # reads
    assert client.get("/api/incidents").json()["incidents"]
    inc_id = body["incident_id"]
    detail = client.get(f"/api/incidents/{inc_id}").json()
    assert detail["incident"]["incident_id"] == inc_id
    assert detail["latest_decision"] is not None

    decisions = client.get("/api/decisions").json()["decisions"]
    assert decisions
    decision_id = decisions[-1]["decision_id"]
    single = client.get(f"/api/decisions/{decision_id}").json()
    assert single["policy_version"]
    assert single["laya"]["status"]

    assert client.get("/api/resources").json()["resources"]
    audit = client.get("/api/audit").json()["entries"]
    assert audit and audit[0]["action"] == "DECISION_EMITTED"

    # override requires actor + reason (422 without)
    bad = client.post(
        "/api/overrides",
        json={"operator_id": "", "decision_id": decision_id,
              "override_type": "CHANGE_PRIORITY", "reason": "x"},
    )
    assert bad.status_code == 422
    bad2 = client.post(
        "/api/overrides",
        json={"operator_id": "op-1", "decision_id": decision_id,
              "override_type": "CHANGE_PRIORITY", "reason": ""},
    )
    assert bad2.status_code == 422

    # valid override (life-safety priority raise = BREAK_GLASS tier, enhancement 4)
    ok = client.post(
        "/api/overrides",
        json={"operator_id": "op-1", "decision_id": decision_id,
              "override_type": "CHANGE_PRIORITY", "reason": "confirmed by field",
              "new_priority": "CRITICAL", "break_glass": True},
    )
    assert ok.status_code == 200
    body = ok.json()
    assert body["override"]["operator_id"] == "op-1"
    assert body["override"]["impact_tier"] == "BREAK_GLASS"
    assert body["override"]["break_glass"] is True
    override_id = body["decision_id"]
    assert override_id != decision_id
    override_rec = client.get(f"/api/decisions/{override_id}").json()
    assert override_rec["state"] == "OVERRIDE_ACTIVE"
    assert override_rec["priority"] == "CRITICAL"

    # original decision still visible (append-only history)
    history = client.get("/api/decisions").json()["decisions"]
    assert any(d["decision_id"] == decision_id for d in history)
    override_entries = [e for e in client.get("/api/audit").json()["entries"]
                        if e["action"] == "OVERRIDE_APPLIED"]
    assert override_entries and override_entries[0]["reason"] == "confirmed by field"

    # what-if
    wf = client.post("/api/what-if/run", json={"scenario": "remove_one_ambulance"})
    assert wf.status_code == 200
    wf_body = wf.json()
    assert wf_body["dry_run"] is True
    assert wf_body["audit_written"] is False
    assert wf_body["live_state_mutated"] is False
    sid = wf_body["sandbox_id"]
    got = client.get(f"/api/what-if/{sid}/result").json()
    assert got["sandbox_id"] == sid


def test_bad_data_and_second_emergency_endpoints(client):
    client.post("/api/simulation/start", json={"session_seed": 1, "scenario_seed": 2})
    bad = client.post(
        "/api/simulation/bad-data", json={"mode": "out_of_range"}
    )
    assert bad.status_code == 200
    decision_ids = bad.json()["decision_ids"]
    record = client.get(f"/api/decisions/{decision_ids[-1]}").json()
    assert record["state"] == "REJECTED_INPUT"

    second = client.post(
        "/api/simulation/second-emergency",
        json={"incident_type": "fire", "zone": "south"},
    )
    assert second.status_code == 200
    assert second.json()["incident_id"]


def test_pause_reset_controls(client):
    client.post("/api/simulation/start", json={"session_seed": 5, "scenario_seed": 6})
    assert client.post("/api/simulation/pause").status_code == 200
    assert client.get("/api/state").json()["running"] is False
    client.post("/api/simulation/incident",
                json={"incident_type": "flood", "zone": "east", "severity": "minor"})
    assert client.post(
        "/api/simulation/reset", json={"session_seed": 5, "scenario_seed": 6}
    ).status_code == 200
    state = client.get("/api/state").json()
    assert state["incident_count"] == 0
    assert state["decision_count"] == 0


def test_404s(client):
    assert client.get("/api/incidents/nope").status_code == 404
    assert client.get("/api/decisions/nope").status_code == 404
    assert client.get("/api/what-if/nope/result").status_code == 404
    assert client.post(
        "/api/overrides",
        json={"operator_id": "op", "decision_id": "nope",
              "override_type": "CHANGE_PRIORITY", "reason": "x"},
    ).status_code == 404


def test_reset_clears_laya_cache():
    engine = build_engine(mode=LayaMode.CACHE)
    client = TestClient(create_app(engine))
    client.post("/api/simulation/start", json={"session_seed": 42, "scenario_seed": 7})
    client.post(
        "/api/simulation/incident",
        json={"incident_type": "accident", "zone": "north", "severity": "severe"},
    )
    assert engine.adapter.cache  # populated by the incident decision
    client.post(
        "/api/simulation/reset",
        json={"session_seed": 42, "scenario_seed": 7},
    )
    assert engine.adapter.cache == {}


def test_incident_after_restart_produces_decision():
    client = TestClient(create_app())
    client.post("/api/simulation/start", json={"session_seed": 42, "scenario_seed": 7})
    client.post(
        "/api/simulation/incident",
        json={"incident_type": "fire", "zone": "south", "severity": "minor"},
    )
    client.post("/api/simulation/start", json={"session_seed": 42, "scenario_seed": 7})
    r = client.post(
        "/api/simulation/incident",
        json={"incident_type": "flood", "zone": "east", "severity": "minor"},
    )
    assert r.json()["decision_ids"]


def test_restart_with_recording_leaves_no_stale_decisions():
    engine = build_engine()
    client = TestClient(create_app(engine))
    client.post("/api/simulation/start", json={"session_seed": 42, "scenario_seed": 7})
    client.post(
        "/api/simulation/incident",
        json={"incident_type": "accident", "zone": "north", "severity": "severe"},
    )
    r = client.post(
        "/api/simulation/start",
        json={"session_seed": 42, "scenario_seed": 7, "recording": "sim-session-v1.jsonl"},
    )
    ids = r.json()["decision_ids"]
    state = client.get("/api/state").json()
    assert state["decision_count"] == len(ids)


def test_bad_data_unknown_target_returns_404(client):
    client.post("/api/simulation/start", json={"session_seed": 42, "scenario_seed": 7})
    client.post(
        "/api/simulation/incident",
        json={"incident_type": "accident", "zone": "north", "severity": "severe"},
    )
    before = client.get("/api/state").json()
    r = client.post(
        "/api/simulation/bad-data",
        json={"mode": "out_of_range", "target_incident_id": "inc-424242"},
    )
    assert r.status_code == 404
    after = client.get("/api/state").json()
    assert after["incident_count"] == before["incident_count"]
    assert after["decision_count"] == before["decision_count"]


def test_bad_data_known_target_adds_a_conflicting_report_to_that_incident(client, engine):
    client.post("/api/simulation/start", json={"session_seed": 42, "scenario_seed": 7})
    created = client.post(
        "/api/simulation/incident",
        json={"incident_type": "accident", "zone": "north", "severity": "severe"},
    ).json()
    target = created["incident_id"]
    before = client.get("/api/state").json()
    r = client.post(
        "/api/simulation/bad-data",
        json={"mode": "adversarial_notes", "target_incident_id": target},
    )
    assert r.status_code == 200
    assert r.json()["incident_id"] == target  # same incident, not a new one
    after = client.get("/api/state").json()
    assert after["incident_count"] == before["incident_count"]
    assert engine.simulation.incidents[target].report_count == 2
    assert len(r.json()["decision_ids"]) == 1  # re-evaluated once


def test_bad_recording_start_does_not_wipe_state(client):
    client.post("/api/simulation/start", json={"session_seed": 42, "scenario_seed": 7})
    client.post(
        "/api/simulation/incident",
        json={"incident_type": "accident", "zone": "north", "severity": "severe"},
    )
    before = client.get("/api/state").json()
    assert before["incident_count"] == 1 and before["decision_count"] == 1
    r = client.post(
        "/api/simulation/start",
        json={"session_seed": 42, "scenario_seed": 7, "recording": "ghost.jsonl"},
    )
    assert r.status_code == 422
    after = client.get("/api/state").json()
    assert after["incident_count"] == 1
    assert after["decision_count"] == 1
    assert client.get("/api/decisions").json()["decisions"]


def test_audit_limit_is_bounded(client):
    assert client.get("/api/audit?limit=0").status_code == 422
    assert client.get("/api/audit?limit=-1").status_code == 422
    assert client.get("/api/audit?limit=1001").status_code == 422
    assert client.get("/api/audit?limit=1000").status_code == 200
    assert client.get("/api/audit?limit=1").status_code == 200


def test_change_priority_requires_new_priority(client):
    client.post("/api/simulation/start", json={"session_seed": 42, "scenario_seed": 7})
    client.post(
        "/api/simulation/incident",
        json={"incident_type": "accident", "zone": "north", "severity": "severe"},
    )
    decision_id = client.get("/api/decisions").json()["decisions"][-1]["decision_id"]
    r = client.post(
        "/api/overrides",
        json={"operator_id": "op-1", "decision_id": decision_id,
              "override_type": "CHANGE_PRIORITY", "reason": "no target priority"},
    )
    assert r.status_code == 422
    # unknown decision still 404 (checked before the missing-priority rule)
    r = client.post(
        "/api/overrides",
        json={"operator_id": "op-1", "decision_id": "nope",
              "override_type": "CHANGE_PRIORITY", "reason": "x"},
    )
    assert r.status_code == 404
    # valid payload still works (life-safety raise requires break_glass, enhancement 4)
    r = client.post(
        "/api/overrides",
        json={"operator_id": "op-1", "decision_id": decision_id,
              "override_type": "CHANGE_PRIORITY", "reason": "legit",
              "new_priority": "CRITICAL", "break_glass": True},
    )
    assert r.status_code == 200


def test_resume_does_not_wipe_session(client):
    client.post("/api/simulation/start", json={"session_seed": 42, "scenario_seed": 7})
    client.post(
        "/api/simulation/incident",
        json={"incident_type": "accident", "zone": "north", "severity": "severe"},
    )
    before = client.get("/api/state").json()
    assert before["running"] is True
    assert client.post("/api/simulation/pause").status_code == 200
    assert client.get("/api/state").json()["running"] is False
    r = client.post("/api/simulation/resume")
    assert r.status_code == 200
    after = client.get("/api/state").json()
    assert after["running"] is True
    assert after["incident_count"] == before["incident_count"] == 1
    assert after["decision_count"] == before["decision_count"] == 1
    assert after["session_seed"] == before["session_seed"]


def test_multi_report_contradiction_routes_to_human_review(client):
    """Plan invariant 10: contradictory reports exist -> human review."""
    client.post("/api/simulation/start", json={"session_seed": 42, "scenario_seed": 7})
    r = client.post(
        "/api/simulation/incident",
        json={"incident_type": "fire", "zone": "south", "severity": "severe",
              "multi_report": True},
    )
    assert r.status_code == 200
    dec = client.get(f"/api/decisions/{r.json()['decision_ids'][0]}").json()
    assert dec["state"] == "HOLD_FOR_HUMAN"
    assert "R-DATA-QUALITY-HOLD-01" in dec["matched_rules"]
    assert "R-LOW-CONFIDENCE-HOLD-01" in dec["matched_rules"]
    assert any("conflicting" in reason or "contradict" in reason for reason in dec["reasons"])
    assert dec["overall_confidence"] < 0.6


def test_chained_overrides_dedupe_rule_ids(client):
    client.post("/api/simulation/start", json={"session_seed": 42, "scenario_seed": 7})
    r = client.post(
        "/api/simulation/incident",
        json={"incident_type": "accident", "zone": "north", "severity": "severe"},
    )
    dec_id = r.json()["decision_ids"][0]
    for i, override_type in enumerate(
        ("CHANGE_PRIORITY", "ASSIGN_RESOURCES", "MARK_DATA_UNTRUSTED", "ESCALATE_TO_HUMAN")
    ):
        body = {
            "decision_id": dec_id,
            "override_type": override_type,
            "operator_id": f"op-{i}",
            "reason": f"chained override {i}",
        }
        if override_type == "CHANGE_PRIORITY":
            body["new_priority"] = "CRITICAL"
            body["break_glass"] = True  # life-safety raise = BREAK_GLASS tier
        if override_type == "ASSIGN_RESOURCES":
            body["impact_ack"] = True
            body["context_code"] = "SCENE_REPORT"

        resp = client.post("/api/overrides", json=body)
        assert resp.status_code == 200
        latest = [
            d for d in client.get("/api/decisions").json()["decisions"]
            if d["incident_id"] == r.json()["incident_id"]
        ][-1]
        dec_id = latest["decision_id"]
        assert latest["matched_rules"].count("R-OVERRIDE-01") == 1


def test_incident_notes_flow_through_to_api(client):
    client.post("/api/simulation/start", json={"session_seed": 5, "scenario_seed": 6})
    client.post(
        "/api/simulation/incident",
        json={
            "incident_type": "fire",
            "zone": "north",
            "severity": "severe",
            "notes": "caller reports trapped occupants",
        },
    )
    incidents = client.get("/api/incidents").json()["incidents"]
    assert incidents[0]["notes"] == "caller reports trapped occupants"
    detail = client.get(f"/api/incidents/{incidents[0]['incident_id']}").json()
    assert detail["incident"]["notes"] == "caller reports trapped occupants"


def test_dashboard_bundle_matches_single_endpoints(client):
    client.post("/api/simulation/start", json={"session_seed": 42, "scenario_seed": 7})
    client.post(
        "/api/simulation/incident",
        json={"incident_type": "fire", "zone": "north", "severity": "severe"},
    )
    resp = client.get("/api/dashboard", params={"audit_limit": 50})
    assert resp.status_code == 200
    body = resp.json()
    assert set(body) == {"state", "incidents", "decisions", "resources", "audit"}
    assert body["state"] == client.get("/api/state").json()
    assert body["incidents"] == client.get("/api/incidents").json()
    assert body["decisions"] == client.get("/api/decisions").json()
    assert body["resources"] == client.get("/api/resources").json()
    assert body["audit"] == client.get("/api/audit", params={"limit": 50}).json()


def test_pause_blocks_injection_endpoints(client):
    client.post("/api/simulation/start", json={"session_seed": 42, "scenario_seed": 7})
    assert client.post("/api/simulation/pause").status_code == 200
    inject = client.post(
        "/api/simulation/incident",
        json={"incident_type": "fire", "zone": "north", "severity": "severe"},
    )
    assert inject.status_code == 409
    assert "paused" in inject.json()["detail"]
    bad = client.post("/api/simulation/bad-data", json={"mode": "missing_fields"})
    assert bad.status_code == 409
    sybil = client.post(
        "/api/simulation/sybil",
        json={"incident_type": "fire", "zone": "north", "severity": "severe"},
    )
    assert sybil.status_code == 409
    second = client.post(
        "/api/simulation/second-emergency",
        json={"incident_type": "fire", "zone": "south"},
    )
    assert second.status_code == 409
    assert client.post("/api/simulation/resume").status_code == 200
    resumed = client.post(
        "/api/simulation/incident",
        json={"incident_type": "fire", "zone": "north", "severity": "severe"},
    )
    assert resumed.status_code == 200


def test_attach_image_unknown_incident_before_unknown_image(client):
    client.post("/api/simulation/start", json={"session_seed": 42, "scenario_seed": 7})
    r = client.post(
        "/api/incidents/does-not-exist/images", json={"image_id": "no-such-image"}
    )
    assert r.status_code == 404
    assert r.json()["detail"] == "incident_id not found"


def _inject(client, **body):
    r = client.post(
        "/api/simulation/incident",
        json={"incident_type": "accident", "zone": "north", "severity": "severe", **body},
    )
    assert r.status_code == 200
    return r.json()["incident_id"]


def test_incident_detail_lists_every_report_oldest_first(client):
    client.post("/api/simulation/start", json={"session_seed": 42, "scenario_seed": 7})
    inc_id = _inject(client, multi_report=True)
    _inject(client, incident_type="fire")  # another incident must not leak in
    # reports can be stored out of order; the first one listed must be the one the models read
    client.app.state.engine.simulation.events.reverse()

    detail = client.get(f"/api/incidents/{inc_id}").json()

    reports = detail["reports"]
    assert [r["incident_id"] for r in reports] == [inc_id, inc_id]
    assert [r["source_id"] for r in reports] == detail["incident"]["source_ids"]
    times = [r["simulated_time"] for r in reports]
    assert times == sorted(times)
    assert times[0] == detail["incident"]["first_seen_simulated"]
    # the disagreement a person has to settle is visible in the reports themselves
    injuries = [r["reported_attributes"]["injuries_reported"] for r in reports]
    assert injuries[0] != injuries[1]
    assert [v["event_id"] for v in detail["validations"]] == [r["event_id"] for r in reports]


def test_incident_detail_keeps_the_check_of_a_rejected_later_report(client):
    client.post("/api/simulation/start", json={"session_seed": 42, "scenario_seed": 7})
    inc_id = _inject(client)
    r = client.post(
        "/api/simulation/bad-data",
        json={"mode": "out_of_range", "target_incident_id": inc_id},
    )
    assert r.status_code == 200

    detail = client.get(f"/api/incidents/{inc_id}").json()

    assert len(detail["reports"]) == 1
    assert [v["validation_status"] for v in detail["validations"]] == ["valid", "hard_rejected"]
    assert detail["validations"][1]["hard_errors"]
    # the older field still holds the first result, so existing clients see no change
    assert detail["validation"] == detail["validations"][0]


def test_incident_detail_of_an_unreadable_report_has_no_reports(client):
    client.post("/api/simulation/start", json={"session_seed": 42, "scenario_seed": 7})
    r = client.post("/api/simulation/bad-data", json={"mode": "missing_fields"})
    assert r.status_code == 200
    inc_id = r.json()["incident_id"]

    detail = client.get(f"/api/incidents/{inc_id}").json()

    assert detail["reports"] == []
    assert [v["validation_status"] for v in detail["validations"]] == ["hard_rejected"]
    # nothing in the placeholder record came from the report
    assert detail["incident"]["source_ids"] == []
