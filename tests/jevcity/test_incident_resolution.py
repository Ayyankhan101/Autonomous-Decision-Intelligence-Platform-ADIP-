"""Incident resolution contract (docs/jevcity/FOCUSED_DEMO_SCOPE.md): a dispatched unit must
come back.

- POST /api/incidents/{id}/resolve {operator_id, reason}: lifecycle -> resolved, the incident's
  units -> available, an INCIDENT_RESOLVED audit entry written BEFORE the change takes effect.
  Audit write fails -> 503 and nothing changed. 404 unknown, 409 already resolved, 422 empty.
- A DISMISS_INCIDENT override resolves the incident and releases its units the same way.
- A resolved incident is not open, and its units can be dispatched to a new incident.
"""
from __future__ import annotations

import pytest

from jevcity.decision_engine.engine import AuditWriteError, IncidentResolvedError
from jevcity.schemas import IncidentLifecycle, ResourceStatus

SEEDS = {"session_seed": 42, "scenario_seed": 7}


def _start(client) -> None:
    assert client.post("/api/simulation/start", json=SEEDS).status_code == 200


def _fire(client, zone: str = "north") -> dict:
    r = client.post(
        "/api/simulation/incident",
        json={"incident_type": "fire", "zone": zone, "severity": "severe"},
    )
    assert r.status_code == 200
    return r.json()


def _resolve(client, incident_id: str, **over):
    body = {"operator_id": "op-1", "reason": "fire out, crew returning", **over}
    return client.post(f"/api/incidents/{incident_id}/resolve", json=body)


def _dismiss(client, decision_id: str):
    return client.post(
        "/api/overrides",
        json={
            "operator_id": "op-1",
            "decision_id": decision_id,
            "override_type": "DISMISS_INCIDENT",
            "reason": "scene cleared by crew",
            "impact_ack": True,
            "context_code": "SCENE_REPORT",
        },
    )


def _unit(client, resource_id: str) -> dict:
    rows = client.get("/api/resources").json()["resources"]
    return next(r for r in rows if r["resource_id"] == resource_id)


def _incident(client, incident_id: str) -> dict:
    return client.get(f"/api/incidents/{incident_id}").json()["incident"]


def _audit(client, action: str) -> list[dict]:
    entries = client.get("/api/audit?limit=1000").json()["entries"]
    return [e for e in entries if e["action"] == action]


# --- resolve route ------------------------------------------------------------


def test_resolve_frees_the_unit_and_closes_the_incident(client, engine):
    _start(client)
    first = _fire(client)
    inc = first["incident_id"]
    assert _unit(client, "fire-01")["status"] == "assigned"
    assert client.get("/api/state").json()["open_incident_count"] == 1

    r = _resolve(client, inc)

    assert r.status_code == 200
    assert r.json() == {
        "incident_id": inc,
        "lifecycle": "resolved",
        "released_resource_ids": ["fire-01"],
    }
    unit = _unit(client, "fire-01")
    assert unit["status"] == "available" and unit["assigned_incident_id"] is None
    incident = _incident(client, inc)
    assert incident["lifecycle"] == "resolved"
    assert incident["assigned_resource_ids"] == []
    state = client.get("/api/state").json()
    assert state["open_incident_count"] == 0
    assert state["incident_count"] == 1
    assert state["available_resources"]["fire_truck"] == 3


def test_resolved_incident_unit_goes_to_a_new_incident(client):
    _start(client)
    incidents = [_fire(client)["incident_id"] for _ in range(3)]
    # all three trucks are out, so a fourth fire is escalated without a unit
    held = _fire(client)
    assert client.get(f"/api/decisions/{held['decision_ids'][0]}").json()[
        "assigned_resource_ids"
    ] == []

    assert _resolve(client, incidents[0]).status_code == 200

    fifth = _fire(client)
    decision = client.get(f"/api/decisions/{fifth['decision_ids'][0]}").json()
    assert decision["assigned_resource_ids"] == ["fire-01"]
    assert _unit(client, "fire-01")["assigned_incident_id"] == fifth["incident_id"]


