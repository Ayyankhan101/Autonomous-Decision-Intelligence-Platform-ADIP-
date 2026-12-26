"""The eight named policy checks and the policy result of one stored decision.

Both are read from the record alone. The order of `matched_rules` is not the order in which the
guardrail ran, so it is never used for that: the order and the early exits come from
`jevcity/decision_engine/guardrail/policy.py` (`decide`). A rule that fired gives `review` (the case
goes to a person) or `failed` (the rule blocked or rejected something). `passed` only when the
record proves that the check ran and did not fire. A check that policy never reached, or that had
nothing to test, is `not_applicable`, and its detail says why.
"""
from __future__ import annotations

from collections.abc import Sequence

from jevcity.decision_engine.guardrail import policy as rules
from jevcity.decision_engine.guardrail.allocate import KEPT_REASON
from jevcity.decision_engine.guardrail.confidence import (
    LAYA_ANSWER_CONFIDENCE_GATE,
    OVERALL_GATE,
    critical_signal_count,
)
from jevcity.schemas import (
    CheckResult,
    DecisionRecord,
    DecisionState,
    LayaStatus,
    PolicyCheck,
    PolicyResult,
    Priority,
    ResourceStatus,
    ValidationResult,
)

CHECK_NAMES = (
    "Report is complete and readable",
    "Inside the service area",
    "Reports agree",
    "Critical only with two model signals",
    "Laya cannot raise a case to Critical",
    "Laya did not ask for a person",
    f"Overall confidence is at least {OVERALL_GATE:.2f}",
    "A suitable unit is free",
)
_IDS = (
    "report-readable",
    "service-area",
    "reports-agree",
    "critical-two-signals",
    "laya-critical",
    "laya-person",
    "confidence",
    "unit-free",
)
# The rules that send a case to a person without stopping the guardrail. They are collected, not
# short-circuited, so a held record proves that the checks of all of them ran.
_HOLD_RULES = frozenset(
    {
        rules.R_DQ_HOLD,
        rules.R_OUTSIDE_AREA,
        rules.R_LAYA_REVIEW,
        rules.R_LAYA_LOW_AC,
        rules.R_LOW_CONF,
        rules.R_OPERATOR_STOP,
    }
)

_Outcome = tuple[CheckResult, str, str | None]


def policy_result(record: DecisionRecord) -> PolicyResult:
    """What policy itself decided. An override keeps the rules of the decision it follows, so it
    gives the same answer as that decision."""
    matched = set(record.matched_rules)
    if rules.R_INPUT_REJECT in matched or record.state == DecisionState.REJECTED_INPUT:
        return "rejected"
    if rules.R_CONTENTION in matched or record.state == DecisionState.CONTENTION_ESCALATION:
        return "escalated"
    if (
        rules.R_MODEL_FAILURE in matched
        or matched & _HOLD_RULES
        or record.state == DecisionState.HOLD_FOR_HUMAN
    ):
        return "held"
    return "allowed"


def policy_checks(
    record: DecisionRecord, validations: Sequence[ValidationResult] = ()
) -> list[PolicyCheck]:
    """The eight checks of a decision that policy made. Give it the policy decision, not the
    override that replaced it: an override runs no checks. `validations` (the input checks of the
    case) are used only to name soft warnings in the first check."""
    matched = set(record.matched_rules)
    stop = _stopping_rule(record, matched)
    held = bool(matched & _HOLD_RULES)
    outcomes: list[_Outcome] = [
        _readable(record, stop, validations),
        _guarded(stop, lambda: _service_area(record, matched)),
        _guarded(stop, lambda: _reports_agree(record, matched)),
        _guarded(stop, lambda: _critical_signals(record, matched)),
        _guarded(stop, lambda: _laya_critical(record, matched)),
        _guarded(stop, lambda: _laya_person(record, matched)),
        _guarded(stop, lambda: _confidence(record, matched)),
        _guarded(stop, lambda: _unit_free(record, matched, held)),
    ]
    return [
        PolicyCheck(id=id_, name=name, result=result, detail=detail, rule_id=rule_id)
        for id_, name, (result, detail, rule_id) in zip(_IDS, CHECK_NAMES, outcomes, strict=True)
    ]


def _stopping_rule(record: DecisionRecord, matched: set[str]) -> str | None:
    """The two rules that end the guardrail at once. Every later check is then not reached."""
    if rules.R_INPUT_REJECT in matched or record.state == DecisionState.REJECTED_INPUT:
        return rules.R_INPUT_REJECT
    if rules.R_MODEL_FAILURE in matched:
        return rules.R_MODEL_FAILURE
    return None


