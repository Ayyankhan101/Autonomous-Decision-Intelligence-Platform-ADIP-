"""Real decisions from the engine for every policy rule path, for the history tests.

The models and Laya are replaced by fixed stand-ins, so each scenario reaches one path of the
guardrail on purpose. The records come from `JevCityEngine.process_pending`, not from hand-made data.
"""
from __future__ import annotations

from collections.abc import Callable

from model_stubs import FixedSeverity, FixedTraffic

from jevcity.audit.log import AuditLog
from jevcity.decision_engine.engine import JevCityEngine
from jevcity.decision_engine.laya_adapter.adapter import LayaAdapter
from jevcity.schemas import (
    AnomalyOutput,
    DecisionRecord,
    IncidentType,
    InjectionMode,
    LayaMode,
    LayaStatus,
    ModelStatus,
    SeverityHint,
    Zone,
)
from jevcity.simulation.seeds import SeedConfig
from jevcity.simulation.state import SimulationState

CENTRAL = (34.007, 71.575)
KARACHI = (24.86, 67.01)


class FixedAnomaly:
    name = "anomaly_detector"
    version = "anom-test-0.0.1"

    def __init__(self, score=0.05, dq_anomaly=False, situational=False, reasons=()):
        self.output = AnomalyOutput(
            data_quality_anomaly=dq_anomaly,
            data_quality_score=score,
            situational_anomaly=situational,
            reasons=list(reasons),
        )

    def predict(self, *_args, **_kwargs) -> AnomalyOutput:
        return self.output


class ScriptedLaya(LayaAdapter):
    """The mock adapter, with the priority, the review flag and the confidence set by the test."""

    def __init__(self, priority=None, review=False, answer_confidence=0.8, **kwargs):
        super().__init__(mode=LayaMode.MOCK, **kwargs)
        self.priority = priority
        self.review = review
        self.answer_confidence = answer_confidence

    def _mock_answers(self, state) -> dict:
        answers = LayaAdapter._mock_answers(state)
        if self.priority is not None:
            rest = (1 - 0.7) / 3
            distribution = {p: (0.7 if p == self.priority else rest) for p in answers["priority"]["distribution"]}
            answers["priority"] = {
                "choice": self.priority,
                "confidence": 0.7,
                "answer_confidence": self.answer_confidence,
                "distribution": distribution,
            }
        else:
            answers["priority"]["answer_confidence"] = self.answer_confidence
        answers["needs_human_review"] = {"noul": 0.9 if self.review else 0.1, "answer_confidence": 0.9}
        return answers


def make_engine(
    *,
    severity=("HIGH", 0.9),
    traffic=(0.2, 0.9),
    anomaly: FixedAnomaly | None = None,
    adapter: LayaAdapter | None = None,
    severity_status: ModelStatus = ModelStatus.OK,
    audit_path: str = ":memory:",
) -> JevCityEngine:
    return JevCityEngine(
        SimulationState(SeedConfig(1, 1)),
        adapter=adapter or LayaAdapter(mode=LayaMode.MOCK),
        audit=AuditLog(audit_path),
        severity=FixedSeverity(severity[0], severity[1], severity_status),
        traffic=FixedTraffic(*traffic),
        anomaly=anomaly or FixedAnomaly(),
    )


def report(
    engine: JevCityEngine,
    kind: str = "fire",
    zone: Zone = Zone.CENTRAL,
    point: tuple[float, float] = CENTRAL,
    *,
    severity: SeverityHint = SeverityHint.SEVERE,
    bad_data: InjectionMode | None = None,
    notes: str | None = None,
    source_id: str = "sensor-auto-01",
) -> DecisionRecord:
    engine.simulation.inject_incident(
        IncidentType(kind),
        zone,
        severity,
        lat=point[0],
        lon=point[1],
        bad_data_mode=bad_data,
        notes=notes,
        source_id=source_id,
    )
    return engine.process_pending()[-1]


def _scenario(build: Callable[[], JevCityEngine], **report_args) -> Callable[[], DecisionRecord]:
    def run() -> DecisionRecord:
        engine = build()
        return report(engine, **report_args)

    return run


def _no_fire_trucks() -> JevCityEngine:
    engine = make_engine()
    for unit in engine.simulation.pool.available():
        if unit.type.value == "fire_truck":
            engine.simulation.pool.take_offline(unit.resource_id)
    return engine


# name -> a function that returns the record of one real decision
SCENARIOS: dict[str, Callable[[], DecisionRecord]] = {
    "approved": _scenario(make_engine),
    "rejected_input": _scenario(make_engine, bad_data=InjectionMode.OUT_OF_RANGE),
    "model_failure": _scenario(lambda: make_engine(severity_status=ModelStatus.ERROR)),
    "outside_area": _scenario(make_engine, point=KARACHI),
    "data_quality": _scenario(
        lambda: make_engine(anomaly=FixedAnomaly(0.2, True, False, ["dq_model_score:0.20", "conflicting_severity"]))
    ),
    "critical_two_signals": _scenario(lambda: make_engine(severity=("CRITICAL", 0.9), traffic=(0.7, 0.9))),
    "critical_one_signal": _scenario(lambda: make_engine(severity=("CRITICAL", 0.9), traffic=(0.1, 0.9))),
    "critical_lowered_by_data_quality": _scenario(
        lambda: make_engine(
            severity=("CRITICAL", 0.9), traffic=(0.7, 0.9), anomaly=FixedAnomaly(0.2, True, False, ["injected_data"])
        )
    ),
    "laya_asks_for_a_person": _scenario(lambda: make_engine(adapter=ScriptedLaya(review=True))),
    "laya_unsure": _scenario(lambda: make_engine(adapter=ScriptedLaya(answer_confidence=0.3))),
    "low_confidence": _scenario(lambda: make_engine(severity=("HIGH", 0.5))),
    "no_unit_free": _scenario(_no_fire_trucks),
    "low_priority": _scenario(lambda: make_engine(severity=("LOW", 0.9))),
    "laya_unavailable": _scenario(
        lambda: make_engine(adapter=LayaAdapter(mode=LayaMode.MOCK, force_status=LayaStatus.TIMEOUT))
    ),
    "laya_unavailable_and_outside_area": _scenario(
        lambda: make_engine(adapter=LayaAdapter(mode=LayaMode.MOCK, force_status=LayaStatus.TIMEOUT)),
        point=KARACHI,
    ),
    "laya_suggests_critical_models_agree_on_high": _scenario(
        lambda: make_engine(adapter=ScriptedLaya(priority="CRITICAL"))
    ),
    "laya_suggests_critical_severity_high_two_other_signals": _scenario(
        lambda: make_engine(traffic=(0.7, 0.9), anomaly=FixedAnomaly(situational=True))
    ),
}