def test_resolve_incident_without_units_still_resolves(client):
    _start(client)
    for _ in range(3):
        _fire(client)
    contended = _fire(client)  # no truck left, nothing assigned
    r = _resolve(client, contended["incident_id"])
    assert r.status_code == 200
    assert r.json()["released_resource_ids"] == []
    assert _incident(client, contended["incident_id"])["lifecycle"] == "resolved"


def test_resolve_writes_audit_entry_with_operator_and_sim_time(client, engine):
    _start(client)
    inc = _fire(client)["incident_id"]
    assert _resolve(client, inc, operator_id="op-7", reason="all clear").status_code == 200

    (entry,) = _audit(client, "INCIDENT_RESOLVED")
    assert entry["actor"] == "op-7"
    assert entry["incident_id"] == inc
    assert entry["before_state"] == "resource_assigned"
    assert entry["after_state"] == "resolved"
    assert "all clear" in entry["reason"] and "fire-01" in entry["reason"]
    assert entry["decision_id"]  # tied to the incident's current decision
    # stamped with the simulation clock, never the wall clock (QA F-B11)
    assert entry["timestamp"].startswith(engine.simulation.clock.now.isoformat()[:19])
    assert client.get("/api/audit/verify").json()["ok"] is True


def test_audit_entry_is_written_before_the_state_changes(client, engine, monkeypatch):
    _start(client)
    inc = _fire(client)["incident_id"]
    seen: dict = {}
    real = engine.audit.append

    def spy(**kwargs):
        if kwargs["action"] == "INCIDENT_RESOLVED":
            seen["unit"] = engine.simulation.pool.get("fire-01").status
            seen["lifecycle"] = engine.simulation.incidents[inc].lifecycle
        return real(**kwargs)

    monkeypatch.setattr(engine.audit, "append", spy)
    assert _resolve(client, inc).status_code == 200
    assert seen == {
        "unit": ResourceStatus.ASSIGNED,
        "lifecycle": IncidentLifecycle.RESOURCE_ASSIGNED,
    }


def test_resolve_unknown_incident_is_404(client):
    _start(client)
    r = _resolve(client, "inc-99999")
    assert r.status_code == 404
    assert "inc-99999" in r.json()["detail"]


def test_resolve_twice_is_409_and_does_not_double_audit(client):
    _start(client)
    inc = _fire(client)["incident_id"]
    assert _resolve(client, inc).status_code == 200
    again = _resolve(client, inc)
    assert again.status_code == 409
    assert "resolved" in again.json()["detail"]
    assert len(_audit(client, "INCIDENT_RESOLVED")) == 1


@pytest.mark.parametrize(
    "body",
    [
        {"operator_id": "", "reason": "x"},
        {"operator_id": "op-1", "reason": ""},
        {"operator_id": "op-1"},
        {"reason": "x"},
        {},
        {"operator_id": "op-1", "reason": "x" * 1001},
        {"operator_id": "op-1", "reason": "x", "surprise": 1},
    ],
)
def test_resolve_rejects_bad_bodies_with_422(client, body):
    _start(client)
    inc = _fire(client)["incident_id"]
    r = client.post(f"/api/incidents/{inc}/resolve", json=body)
    assert r.status_code == 422
    assert _incident(client, inc)["lifecycle"] == "resource_assigned"
    assert _unit(client, "fire-01")["status"] == "assigned"
    assert _audit(client, "INCIDENT_RESOLVED") == []


def test_resolve_audit_failure_is_503_and_changes_nothing(client, engine, monkeypatch):
    _start(client)
    inc = _fire(client)["incident_id"]

    def _boom(*args, **kwargs):
        raise OSError("disk full")

    monkeypatch.setattr(engine.audit, "append", _boom)
    r = _resolve(client, inc)
    assert r.status_code == 503
    assert _unit(client, "fire-01")["status"] == "assigned"
    assert _unit(client, "fire-01")["assigned_incident_id"] == inc
    incident = _incident(client, inc)
    assert incident["lifecycle"] == "resource_assigned"
    assert incident["assigned_resource_ids"] == ["fire-01"]

    monkeypatch.undo()
    assert _resolve(client, inc).status_code == 200  # not stuck: a retry works