def _guarded(stop: str | None, run) -> _Outcome:
    if stop is None:
        return run()
    why = (
        "The report was rejected"
        if stop == rules.R_INPUT_REJECT
        else "A model failed and policy sent the case to a person"
    )
    return "not_applicable", f"{why} ({stop}), so policy did not run this check.", stop


def _readable(
    record: DecisionRecord, stop: str | None, validations: Sequence[ValidationResult]
) -> _Outcome:
    if stop == rules.R_INPUT_REJECT:
        return "failed", " ".join(record.reasons) or "The report was rejected.", stop
    # a soft warning does not reject a report: it passes, and the warning is named
    warnings = [w.code for v in validations for w in v.soft_warnings]
    if warnings:
        codes = ", ".join(dict.fromkeys(warnings))
        noun = "warning" if len(warnings) == 1 else "warnings"
        return "passed", f"The report passed the input checks, with {len(warnings)} soft {noun}: {codes}.", None
    return "passed", "The report passed the input checks.", None


def _service_area(record: DecisionRecord, matched: set[str]) -> _Outcome:
    if rules.R_OUTSIDE_AREA in matched:
        text = " ".join(r for r in record.reasons if r.startswith("Report location"))
        return "review", text or "The report is outside the service area.", rules.R_OUTSIDE_AREA
    return "passed", "Policy did not hold this report for its location.", None


def _reports_agree(record: DecisionRecord, matched: set[str]) -> _Outcome:
    quality = record.signals.data_quality
    if rules.R_DQ_HOLD in matched:
        why = f": {', '.join(quality.reasons)}" if quality.reasons else ""
        return (
            "review",
            f"The data-quality check flagged this report (score {quality.data_quality_score:.2f}){why}.",
            rules.R_DQ_HOLD,
        )
    return (
        "passed",
        "The data-quality check found no contradiction or injected data "
        f"(score {quality.data_quality_score:.2f}).",
        None,
    )


def _models_say_critical(record: DecisionRecord) -> tuple[bool, int]:
    """Whether the severity model said Critical, and how many of the three eligible model signals
    reached Critical. The same inputs and thresholds as `decide`."""
    signals = record.signals
    delta = signals.traffic.predicted_congestion_delta or 0.0
    severity_crossed = signals.severity.prediction == Priority.CRITICAL.value
    count = critical_signal_count(
        severity_crossed=severity_crossed,
        traffic_crossed=delta >= rules.CRITICAL_TRAFFIC_THRESHOLD,
        situational_anomaly=signals.situational_anomaly,
    )
    return severity_crossed, count


def _critical_signals(record: DecisionRecord, matched: set[str]) -> _Outcome:
    severity_crossed, count = _models_say_critical(record)
    if rules.R_INV5 in matched:
        if severity_crossed and count < 2:
            return (
                "failed",
                f"The severity model said Critical, but only {count} of 3 model signals reached "
                "Critical (two are needed). Policy lowered it to High.",
                rules.R_INV5,
            )
        return (
            "failed",
            "Critical was lowered to High because the data-quality check flagged this report.",
            rules.R_INV5,
        )
    if severity_crossed:
        text = f"The severity model said Critical and {count} of 3 model signals agree (two are needed)."
        if rules.R_DQ_HOLD in matched and record.priority == Priority.HIGH:
            text += " Policy lowered it to High for another reason: the data-quality check flagged this report."
        return "passed", text, None
    return "not_applicable", "The severity model did not say Critical, so this rule had nothing to limit.", None


def _laya_advice(record: DecisionRecord) -> str | None:
    """Why Laya gave no advice, or None when it did."""
    laya = record.laya
    if laya is None or laya.status != LayaStatus.OK:
        status = laya.status.value if laya else "missing"
        return f"Laya gave no advice (its status was {status}), so policy used its own rules."
    return None


