"""Override safety beyond the friction tiers: no lost updates, no leaked units.

- An override builds its record from the decision it targets, so targeting a decision that a
  later override/re-optimisation already superseded would silently discard that newer state.
  It must be rejected (409) and must not touch the audit log.
- If the audit write fails after an ASSIGN_RESOURCES override took a unit, the unit must be
  released again (Invariant 7: an unaudited override must not take effect).
"""
from __future__ import annotations

import pytest

from jevcity.decision_engine.engine import AuditWriteError
from jevcity.schemas import (
    OverrideContextCode,
    OverrideReasonCode,
    OverrideRequest,
    OverrideType,
)


def _start(client) -> None:
    assert client.post(
        "/api/simulation/start", json={"session_seed": 42, "scenario_seed": 7}
    ).status_code == 200


def _inject(client, **kw) -> str:
    body = {"incident_type": "accident", "zone": "north", "severity": "moderate", **kw}
    r = client.post("/api/simulation/incident", json=body)
    assert r.status_code == 200
    return r.json()["decision_ids"][0]


def _override_body(decision_id: str) -> dict:
    return {
        "operator_id": "op-1",
        "decision_id": decision_id,
        "override_type": "MARK_DATA_UNTRUSTED",  # lowest friction tier
        "reason": "sensor flagged as unreliable",
        "reason_code": "EXTERNAL_CONTEXT",
    }


def test_overriding_a_superseded_decision_is_rejected_and_not_audited(client, engine):
    _start(client)
    first = _inject(client)

    ok = client.post("/api/overrides", json=_override_body(first))
    assert ok.status_code == 200
    second = ok.json()["decision_id"]
    audited = len(engine.audit.entries(limit=1000))

    stale = client.post("/api/overrides", json=_override_body(first))
    assert stale.status_code == 409
    assert first in stale.json()["detail"] and second in stale.json()["detail"]
    assert len(engine.audit.entries(limit=1000)) == audited  # rejected: nothing recorded

    # the incident's current decision can still be overridden
    assert client.post("/api/overrides", json=_override_body(second)).status_code == 200


def test_failed_audit_releases_units_taken_by_assign_resources(client, engine, monkeypatch):
    _start(client)
    did = _inject(client, incident_type="fire", zone="east", severity="severe")
    original = engine.decisions[did]
    assert original.recommended_resources, "scenario must recommend a unit type"

    assessment = engine.assess_override(did, OverrideType.ASSIGN_RESOURCES, None)
    req = OverrideRequest(
        operator_id="op-1",
        decision_id=did,
        override_type=OverrideType.ASSIGN_RESOURCES,
        reason="send an extra unit",
        reason_code=OverrideReasonCode.EXTERNAL_CONTEXT,
        impact_ack=assessment.requires_ack,
        context_code=(
            OverrideContextCode.SCENE_REPORT if assessment.requires_context_code else None
        ),
        break_glass=assessment.requires_break_glass,
    )
    pool = engine.simulation.pool
    free_before = pool.available_count()
    history_len = len(engine.decision_history)

    def _boom(*args, **kwargs):
        raise OSError("disk full")

    monkeypatch.setattr(engine.audit, "append", _boom)
    with pytest.raises(AuditWriteError):
        engine.apply_override(req)

    assert pool.available_count() == free_before  # the unit it grabbed was given back
    assert len(engine.decision_history) == history_len
    assert engine.decisions[did].override is None
