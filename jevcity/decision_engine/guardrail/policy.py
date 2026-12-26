"""Deterministic policy guardrail — final authority (plan §3.3, §5.4).

Order of authority: schema validation → confidence/data-quality/independence gates →
Laya advisory (never final) → allocation → decision record. Laya can suggest; policy decides.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from datetime import datetime

from jevcity.geo import (
    DEFAULT_SERVICE_RADIUS_KM,
    MAX_ZONE_OFFSET_KM,
    SERVICE_CENTRE,
    ZONE_CENTROIDS,
    haversine_km,
)
from jevcity.schemas import (
    AnomalyOutput,
    DecisionRecord,
    DecisionSource,
    DecisionState,
    IncidentRecord,
    LayaMode,
    LayaStatus,
    ModelOutput,
    ModelStatus,
    NormalizedLayaResponse,
    PolicyPosition,
    Priority,
    SeveritySignal,
    Signals,
    TrafficSignal,
    DataQualitySignal,
    TrustBlock,
    ValidationResult,
    ValidationStatus,
)
from jevcity.ingestion.trust import TRUST_GATE
from jevcity.simulation.resource_pool import ResourcePool

from ..laya_adapter.adapter import (
    answer_confidence_priority,
    priority_distribution,
    recommended_resource_type,
    suggested_needs_human_review,
    suggested_priority,
)
from ..lineage import build_lineage
from ..policy_position import UNDERSERVED_ZONES, equity_step_up, weights_for
from .allocate import TravelEstimate, allocate_for_incident, keep_units, operator_types
from .confidence import (
    LAYA_ANSWER_CONFIDENCE_GATE,
    OVERALL_GATE,
    critical_signal_count,
    overall_confidence,
)

R_INPUT_REJECT = "R-INPUT-REJECT-01"
R_MODEL_FAILURE = "R-MODEL-FAILURE-HOLD-01"
R_DQ_HOLD = "R-DATA-QUALITY-HOLD-01"
R_LOW_CONF = "R-LOW-CONFIDENCE-HOLD-01"
R_INV5 = "R-INV-5-CRITICAL-NEEDS-TWO-SIGNALS-01"
R_LAYA_CRITICAL_BLOCKED = "R-LAYA-CRITICAL-BLOCKED-INSUFFICIENT-SIGNALS-01"
R_LAYA_LOW_AC = "R-LAYA-LOW-ANSWER-CONFIDENCE-01"
R_LAYA_REVIEW = "R-LAYA-HUMAN-REVIEW-SUGGESTED-01"
R_LAYA_FALLBACK = "R-LAYA-FALLBACK-POLICY-ONLY-01"
R_LAYA_DEGRADED = "R-LAYA-MODEL-DEGRADED-01"
R_CONTENTION = "R-CONTENTION-ESCALATE-01"
R_AUTO = "R-AUTO-APPROVE-01"
R_EQUITY = "R-EQUITY-UNSERVED-01"
R_ECO = "R-ECO-ELECTRIC-FIRST-01"
R_TRUST = "R-TRUST-DOWNWEIGHT-01"
R_OPERATOR_STOP = "R-OPERATOR-STOP-HOLD-01"
R_OPERATOR_PRIORITY = "R-OPERATOR-PRIORITY-01"
R_OUTSIDE_AREA = "R-LOCATION-OUTSIDE-SERVICE-AREA-01"

CRITICAL_TRAFFIC_THRESHOLD = 0.6

_TRUST_STEP_DOWN: dict[Priority, Priority] = {
    Priority.CRITICAL: Priority.HIGH,
    Priority.HIGH: Priority.MEDIUM,
    Priority.MEDIUM: Priority.LOW,
    Priority.LOW: Priority.LOW,
}


@dataclass
class DecisionContext:
    incident: IncidentRecord
    validation: ValidationResult
    severity: ModelOutput
    traffic: ModelOutput
    anomaly: AnomalyOutput
    contradictions: list[str]
    laya: NormalizedLayaResponse
    pool: ResourcePool
    now: datetime
    active_competing_incidents: int = 0
    laya_mode: LayaMode = LayaMode.MOCK
    decision_id: str = "dec-000000"
    policy_position: PolicyPosition = PolicyPosition.RESPONSE_TIME
    trust: TrustBlock | None = None
    travel: TravelEstimate | None = None
    service_radius_km: float = DEFAULT_SERVICE_RADIUS_KM
    held_units: list[str] = field(default_factory=list)
    """Units an earlier decision gave this incident. They stay on every record; a new
    decision neither forgets them nor sends more."""
    operator_priority: Priority | None = None
    """The priority a person set on this case. A new report does not change it."""
    operator_stop: str | None = None
    """Set while a person has stopped this case: only a person may start it again."""


def decide(ctx: DecisionContext) -> DecisionRecord:
    rules: list[str] = []
    reasons: list[str] = []

    signals = _signals(ctx)
    laya_ok = ctx.laya.status == LayaStatus.OK
    sug_priority = suggested_priority(ctx.laya) if laya_ok else None
    sug_review = suggested_needs_human_review(ctx.laya) if laya_ok else None
    ac_priority = answer_confidence_priority(ctx.laya) if laya_ok else None
    rec_resource = recommended_resource_type(ctx.laya) if laya_ok else None

    base = _record(ctx, signals, rules, reasons, state=DecisionState.HOLD_FOR_HUMAN,
                   priority=Priority.LOW, laya=ctx.laya, laya_ok=laya_ok,
                   sug_priority=sug_priority, sug_review=sug_review,
                   rec_resource=rec_resource, ac_priority=ac_priority)

    overall = overall_confidence(
        ctx.severity.confidence, ctx.traffic.confidence, ctx.anomaly.data_quality_score
    )

    # --- Invariant 1: hard invalid input ------------------------------
    if ctx.validation.validation_status == ValidationStatus.HARD_REJECTED:
        rules.append(R_INPUT_REJECT)
        reasons.append("Hard-invalid input rejected; automated priority suppressed.")
        return _finalize(base, DecisionState.REJECTED_INPUT, Priority.LOW,
                         DecisionSource.HUMAN_REQUIRED, rules=rules, reasons=reasons,
                         allocation=None, overall=overall)

    # --- Invariant 4: model failure cannot auto-decide ----------------
    failed = [
        m.model_name
        for m in (ctx.severity, ctx.traffic)
        if m.status != ModelStatus.OK
    ]
    anomaly_failed = "anomaly_model_failure" in ctx.anomaly.reasons
    if failed or anomaly_failed:
        rules.append(R_MODEL_FAILURE)
        names = ", ".join(failed) if failed else "anomaly_detector"
        reasons.append(f"Model failure ({names}); routed to human review (MODEL_DEGRADED).")
        state_priority = _priority_or_low(ctx.severity)
        if ctx.operator_priority is not None:
            state_priority = ctx.operator_priority
            rules.append(R_OPERATOR_PRIORITY)
            reasons.append(f"A person set {state_priority.value} priority and it stays.")
        return _finalize(base, DecisionState.MODEL_DEGRADED, state_priority,
                         DecisionSource.HUMAN_REQUIRED, rules=rules, reasons=reasons,
                         allocation=None, overall=overall)

    # --- signal combination (models only — never Laya) ----------------
    sev_pred = Priority(ctx.severity.prediction) if ctx.severity.prediction else Priority.LOW
    traffic_delta = float(ctx.traffic.prediction or 0.0)
    count = critical_signal_count(
        severity_crossed=sev_pred == Priority.CRITICAL,
        traffic_crossed=traffic_delta >= CRITICAL_TRAFFIC_THRESHOLD,
        situational_anomaly=ctx.anomaly.situational_anomaly,
    )

    priority = sev_pred
    if sev_pred == Priority.CRITICAL and count < 2:
        priority = Priority.HIGH
        rules.append(R_INV5)
        reasons.append(
            "Policy invariant 5 requires two independent supporting model signals for CRITICAL."
        )
    models_say_critical = priority == Priority.CRITICAL

    # --- Laya advisory handling (Invariants 9, 10, 12) ----------------
    hold_rules: list[tuple[str, str]] = []
    if not laya_ok:
        rules.append(R_LAYA_FALLBACK)
        reasons.append(f"Laya unavailable ({ctx.laya.status.value}); policy-only fallback.")
    else:
        if sug_review:
            hold_rules.append((
                R_LAYA_REVIEW,
                "Laya recommended human review for this incident.",
            ))
        if ac_priority is None or ac_priority < LAYA_ANSWER_CONFIDENCE_GATE:
            hold_rules.append((
                R_LAYA_LOW_AC,
                "Laya priority answer_confidence below gate (uncalibrated; Invariant 11).",
            ))

    # --- data quality (Invariant 2) -----------------------------------
    if ctx.anomaly.data_quality_anomaly:
        if priority == Priority.CRITICAL:
            priority = Priority.HIGH
            hold_rules.append((
                R_DQ_HOLD,
                "Priority lowered from CRITICAL to HIGH: the data quality is in doubt.",
            ))
        hold_rules.append((
            R_DQ_HOLD,
            "Data-quality anomaly detected: " + ", ".join(ctx.anomaly.reasons) + ".",
        ))

    # --- service area: held for a human, never rejected, in every Laya mode ---
    outside = _outside_service_area(ctx.incident, ctx.service_radius_km)
    if outside is not None:
        hold_rules.append((R_OUTSIDE_AREA, outside))

    # --- equity position (enhancement 2): underserved-zone step-up -----
    if (
        ctx.policy_position == PolicyPosition.EQUITY
        and ctx.incident.zone in UNDERSERVED_ZONES
    ):
        raised = equity_step_up(priority)
        if raised == Priority.CRITICAL and (count < 2 or ctx.anomaly.data_quality_anomaly):
            # Invariants 5 and 2 still bind: equity cannot mint a CRITICAL without two
            # signals, nor undo the data-quality downgrade applied above
            raised = priority
        if raised != priority:
            priority = raised
            rules.append(R_EQUITY)
            reasons.append(
                "Equity policy: priority raised one step for underserved zone "
                f"{ctx.incident.zone.value}."
            )

    # --- stream trust down-weight (enhancement 1) ----------------------
    if ctx.trust is not None and ctx.trust.mean_veracity < TRUST_GATE:
        if priority == Priority.MEDIUM:
            # LOW sends no unit. Doubtful sources may lower a priority, but they must not
            # cancel a dispatch without a person seeing it.
            hold_rules.append((
                R_TRUST,
                "At LOW priority no unit would be sent, so a person must decide.",
            ))
        priority = _TRUST_STEP_DOWN[priority]
        rules.append(R_TRUST)
        flagged = (
            f" Flagged sources: {', '.join(ctx.trust.flagged_sources)}."
            if ctx.trust.flagged_sources
            else ""
        )
        reasons.append(
            f"Mean stream veracity {ctx.trust.mean_veracity:.2f} below gate "
            f"{TRUST_GATE:.2f}; priority down-weighted pending corroborating "
            f"sources.{flagged}"
        )

    # --- a person already decided on this case ------------------------
    if ctx.operator_stop:
        hold_rules.append((R_OPERATOR_STOP, ctx.operator_stop))
    if ctx.operator_priority is not None:
        rules.append(R_OPERATOR_PRIORITY)
        reasons.append(
            f"A person set {ctx.operator_priority.value} priority and it stays; "
            f"the checks alone give {priority.value}."
        )
        priority = ctx.operator_priority

    # Not written when the models themselves said CRITICAL: then a later rule lowered the
    # priority, and Laya was not what policy refused.
    if (
        sug_priority == Priority.CRITICAL
        and priority != Priority.CRITICAL
        and not models_say_critical
    ):
        rules.append(R_LAYA_CRITICAL_BLOCKED)
        reasons.append(
            "Laya suggested CRITICAL, but fewer than two independent upstream model "
            "signals crossed their CRITICAL threshold."
            if count < 2
            else f"Laya suggested CRITICAL, but the policy rules set {priority.value} and Laya "
            "cannot raise it."
        )

    # --- confidence gates (§5.8) --------------------------------------
    if overall < OVERALL_GATE:
        hold_rules.append((
            R_LOW_CONF,
            f"Overall confidence {overall:.2f} below gate {OVERALL_GATE:.2f}; "
            "case routed to human review.",
        ))

    if hold_rules:
        for rule, reason in hold_rules:
            rules.append(rule)
            reasons.append(reason)
        reasons.append("Case routed to human review.")
        return _finalize(base, DecisionState.HOLD_FOR_HUMAN, priority,
                         DecisionSource.HUMAN_REQUIRED, rules=rules, reasons=reasons,
                         allocation=None, overall=overall)

    # --- degraded Laya but policy still operating ---------------------
    if not laya_ok:
        rules.append(R_LAYA_DEGRADED)
        state = DecisionState.MODEL_DEGRADED
        source = DecisionSource.FALLBACK_RULE
    else:
        state = DecisionState.AUTO_APPROVED
        rules.append(R_AUTO)
        source = (
            DecisionSource.LAYA_PROPOSED
            if sug_priority == priority
            else DecisionSource.POLICY_FINALIZED
        )

    # --- allocation ----------------------------------------------------
    # Laya proposes a unit type; the policy table decides whether it suits the incident.
    # A LOW priority sends no unit, so there is nothing to replace.
    recommended = [rec_resource] if rec_resource else []
    substitution = None
    if recommended and priority != Priority.LOW:
        recommended, substitution = operator_types(ctx.incident.incident_type, recommended)
    if ctx.held_units:
        allocation = keep_units(ctx.pool, ctx.held_units, recommended)
    else:
        allocation = allocate_for_incident(
            ctx.pool,
            incident_id=ctx.incident.incident_id,
            zone=ctx.incident.zone,
            incident_type=ctx.incident.incident_type,
            priority=priority,
            recommended=recommended,
            policy_position=ctx.policy_position,
            travel=ctx.travel,
        )
    if substitution:
        reasons.append(substitution)
        allocation.review = allocation.review.model_copy(
            update={"type_substitution": substitution}
        )
    if ctx.policy_position == PolicyPosition.ECO and allocation.tried:
        rules.append(R_ECO)
        reasons.append(
            "Eco policy: allocation picks the candidate with the highest eco_score."
        )
    if allocation.contention:
        rules.append(R_CONTENTION)
        reasons.append(
            "Required resources unavailable; contention escalation instead of a "
            "false successful allocation."
        )
        return _finalize(base, DecisionState.CONTENTION_ESCALATION, priority,
                         source, rules=rules, reasons=reasons, allocation=allocation,
                         overall=overall)

    reasons.append(f"Automated decision approved at {priority.value} priority.")
    return _finalize(base, state, priority, source, rules=rules, reasons=reasons,
                     allocation=allocation, overall=overall)


# --- helpers ----------------------------------------------------------


def _signals(ctx: DecisionContext) -> Signals:
    return Signals(
        severity=SeveritySignal(
            status=ctx.severity.status,
            prediction=ctx.severity.prediction,
            confidence=ctx.severity.confidence,
        ),
        traffic=TrafficSignal(
            status=ctx.traffic.status,
            predicted_congestion_delta=(
                float(ctx.traffic.prediction) if ctx.traffic.prediction else None
            ),
            confidence=ctx.traffic.confidence,
        ),
        data_quality=DataQualitySignal(
            data_quality_score=ctx.anomaly.data_quality_score,
            anomaly=ctx.anomaly.data_quality_anomaly,
            reasons=ctx.anomaly.reasons,
        ),
        situational_anomaly=ctx.anomaly.situational_anomaly,
        anomaly=ctx.anomaly,
    )


def _outside_service_area(incident: IncidentRecord, radius_km: float) -> str | None:
    """Why the report lies outside the service area, with the distances; None if inside.

    Outside means more than `radius_km` from the service centre, or more than
    MAX_ZONE_OFFSET_KM from the centroid of the zone the report names. A report with no
    usable coordinates is inside by construction."""
    lat, lon = incident.lat, incident.lon
    if lat is None or lon is None or not (math.isfinite(lat) and math.isfinite(lon)):
        return None
    parts: list[str] = []
    from_centre = haversine_km(*SERVICE_CENTRE, lat, lon)
    if from_centre > radius_km:
        parts.append(
            f"Report location ({lat:.4f}, {lon:.4f}) is {from_centre:.1f} km from the "
            f"service centre, beyond the {radius_km:g} km service radius."
        )
    centroid = ZONE_CENTROIDS.get(incident.zone)
    if centroid is not None:
        from_zone = haversine_km(*centroid, lat, lon)
        if from_zone > MAX_ZONE_OFFSET_KM:
            parts.append(
                f"Report location is {from_zone:.1f} km from the centroid of its stated "
                f"zone ({incident.zone.value}), beyond the {MAX_ZONE_OFFSET_KM:g} km limit."
            )
    return " ".join(parts) if parts else None


def _priority_or_low(severity: ModelOutput) -> Priority:
    if severity.status == ModelStatus.OK and severity.prediction:
        p = Priority(severity.prediction)
        return p if p != Priority.CRITICAL else Priority.HIGH
    return Priority.LOW


def _record(
    ctx: DecisionContext,
    signals: Signals,
    rules: list[str],
    reasons: list[str],
    *,
    state: DecisionState,
    priority: Priority,
    laya,
    laya_ok: bool,
    sug_priority,
    sug_review,
    rec_resource,
    ac_priority,
) -> DecisionRecord:
    kept = keep_units(ctx.pool, ctx.held_units, []) if ctx.held_units else None
    return DecisionRecord(
        decision_id=ctx.decision_id,
        incident_id=ctx.incident.incident_id,
        state=state,
        priority=priority,
        matched_rules=list(rules),
        signals=signals,
        laya=_laya_block(laya, sug_priority, sug_review, rec_resource, ac_priority),
        laya_answer_confidence=ac_priority,
        recommended_resources=[rec_resource] if rec_resource else [],
        reasons=list(reasons),
        decision_time_simulated=ctx.now,
        policy_position=ctx.policy_position,
        objective_weights=weights_for(ctx.policy_position),
        trust=ctx.trust,
        assigned_resource_ids=kept.assigned_ids if kept else [],
        unit_review=kept.review if kept else None,
    )


def _laya_block(laya, sug_priority, sug_review, rec_resource, ac_priority):
    from jevcity.schemas import LayaBlock

    return LayaBlock(
        status=laya.status,
        checkpoint=laya.checkpoint,
        router_model=laya.router_model,
        device=laya.device,
        suggested_priority=sug_priority,
        suggested_needs_human_review=sug_review,
        recommended_resource_type=rec_resource,
        answer_confidence_priority=ac_priority,
        distribution=priority_distribution(laya),
        state_hash=laya.state_hash,
        questions_hash=laya.questions_hash,
        latency_ms=laya.latency_ms,
        guardrail_applied=True,
        final_decision_source=DecisionSource.POLICY_FINALIZED,
    )


def _finalize(
    base: DecisionRecord,
    state: DecisionState,
    priority: Priority,
    source: DecisionSource,
    *,
    rules: list[str],
    reasons: list[str],
    allocation,
    overall: float | None = None,
) -> DecisionRecord:
    if base.assigned_resource_ids:  # the base record holds only units kept from before
        reasons.append(
            f"{', '.join(base.assigned_resource_ids)}: kept from an earlier decision on this "
            "incident; this decision sends no further unit."
        )
    tried = allocation is not None and allocation.tried
    update: dict = {
        "state": state,
        "priority": priority,
        "matched_rules": list(dict.fromkeys(rules)),
        "reasons": list(dict.fromkeys(reasons)),
        "overall_confidence": overall if overall is not None else base.overall_confidence,
        "lineage": build_lineage(
            base.signals,
            rules,
            laya=base.laya,
            final_priority=priority,
            assigned_resource_ids=allocation.assigned_ids if tried else None,
            contention=allocation.contention if allocation is not None else False,
        ),
    }
    if base.laya is not None:
        update["laya"] = base.laya.model_copy(update={"final_decision_source": source})
    if allocation is not None:
        update["assigned_resource_ids"] = allocation.assigned_ids
        update["available_resource_ids"] = allocation.available_ids
        update["unit_review"] = allocation.review
        if allocation.requested_types:
            update["recommended_resources"] = allocation.requested_types
    return base.model_copy(update=update)
