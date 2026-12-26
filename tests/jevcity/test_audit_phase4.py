"""Phase 4 audit/override completion tests (plan §Phase 4 "New audit tests").

Route freeze, original-decision visibility after override, Laya status
audibility, guardrail/fallback metadata, override entries carrying the Laya
block, state-hash/questions-version linkage, chain integrity.
"""
from __future__ import annotations

from fastapi.routing import APIRoute

from jevcity.api.app import build_engine, create_app
from jevcity.decision_engine.laya_adapter.adapter import LayaAdapter
from jevcity.decision_engine.laya_adapter.questions import QUESTIONS_VERSION
from jevcity.schemas import (
    DecisionSource,
    IncidentType,
    LayaMode,
    LayaStatus,
    OverrideRequest,
    OverrideType,
    Priority,
    Zone,
)

FROZEN_ROUTES = {
    ("GET", "/api/state"),
    ("GET", "/api/incidents"),
    ("GET", "/api/incidents/{incident_id}"),
    ("POST", "/api/images"),
    ("GET", "/api/images/{image_id}/facts"),
    ("POST", "/api/incidents/{incident_id}/images"),
    ("POST", "/api/vision/mode"),
    ("GET", "/api/decisions"),
    ("GET", "/api/decisions/{decision_id}"),
    ("GET", "/api/resources"),
    ("GET", "/api/audit"),
    ("GET", "/api/what-if/{sandbox_id}/result"),
    ("POST", "/api/simulation/start"),
    ("POST", "/api/simulation/pause"),
    # Additive extension (plan §5.13 fixes pause/resume data loss); the 16
    # frozen endpoints above are unchanged. start() resets — resume() does not.
    ("POST", "/api/simulation/resume"),
    # Additive extension: optional mock-session execution and pacing.
    ("POST", "/api/simulation/execution"),
    ("POST", "/api/simulation/reset"),
    ("POST", "/api/simulation/incident"),
    ("POST", "/api/simulation/bad-data"),
    ("POST", "/api/simulation/second-emergency"),
    ("POST", "/api/overrides"),
    # Additive extension (enhancement 4): read-only override impact preview.
    ("POST", "/api/overrides/impact"),
    # Additive extension (enhancement 2): runtime policy position switch.
    ("POST", "/api/policy/position"),
    # Additive extension (demo-liveness): live hash-chain verify + mode toggle.
    ("GET", "/api/audit/verify"),
    ("POST", "/api/simulation/laya-mode"),
    # Additive extension (enhancement 1): Sybil flood injection for trust scoring.
    ("POST", "/api/simulation/sybil"),
    ("POST", "/api/what-if/run"),
    # Additive extension (optimization): combined dashboard poll bundle.
    ("GET", "/api/dashboard"),
    # Additive extension (visual pass A3): raw image bytes for thumbnails.
    ("GET", "/api/images/{image_id}/raw"),
    # Additive extension (live feeds B1): feed health + force-refresh.
    ("GET", "/api/feeds"),
    ("POST", "/api/feeds/refresh"),
    # Additive extension: read-only, assignment-bound road route preview.
    ("GET", "/api/incidents/{incident_id}/routes/{resource_id}"),
    # Additive extension (incident resolution contract): close an incident, free its units.
    ("POST", "/api/incidents/{incident_id}/resolve"),
}


def _upstream(priority_choice: str) -> dict:
    dist = {k: 0.05 for k in ("LOW", "MEDIUM", "HIGH", "CRITICAL")}
    dist[priority_choice] = 0.85
    return {
        "answers": {
            "priority": {"action": "priority", "choice": priority_choice,
                         "confidence": 0.9, "probabilities": dist, "type": "choice"},
            "needs_human_review": {"action": "auto", "confidence": 0.95,
                                    "noul": 0.05, "type": "review"},
            "recommended_resource_type": {"action": "resource", "choice": "ambulance",
                         "confidence": 0.9,
                         "probabilities": {"ambulance": 0.9, "police_unit": 0.1},
                         "type": "choice"},
        },
        "model": "fake-live",
        "usage": {"tokens": 1},
    }


def _live_engine(monkeypatch, upstream):
    engine = build_engine(mode=LayaMode.LIVE)
    if isinstance(upstream, Exception):
        def _boom(state):
            raise upstream
        monkeypatch.setattr(engine.adapter, "_live_call", _boom)
    else:
        monkeypatch.setattr(engine.adapter, "_live_call", lambda state: (upstream, 5.0))
    return engine