def _laya_critical(record: DecisionRecord, matched: set[str]) -> _Outcome:
    missing = _laya_advice(record)
    if missing:
        return "not_applicable", missing, rules.R_LAYA_FALLBACK if rules.R_LAYA_FALLBACK in matched else None
    suggested = record.laya.suggested_priority
    severity_crossed, count = _models_say_critical(record)
    if rules.R_LAYA_CRITICAL_BLOCKED in matched:
        if severity_crossed:
            why = (
                f"only {count} of 3 model signals reached Critical (two are needed)"
            )
        else:
            said = record.signals.severity.prediction or "no priority"
            why = f"the severity model said {said}, not Critical, which the rule needs"
        return (
            "failed",
            f"Laya suggested Critical, but {why}, so policy did not follow Laya.",
            rules.R_LAYA_CRITICAL_BLOCKED,
        )
    if suggested == Priority.CRITICAL:
        return (
            "passed",
            f"Laya suggested Critical and {count} of 3 model signals support it, so nothing was blocked.",
            None,
        )
    named = suggested.value if suggested else "no priority"
    return "not_applicable", f"Laya suggested {named}, not Critical.", None


def _laya_person(record: DecisionRecord, matched: set[str]) -> _Outcome:
    missing = _laya_advice(record)
    if missing:
        return "not_applicable", missing, rules.R_LAYA_FALLBACK if rules.R_LAYA_FALLBACK in matched else None
    confidence = record.laya_answer_confidence
    asked = rules.R_LAYA_REVIEW in matched
    unsure = rules.R_LAYA_LOW_AC in matched
    if asked or unsure:
        parts = []
        if asked:
            parts.append("Laya asked for a person to review this case.")
        if unsure:
            seen = "gave no confidence for" if confidence is None else f"had confidence {confidence:.3f} in"
            limit = f", below the limit {LAYA_ANSWER_CONFIDENCE_GATE:.2f}" if confidence is not None else ""
            parts.append(f"Laya {seen} its priority answer{limit}, so policy asked for a person.")
        return "review", " ".join(parts), rules.R_LAYA_REVIEW if asked else rules.R_LAYA_LOW_AC
    return (
        "passed",
        f"Laya did not ask for a person, and its priority answer had confidence {confidence:.3f} "
        f"(limit {LAYA_ANSWER_CONFIDENCE_GATE:.2f}).",
        None,
    )


def _confidence(record: DecisionRecord, matched: set[str]) -> _Outcome:
    overall = record.overall_confidence
    if overall is None:
        return "not_applicable", "No overall confidence was stored for this decision.", None
    text = f"Confidence {overall:.3f}, limit {OVERALL_GATE:.2f}."  # 0.597 must not read as 0.60
    if rules.R_LOW_CONF in matched:
        return "review", text, rules.R_LOW_CONF
    return "passed", text, None


def _noun(unit_type) -> str:
    return unit_type.value.replace("_", " ")


def _free_count(record: DecisionRecord, unit_type) -> str:
    units = [u for u in record.unit_review.units if u.type == unit_type] if record.unit_review else []
    free = sum(1 for u in units if u.status == ResourceStatus.AVAILABLE)
    return f"{free} of {len(units)} {_noun(unit_type)}s free"


def _unit_free(record: DecisionRecord, matched: set[str], held: bool) -> _Outcome:
    kept = [
        u.resource_id
        for u in (record.unit_review.units if record.unit_review else [])
        if u.selected and u.reason == KEPT_REASON
    ]
    if kept:
        return (
            "not_applicable",
            f"{', '.join(kept)} stays from an earlier decision on this incident, so no other unit was compared.",
            None,
        )
    if held:
        return (
            "not_applicable",
            "Units were not compared because policy held the case for a person.",
            None,
        )
    review = record.unit_review
    if rules.R_CONTENTION in matched:
        wanted = record.recommended_resources or (review.unavailable_types if review else [])
        names = ", ".join(_noun(t) for t in wanted) or "unit"
        counts = "; ".join(_free_count(record, t) for t in wanted)
        return (
            "review",
            f"No suitable unit was free when policy decided (wanted: {names}"
            f"{'; ' + counts if counts else ''}). Policy escalated instead of sending one.",
            rules.R_CONTENTION,
        )
    if review is None:
        return "not_applicable", "Units were not compared for this decision.", None
    chosen = [u for u in review.units if u.selected]
    if chosen:
        unit_type = chosen[0].type
        skipped = ", ".join(_noun(t) for t in review.unavailable_types)
        lead = f"No {skipped} was free, so policy tried the next type. " if skipped else ""
        sent = ", ".join(record.assigned_resource_ids)
        return "passed", f"{lead}{_free_count(record, unit_type)}; policy sent {sent}.", None
    if record.priority == Priority.LOW:
        return "not_applicable", "Policy sends no unit for LOW priority, so none was compared.", None
    return "not_applicable", "No unit was sent and no shortage was stored.", None