# --- DISMISS_INCIDENT override ---------------------------------------------------


def test_dismiss_frees_the_unit_and_closes_the_incident(client):
    _start(client)
    first = _fire(client)
    inc, did = first["incident_id"], first["decision_ids"][0]

    r = _dismiss(client, did)

    assert r.status_code == 200
    assert r.json()["override"]["override_type"] == "DISMISS_INCIDENT"
    # the dismissal record is written at the moment of release: it must not claim the unit
    dismissal = client.get(f"/api/decisions/{r.json()['decision_id']}").json()
    assert dismissal["assigned_resource_ids"] == []
    assert dismissal["unit_review"] is None
    shown = client.get(f"/api/incidents/{inc}").json()
    assert shown["latest_decision"]["decision_id"] == dismissal["decision_id"]
    assert shown["latest_decision"]["assigned_resource_ids"] == shown["incident"]["assigned_resource_ids"]
    unit = _unit(client, "fire-01")
    assert unit["status"] == "available" and unit["assigned_incident_id"] is None
    incident = _incident(client, inc)
    assert incident["lifecycle"] == "resolved"
    assert incident["assigned_resource_ids"] == []
    assert client.get("/api/state").json()["open_incident_count"] == 0
    assert client.get("/api/audit/verify").json()["ok"] is True
    (entry,) = _audit(client, "OVERRIDE_APPLIED")
    assert "fire-01" in entry["reason"] and "resolved" in entry["reason"]


def test_three_fires_dismissed_then_a_fourth_fire_gets_a_truck(client):
    _start(client)
    fires = [_fire(client) for _ in range(3)]
    assert client.get("/api/state").json()["available_resources"]["fire_truck"] == 0

    for fire in fires:
        assert _dismiss(client, fire["decision_ids"][0]).status_code == 200
    assert client.get("/api/state").json()["available_resources"]["fire_truck"] == 3

    fourth = _fire(client)
    decision = client.get(f"/api/decisions/{fourth['decision_ids'][0]}").json()
    assert decision["state"] == "AUTO_APPROVED"
    assert len(decision["assigned_resource_ids"]) == 1
    assert decision["assigned_resource_ids"][0].startswith("fire-")
    # only one *current* decision claims the reassigned truck
    truck = decision["assigned_resource_ids"][0]
    current = [
        client.get(f"/api/incidents/{i['incident_id']}").json()["latest_decision"]
        for i in client.get("/api/incidents").json()["incidents"]
    ]
    assert [d["incident_id"] for d in current if truck in d["assigned_resource_ids"]] == [
        fourth["incident_id"]
    ]


def test_dismiss_audit_failure_is_503_and_changes_nothing(client, engine, monkeypatch):
    _start(client)
    first = _fire(client)
    inc, did = first["incident_id"], first["decision_ids"][0]
    history = len(engine.decision_history)

    def _boom(*args, **kwargs):
        raise OSError("disk full")

    monkeypatch.setattr(engine.audit, "append", _boom)
    assert _dismiss(client, did).status_code == 503
    assert _unit(client, "fire-01")["status"] == "assigned"
    assert _incident(client, inc)["lifecycle"] == "resource_assigned"
    assert _incident(client, inc)["assigned_resource_ids"] == ["fire-01"]
    assert len(engine.decision_history) == history

    monkeypatch.undo()
    assert _dismiss(client, did).status_code == 200


def test_dismiss_of_a_held_incident_with_no_units_resolves_it(client):
    _start(client)
    for _ in range(3):
        _fire(client)
    held = _fire(client)  # contention: no unit
    r = client.post(
        "/api/overrides",
        json={
            "operator_id": "op-1",
            "decision_id": held["decision_ids"][0],
            "override_type": "DISMISS_INCIDENT",
            "reason": "false alarm",
        },
    )
    assert r.status_code == 200
    assert _incident(client, held["incident_id"])["lifecycle"] == "resolved"
    assert client.get("/api/state").json()["open_incident_count"] == 3