def _one_decision(engine):
    engine.simulation.start(42, 7)
    engine.simulation.inject_incident(IncidentType.ACCIDENT, Zone.NORTH)
    records = engine.process_pending()
    assert len(records) == 1
    return records[0]


def _audit_entries(engine, action: str):
    return [e for e in engine.audit.entries(limit=200) if e.action == action]


def test_route_set_is_frozen_and_audit_is_read_only():
    app = create_app(build_engine())
    routes = {
        (sorted(r.methods - {"HEAD", "OPTIONS"})[0], r.path)
        for r in app.routes
        if isinstance(r, APIRoute) and r.path.startswith("/api/")
    }
    assert routes == FROZEN_ROUTES
    audit_methods = {
        method for method, path in routes if "audit" in path
    }
    assert audit_methods == {"GET"}


def test_original_decision_visible_after_override(client):
    started = client.post(
        "/api/simulation/start", json={"session_seed": 42, "scenario_seed": 7}
    )
    assert started.status_code == 200
    created = client.post(
        "/api/simulation/incident",
        json={"incident_type": "accident", "zone": "north"},
    )
    original_id = created.json()["decision_ids"][0]
    original = client.get(f"/api/decisions/{original_id}").json()

    overridden = client.post(
        "/api/overrides",
        json={"operator_id": "op-1", "decision_id": original_id,
              "override_type": "CHANGE_PRIORITY", "new_priority": "MEDIUM",
              "reason": "field report contradicts severity"},
    )
    assert overridden.status_code == 200
    assert overridden.json()["override"]["operator_id"] == "op-1"

    listed = client.get("/api/decisions").json()["decisions"]
    active = [d for d in listed if d["state"] == "OVERRIDE_ACTIVE"]
    assert len(active) == 1
    override_rec = active[0]
    assert override_rec["decision_id"] != original_id
    assert override_rec["override"]["operator_id"] == "op-1"
    assert override_rec["override"]["previous_priority"] == original["priority"]

    after = client.get(f"/api/decisions/{original_id}").json()
    assert after["state"] == original["state"]
    assert after["priority"] == original["priority"]
    assert after["override"] is None


def test_laya_timeout_and_invalid_response_are_auditable():
    for status in [LayaStatus.TIMEOUT, LayaStatus.INVALID_RESPONSE]:
        engine = build_engine()
        engine.adapter = LayaAdapter(mode=LayaMode.LIVE, force_status=status)
        record = _one_decision(engine)
        assert record.laya is not None and record.laya.status is status
        emitted = _audit_entries(engine, "DECISION_EMITTED")
        assert len(emitted) == 1
        meta = emitted[0].laya
        assert meta.laya_status is status
        assert meta.laya_fallback_used is True
        assert meta.laya_final_decision_source is DecisionSource.FALLBACK_RULE
        assert meta.laya_state_hash == record.laya.state_hash
        assert meta.laya_questions_version == QUESTIONS_VERSION
        engine.audit.close()


def test_guardrail_modified_and_fallback_metadata(monkeypatch):
    modified = _live_engine(monkeypatch, _upstream("MEDIUM"))
    record = _one_decision(modified)
    assert record.laya is not None
    assert record.laya.final_decision_source is DecisionSource.POLICY_FINALIZED
    entry = _audit_entries(modified, "DECISION_EMITTED")[0]
    assert entry.laya.laya_guardrail_modified is True
    assert entry.laya.laya_fallback_used is False
    assert entry.laya.laya_suggested_priority is Priority.MEDIUM
    assert entry.laya.laya_final_decision_source is DecisionSource.POLICY_FINALIZED
    assert entry.laya.laya_state_hash == record.laya.state_hash
    assert entry.laya.laya_questions_version == QUESTIONS_VERSION
    assert modified.audit.validate_chain() is True
    modified.audit.close()

    agreed = _live_engine(monkeypatch, _upstream("HIGH"))
    _one_decision(agreed)
    entry = _audit_entries(agreed, "DECISION_EMITTED")[0]
    assert entry.laya.laya_guardrail_modified is False
    assert entry.laya.laya_final_decision_source is DecisionSource.LAYA_PROPOSED
    agreed.audit.close()

    degraded = _live_engine(monkeypatch, RuntimeError("upstream down"))
    _one_decision(degraded)
    entry = _audit_entries(degraded, "DECISION_EMITTED")[0]
    assert entry.laya.laya_fallback_used is True
    assert entry.laya.laya_guardrail_modified is None
    assert entry.laya.laya_final_decision_source is DecisionSource.FALLBACK_RULE
    degraded.audit.close()