# --- guards for the resolved state ----------------------------------------------


def test_dismiss_after_resolve_is_409(client):
    _start(client)
    first = _fire(client)
    assert _resolve(client, first["incident_id"]).status_code == 200
    r = _dismiss(client, first["decision_ids"][0])
    assert r.status_code == 409
    assert "resolved" in r.json()["detail"]


def test_resolve_after_dismiss_is_409(client):
    _start(client)
    first = _fire(client)
    assert _dismiss(client, first["decision_ids"][0]).status_code == 200
    assert _resolve(client, first["incident_id"]).status_code == 409


def test_assign_resources_on_a_resolved_incident_is_409_and_leaks_no_unit(client):
    _start(client)
    first = _fire(client)
    assert _resolve(client, first["incident_id"]).status_code == 200
    free_before = client.get("/api/state").json()["available_resources"]
    r = client.post(
        "/api/overrides",
        json={
            "operator_id": "op-1",
            "decision_id": first["decision_ids"][0],
            "override_type": "ASSIGN_RESOURCES",
            "reason": "send another truck",
            "impact_ack": True,
            "context_code": "SCENE_REPORT",
        },
    )
    assert r.status_code == 409
    assert client.get("/api/state").json()["available_resources"] == free_before


def test_route_preview_for_a_released_unit_is_unavailable(client):
    _start(client)
    inc = _fire(client)["incident_id"]
    assert _resolve(client, inc).status_code == 200
    r = client.get(f"/api/incidents/{inc}/routes/fire-01")
    assert r.status_code == 200
    assert r.json()["status"] == "unavailable"


def test_resolve_releases_only_units_still_held_by_that_incident(client, engine):
    _start(client)
    inc = _fire(client)["incident_id"]
    pool = engine.simulation.pool
    # a stale id in the incident record: the unit now belongs to another incident
    pool.release("fire-01")
    pool.assign("fire-01", "inc-other")
    engine.simulation.incidents[inc].assigned_resource_ids = ["fire-01"]

    r = _resolve(client, inc)

    assert r.status_code == 200
    assert r.json()["released_resource_ids"] == []
    assert pool.get("fire-01").assigned_incident_id == "inc-other"
    assert pool.get("fire-01").status is ResourceStatus.ASSIGNED


def test_reset_still_restores_the_whole_pool(client):
    _start(client)
    inc = _fire(client)["incident_id"]
    assert _resolve(client, inc).status_code == 200
    _fire(client)
    assert client.post("/api/simulation/reset", json=SEEDS).status_code == 200
    state = client.get("/api/state").json()
    assert state["open_incident_count"] == 0
    assert all(r["status"] == "available" for r in client.get("/api/resources").json()["resources"])


# --- What-If stays a sandbox ------------------------------------------------------


def test_what_if_after_resolve_does_not_touch_live_state(client, engine):
    _start(client)
    inc = _fire(client)["incident_id"]
    other = _fire(client)["incident_id"]
    assert _resolve(client, inc).status_code == 200
    pool_before = [(r.resource_id, r.status, r.assigned_incident_id) for r in engine.simulation.pool.all()]
    lifecycles = {i: v.lifecycle for i, v in engine.simulation.incidents.items()}
    audited = len(engine.audit.entries(limit=1000))

    r = client.post("/api/what-if/run", json={"scenario": "second_emergency"})

    assert r.status_code == 200
    assert r.json()["live_state_mutated"] is False and r.json()["audit_written"] is False
    assert [
        (x.resource_id, x.status, x.assigned_incident_id) for x in engine.simulation.pool.all()
    ] == pool_before
    assert {i: v.lifecycle for i, v in engine.simulation.incidents.items()} == lifecycles
    assert lifecycles[inc] is IncidentLifecycle.RESOLVED
    assert lifecycles[other] is IncidentLifecycle.RESOURCE_ASSIGNED
    assert len(engine.audit.entries(limit=1000)) == audited


def test_engine_resolve_unknown_incident_raises_key_error(engine):
    with pytest.raises(KeyError):
        engine.resolve_incident("inc-00001", operator_id="op", reason="r")


def test_engine_resolve_audit_failure_raises_audit_write_error(client, engine, monkeypatch):
    _start(client)
    inc = _fire(client)["incident_id"]

    def _boom(*args, **kwargs):
        raise OSError("disk full")

    monkeypatch.setattr(engine.audit, "append", _boom)
    with pytest.raises(AuditWriteError):
        engine.resolve_incident(inc, operator_id="op", reason="r")
    monkeypatch.undo()
    assert engine.resolve_incident(inc, operator_id="op", reason="r") == ["fire-01"]
    with pytest.raises(IncidentResolvedError):
        engine.resolve_incident(inc, operator_id="op", reason="r")


def test_policy_reoptimise_skips_resolved_incidents(client, engine):
    _start(client)
    resolved = _fire(client)["incident_id"]
    still_open = _fire(client)["incident_id"]
    assert _resolve(client, resolved).status_code == 200
    decisions_before = len(engine.decision_history)

    r = client.post("/api/policy/position", json={"position": "EQUITY", "reoptimise_active": True})

    assert r.status_code == 200
    assert r.json()["reoptimised"] == 1  # only the open incident was re-decided
    assert len(engine.decision_history) == decisions_before + 1
    assert engine.decision_history[-1].incident_id == still_open
    assert _incident(client, resolved)["lifecycle"] == "resolved"
    assert _incident(client, resolved)["assigned_resource_ids"] == []
    assert all(
        u["assigned_incident_id"] != resolved for u in client.get("/api/resources").json()["resources"]
    )


# --- review findings: a closed incident takes no override, no what-if, no bad data --------------

ALL_OVERRIDE_TYPES = [
    "CHANGE_PRIORITY",
    "ASSIGN_RESOURCES",
    "DISMISS_INCIDENT",
    "ESCALATE_TO_HUMAN",
    "MARK_DATA_UNTRUSTED",
    "OVERRIDE_AUTOMATION_HOLD",
]


def _override(client, decision_id: str, override_type: str, **over):
    body = {
        "operator_id": "op-1",
        "decision_id": decision_id,
        "override_type": override_type,
        "reason": "operator action",
        "impact_ack": True,
        "context_code": "SCENE_REPORT",
        "break_glass": True,
        **({"new_priority": "CRITICAL"} if override_type == "CHANGE_PRIORITY" else {}),
        **over,
    }
    return client.post("/api/overrides", json=body)


def _hand_unit_to_another_incident(client) -> tuple[dict, dict]:
    """Resolve the first fire, then let a later fire take the unit it held."""
    _start(client)
    fires = [_fire(client) for _ in range(3)]  # fire-01..fire-03 all out
    assert _resolve(client, fires[0]["incident_id"]).status_code == 200
    taker = _fire(client)
    assert _unit(client, "fire-01")["assigned_incident_id"] == taker["incident_id"]
    return fires[0], taker


@pytest.mark.parametrize("override_type", ALL_OVERRIDE_TYPES)
def test_every_override_type_on_a_resolved_incident_is_409(client, engine, override_type):
    resolved, taker = _hand_unit_to_another_incident(client)
    decisions = len(engine.decision_history)
    audited = len(engine.audit.entries(limit=1000))

    r = _override(client, resolved["decision_ids"][0], override_type)

    assert r.status_code == 409, r.text
    assert "resolved" in r.json()["detail"]
    # nothing was minted, audited or taken from the unit's new owner
    assert len(engine.decision_history) == decisions
    assert len(engine.audit.entries(limit=1000)) == audited
    unit = _unit(client, "fire-01")
    assert unit["status"] == "assigned" and unit["assigned_incident_id"] == taker["incident_id"]
    assert _incident(client, resolved["incident_id"])["assigned_resource_ids"] == []