def test_human_override_after_laya_carries_laya_metadata(monkeypatch):
    engine = _live_engine(monkeypatch, _upstream("MEDIUM"))
    record = _one_decision(engine)
    override = engine.apply_override(
        OverrideRequest(
            operator_id="op-9",
            decision_id=record.decision_id,
            override_type=OverrideType.ESCALATE_TO_HUMAN,
            reason="incident commander assumes control",
        )
    )
    entries = _audit_entries(engine, "OVERRIDE_APPLIED")
    assert len(entries) == 1
    entry = entries[0]
    assert entry.actor == "op-9"
    assert entry.reason == "incident commander assumes control"
    assert entry.decision_id == record.decision_id
    meta = entry.laya
    assert meta.laya_checkpoint == record.laya.checkpoint
    assert meta.laya_state_hash == record.laya.state_hash
    assert meta.laya_questions_version == QUESTIONS_VERSION
    assert meta.laya_final_decision_source is DecisionSource.POLICY_FINALIZED
    assert engine.audit.validate_chain() is True
    assert override.state.value == "OVERRIDE_ACTIVE"
    engine.audit.close()


def test_audit_write_failure_flags_state_without_crashing(client, engine, monkeypatch):
    started = client.post(
        "/api/simulation/start", json={"session_seed": 42, "scenario_seed": 7}
    )
    assert started.status_code == 200
    assert client.get("/api/state").json()["audit_write_failed"] is False

    def _boom(*args, **kwargs):
        raise OSError("disk full")

    monkeypatch.setattr(engine.audit, "append", _boom)
    created = client.post(
        "/api/simulation/incident",
        json={"incident_type": "accident", "zone": "north"},
    )
    assert created.status_code == 200
    assert created.json()["decision_ids"]
    assert client.get("/api/state").json()["audit_write_failed"] is True

    monkeypatch.undo()
    rec = client.post(
        "/api/simulation/incident",
        json={"incident_type": "fire", "zone": "east"},
    )
    assert rec.status_code == 200
    assert client.get("/api/state").json()["audit_write_failed"] is False

    client.post("/api/simulation/reset", json={"session_seed": 42, "scenario_seed": 7})
    monkeypatch.setattr(engine.audit, "append", _boom)
    client.post(
        "/api/simulation/incident",
        json={"incident_type": "flood", "zone": "south"},
    )
    assert client.get("/api/state").json()["audit_write_failed"] is True
    # the log still fails: the entry about the ended session is lost too, so the warning stays
    client.post("/api/simulation/reset", json={"session_seed": 42, "scenario_seed": 7})
    assert client.get("/api/state").json()["audit_write_failed"] is True

    monkeypatch.undo()
    client.post("/api/simulation/reset", json={"session_seed": 42, "scenario_seed": 7})
    assert client.get("/api/state").json()["audit_write_failed"] is False


def test_override_not_applied_when_audit_write_fails(client, engine, monkeypatch):
    """Invariant 7: an override that cannot be audited must not take effect."""
    client.post("/api/simulation/start", json={"session_seed": 42, "scenario_seed": 7})
    created = client.post(
        "/api/simulation/incident",
        json={"incident_type": "accident", "zone": "north"},
    )
    decision_id = created.json()["decision_ids"][0]
    history_len = len(engine.decision_history)
    state_before = engine.decisions[decision_id].state

    def _boom(*args, **kwargs):
        raise OSError("disk full")

    monkeypatch.setattr(engine.audit, "append", _boom)
    r = client.post(
        "/api/overrides",
        json={
            "operator_id": "op-1",
            "decision_id": decision_id,
            "override_type": "ESCALATE_TO_HUMAN",
            "reason": "commander takes control",
        },
    )
    assert r.status_code == 503
    assert len(engine.decision_history) == history_len
    assert engine.decisions[decision_id].state == state_before
    assert engine.decisions[decision_id].override is None


def test_policy_switch_audit_failure_flags_state_not_500(client, engine, monkeypatch):
    client.post("/api/simulation/start", json={"session_seed": 42, "scenario_seed": 7})
    client.post(
        "/api/simulation/incident",
        json={"incident_type": "accident", "zone": "north"},
    )

    def _boom(*args, **kwargs):
        raise OSError("disk full")

    monkeypatch.setattr(engine.audit, "append", _boom)
    r = client.post("/api/policy/position", json={"position": "EQUITY"})
    assert r.status_code == 200
    assert client.get("/api/state").json()["audit_write_failed"] is True