@pytest.mark.parametrize("override_type", ALL_OVERRIDE_TYPES)
def test_impact_preview_on_a_resolved_incident_is_409_not_a_crash(client, override_type):
    resolved, _taker = _hand_unit_to_another_incident(client)
    r = client.post(
        "/api/overrides/impact",
        json={
            "decision_id": resolved["decision_ids"][0],
            "override_type": override_type,
            "new_priority": "CRITICAL" if override_type == "CHANGE_PRIORITY" else None,
        },
    )
    assert r.status_code == 409, r.text
    assert "resolved" in r.json()["detail"]


def test_impact_preview_on_an_open_incident_still_works(client):
    _start(client)
    first = _fire(client)
    r = client.post(
        "/api/overrides/impact",
        json={"decision_id": first["decision_ids"][0], "override_type": "DISMISS_INCIDENT"},
    )
    assert r.status_code == 200
    assert r.json()["tier"] == "HIGH"


@pytest.mark.parametrize("override_type", ALL_OVERRIDE_TYPES)
def test_every_override_type_on_a_dismissal_decision_is_409(client, override_type):
    """A dismissal mints a new decision; overriding that one must be refused as well."""
    _start(client)
    first = _fire(client)
    dismissal = _dismiss(client, first["decision_ids"][0]).json()["decision_id"]
    r = _override(client, dismissal, override_type)
    assert r.status_code == 409, r.text
    assert "resolved" in r.json()["detail"]


# --- What-If considers open incidents only -------------------------------------------------


@pytest.mark.parametrize("scenario", ["remove_one_ambulance", "close_road", "second_emergency"])
def test_what_if_with_every_incident_resolved_is_409(client, scenario):
    _start(client)
    for _ in range(2):
        assert _resolve(client, _fire(client)["incident_id"]).status_code == 200

    r = client.post("/api/what-if/run", json={"scenario": scenario})

    assert r.status_code == 409, r.text
    assert "resolved" in r.json()["detail"]


def test_what_if_targets_the_open_incident_even_when_a_resolved_one_is_newer(client, engine):
    _start(client)
    still_open = _fire(client)["incident_id"]
    newer = _fire(client)["incident_id"]
    assert _resolve(client, newer).status_code == 200
    pool_before = [(r.resource_id, r.status, r.assigned_incident_id) for r in engine.simulation.pool.all()]

    r = client.post("/api/what-if/run", json={"scenario": "remove_one_ambulance"})

    assert r.status_code == 200
    assert r.json()["decision"]["incident_id"] == still_open
    assert [
        (x.resource_id, x.status, x.assigned_incident_id) for x in engine.simulation.pool.all()
    ] == pool_before


def test_what_if_with_no_incident_at_all_keeps_its_409(client):
    r = client.post("/api/what-if/run", json={"scenario": "remove_one_ambulance"})
    assert r.status_code == 409
    assert "no decidable incidents" in r.json()["detail"]


# --- bad data cannot reach a closed incident -------------------------------------------------


def _bad_data(client, target: str | None, mode: str = "conflicting_reports"):
    return client.post(
        "/api/simulation/bad-data", json={"mode": mode, "target_incident_id": target}
    )


def test_bad_data_aimed_at_a_resolved_incident_is_409_and_changes_nothing(client, engine):
    _start(client)
    inc = _fire(client)["incident_id"]
    assert _resolve(client, inc).status_code == 200
    decisions = len(engine.decision_history)
    events = len(engine.simulation.events)
    audited = len(engine.audit.entries(limit=1000))

    r = _bad_data(client, inc)

    assert r.status_code == 409, r.text
    assert "resolved" in r.json()["detail"]
    assert len(engine.decision_history) == decisions
    assert len(engine.simulation.events) == events
    assert len(engine.audit.entries(limit=1000)) == audited
    assert _incident(client, inc)["validation_status"] != "hard_rejected"
    assert _incident(client, inc)["lifecycle"] == "resolved"


def test_bad_data_aimed_at_a_dismissed_incident_is_409(client):
    _start(client)
    first = _fire(client)
    assert _dismiss(client, first["decision_ids"][0]).status_code == 200
    assert _bad_data(client, first["incident_id"], "missing_fields").status_code == 409


def test_bad_data_aimed_at_an_open_incident_still_works(client):
    _start(client)
    inc = _fire(client)["incident_id"]
    r = _bad_data(client, inc)
    assert r.status_code == 200
    assert r.json()["incident_id"] == inc


def test_bad_data_aimed_at_an_unknown_incident_stays_404(client):
    _start(client)
    assert _bad_data(client, "inc-99999").status_code == 404


def test_bad_data_with_no_target_still_makes_a_new_incident(client):
    _start(client)
    r = _bad_data(client, None)
    assert r.status_code == 200


# --- override reason length: 422 for the client's input, never 503 for the audit cap -----------


@pytest.mark.parametrize("length", [1001, 1990, 5000])
def test_override_reason_over_1000_chars_is_422_not_an_audit_failure(client, engine, length):
    _start(client)
    first = _fire(client)
    audited = len(engine.audit.entries(limit=1000))

    r = _dismiss_with(client, first["decision_ids"][0], "x" * length)

    assert r.status_code == 422, r.text
    assert _unit(client, "fire-01")["status"] == "assigned"
    assert _incident(client, first["incident_id"])["lifecycle"] == "resource_assigned"
    assert len(engine.audit.entries(limit=1000)) == audited


def test_override_reason_at_1000_chars_on_a_dismissal_that_releases_units_is_200(client):
    _start(client)
    first = _fire(client)

    r = _dismiss_with(client, first["decision_ids"][0], "x" * 1000)

    assert r.status_code == 200, r.text
    assert _unit(client, "fire-01")["status"] == "available"
    (entry,) = _audit(client, "OVERRIDE_APPLIED")
    assert len(entry["reason"]) <= 2000 and "fire-01" in entry["reason"]
    assert client.get("/api/audit/verify").json()["ok"] is True


def test_override_reason_over_1000_chars_is_422_for_every_override_type(client):
    _start(client)
    first = _fire(client)
    for override_type in ALL_OVERRIDE_TYPES:
        r = _override(client, first["decision_ids"][0], override_type, reason="x" * 1001)
        assert r.status_code == 422, (override_type, r.text)


def _dismiss_with(client, decision_id: str, reason: str):
    return client.post(
        "/api/overrides",
        json={
            "operator_id": "op-1",
            "decision_id": decision_id,
            "override_type": "DISMISS_INCIDENT",
            "reason": reason,
            "impact_ack": True,
            "context_code": "SCENE_REPORT",
        },
    )


# --- resolve request: blank after trimming is empty ------------------------------------------


@pytest.mark.parametrize("blank", [" ", "   ", "\t", "\n ", " \t\n"])
@pytest.mark.parametrize("field", ["operator_id", "reason"])
def test_resolve_rejects_whitespace_only_fields_with_422(client, field, blank):
    _start(client)
    inc = _fire(client)["incident_id"]
    body = {"operator_id": "op-1", "reason": "fire out", field: blank}

    r = client.post(f"/api/incidents/{inc}/resolve", json=body)

    assert r.status_code == 422, r.text
    assert _incident(client, inc)["lifecycle"] == "resource_assigned"
    assert _unit(client, "fire-01")["status"] == "assigned"
    assert _audit(client, "INCIDENT_RESOLVED") == []


def test_resolve_stores_operator_and_reason_trimmed(client):
    _start(client)
    inc = _fire(client)["incident_id"]

    r = _resolve(client, inc, operator_id=" op-9 ", reason="  all clear \n")

    assert r.status_code == 200, r.text
    (entry,) = _audit(client, "INCIDENT_RESOLVED")
    assert entry["actor"] == "op-9"
    assert entry["reason"].startswith("all clear [incident resolved")
    assert client.get("/api/audit/verify").json()["ok"] is True


def test_resolve_accepts_a_trimmed_reason_of_exactly_1000_chars(client):
    _start(client)
    inc = _fire(client)["incident_id"]
    assert _resolve(client, inc, reason=" " + "x" * 1000 + " ").status_code == 200
