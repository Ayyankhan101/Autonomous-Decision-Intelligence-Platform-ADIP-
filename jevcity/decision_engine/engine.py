"""Decision engine orchestrator: validation → correlation → features → model outputs →
Laya advisory → guardrail → audit. Live path persists; What-If path never does (Invariants 6/15)."""
from __future__ import annotations

import copy
import threading
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass

from jevcity.audit.log import AuditLog
from jevcity.geo import DEFAULT_SERVICE_RADIUS_KM
from jevcity.features.engineer import build_features, history_features
from jevcity.ingestion.correlate import correlate
from jevcity.ingestion.trust import TrustRegistry
from jevcity.ingestion.validate import validate_raw
from jevcity.models.anomaly import AnomalyDetector
from jevcity.models.severity import SeverityModel
from jevcity.models.traffic import TrafficModel
from jevcity.models.wrapper import AnomalyWrapper, ModelWrapper
from jevcity.routing import RoadTimeEstimator
from jevcity.schemas import (
    AuditLayaMetadata,
    DecisionRecord,
    DecisionState,
    EventEnvelope,
    IncidentLifecycle,
    IncidentType,
    LayaMode,
    ModelStatus,
    NormalizedLayaResponse,
    OverrideRecord,
    OverrideRequest,
    OverrideType,
    PolicyPosition,
    Priority,
    ResourceStatus,
    ResourceType,
    UnitAssessment,
    UnitReview,
    ValidationResult,
    ValidationStatus,
    VisionAttachment,
    VisionFacts,
    Zone,
    WhatIfRequest,
    WhatIfResult,
    WhatIfScenario,
)
from jevcity.simulation.state import SimulationState
from jevcity.schemas.resources import IncidentRecord

from . import friction
from .guardrail.allocate import allocate_for_incident, operator_types
from .guardrail.policy import DecisionContext, decide
from .laya_adapter.adapter import LayaAdapter
from .laya_adapter.questions import QUESTIONS_VERSION
from .laya_adapter.state_builder import build_state
from .policy_position import weights_for


class AuditWriteError(RuntimeError):
    """An operator action could not be audited, so it was not applied (fail closed)."""


class SupersededDecisionError(RuntimeError):
    """The decision an operator acted on is no longer the incident's current one."""


class IncidentResolvedError(RuntimeError):
    """The incident is already resolved, so it cannot be resolved, dismissed or given units again."""


@dataclass
class _ManualAssignment:
    """What an operator's ASSIGN_RESOURCES did: units taken, the review, notes to record."""

    assigned_ids: list[str]
    review: UnitReview
    notes: list[str]


class JevCityEngine:
    def __init__(
        self,
        simulation: SimulationState,
        *,
        adapter: LayaAdapter | None = None,
        audit: AuditLog | None = None,
        severity: SeverityModel | None = None,
        traffic: TrafficModel | None = None,
        anomaly: AnomalyDetector | None = None,
        service_radius_km: float = DEFAULT_SERVICE_RADIUS_KM,
    ) -> None:
        self.simulation = simulation
        # Reports farther than this from the service centre are held (service-area rule).
        self.service_radius_km = service_radius_km
        self.adapter = adapter or LayaAdapter(mode=LayaMode.MOCK)
        self.audit = audit or AuditLog()
        self.severity = ModelWrapper(severity or SeverityModel())
        self.traffic = ModelWrapper(traffic or TrafficModel())
        self.anomaly = AnomalyWrapper(anomaly or AnomalyDetector())
        self.trust = TrustRegistry()
        self.travel_times = RoadTimeEstimator(mock=not simulation.uses_station_fleet)
        self.decisions: dict[str, DecisionRecord] = {}
        self.decision_history: list[DecisionRecord] = []
        # Called under the lock with every record that is kept, so the history misses none.
        # What-If and dry runs never get here. It must not raise.
        self.on_record: Callable[[DecisionRecord], None] | None = None
        self._latest_by_incident: dict[str, DecisionRecord] = {}
        self._latest_cached_len = 0
        self.validation_by_event: dict[str, ValidationResult] = {}
        # incident_id → validations, maintained alongside validation_by_event so
        # _validation_for is O(1)-per-incident instead of scanning every event
        # ever validated.
        self._validation_by_incident: dict[str, list[ValidationResult]] = {}
        self.policy_position: PolicyPosition = PolicyPosition.RESPONSE_TIME
        self.audit_write_failed: bool = False
        # Optional, instance-local human-reviewed primary allocation strategy.
        self.override_route_selector = None
        self._processed = 0
        # continue past ids already in a durable audit chain so a restart never
        # reissues dec-000001 (ambiguous audit lookups / override references)
        self._counter = self.audit.max_decision_seq()
        # same for incident ids: the simulation's generator restarts at inc-00001
        self.simulation.seed_incident_counter(self.audit.max_incident_seq())
        self._sandbox_counter = 0
        # The engine, resource pool and id counters are shared mutable state, and the API
        # runs handlers on a thread pool while the feed daemon appends events. Every
        # mutating operation holds this lock (see `serialized` in api/app.py).
        self.lock = threading.RLock()

    @contextmanager
    def sandbox_scope(self) -> Iterator[None]:
        """Isolate a What-If run: every side effect the sandbox would otherwise leave on
        live state (clock tick, seeded RNG draw, id counter, trust scores, appended
        events/incidents) is rolled back on exit (Invariants 6/15)."""
        sim = self.simulation
        saved = {
            "clock": sim.clock.now,
            "fired": sim.second_emergency_fired,
            "incident_counter": sim.generator._incident_counter,
            "event_counter": sim.generator._event_counter,
            "session_state": sim.session_rng.getstate(),
            "scenario_state": sim.scenario_rng.getstate(),
            "raw_len": len(sim.raw_events),
            "event_len": len(sim.events),
            "incident_ids": set(sim.incidents),
            "counter": self._counter,
            "trust": copy.deepcopy(self.trust),
        }
        try:
            yield
        finally:
            sim.clock.reset(saved["clock"])
            sim.second_emergency_fired = saved["fired"]
            sim.generator._incident_counter = saved["incident_counter"]
            sim.generator._event_counter = saved["event_counter"]
            sim.session_rng.setstate(saved["session_state"])
            sim.scenario_rng.setstate(saved["scenario_state"])
            del sim.raw_events[saved["raw_len"]:]
            del sim.events[saved["event_len"]:]
            for incident_id in list(sim.incidents):
                if incident_id not in saved["incident_ids"]:
                    del sim.incidents[incident_id]
            self._counter = saved["counter"]
            self.trust = saved["trust"]

    # --- live path ------------------------------------------------------

    def process_pending(self) -> list[DecisionRecord]:
        """One decision per incident per batch: every raw event is validated, but
        correlated reports re-evaluate the same incident once (latest state wins)."""
        pending = self.simulation.raw_events[self._processed:]
        self._processed = len(self.simulation.raw_events)
        by_incident: dict[str, tuple[dict, ValidationResult]] = {}
        for raw in pending:
            validation = validate_raw(raw)
            prev = self.validation_by_event.get(validation.event_id)
            self.validation_by_event[validation.event_id] = validation
            if prev is None:
                self._validation_by_incident.setdefault(
                    validation.incident_id, []
                ).append(validation)
            key = str(raw.get("incident_id", "unknown"))
            by_incident[key] = (raw, validation)
        return [
            self._process_one(raw, validation)
            for raw, validation in by_incident.values()
        ]

    def _process_one(
        self, raw: dict, validation: ValidationResult
    ) -> DecisionRecord:
        incident_id = str(raw.get("incident_id", "unknown"))
        incident = self.simulation.incidents.get(incident_id)
        if incident is None:
            incident = self._rejected_shell(incident_id)
            self.simulation.incidents[incident_id] = incident

        if validation.validation_status == ValidationStatus.HARD_REJECTED:
            incident.validation_status = ValidationStatus.HARD_REJECTED
            record = self._rejected_decision(incident, validation)
            self._persist(record, incident)
            return record

        record = self.decide_for(
            incident_id,
            pool=self.simulation.pool,
            adapter=self.adapter,
            dry_run=False,
        )
        self._persist(record, incident)
        return record

    def _rejected_decision(
        self, incident: IncidentRecord, validation: ValidationResult
    ) -> DecisionRecord:
        """Invariant 1: hard-invalid input never reaches models or Laya."""
        from jevcity.schemas import DataQualitySignal, SeveritySignal, Signals, TrafficSignal

        from .lineage import build_lineage

        self._counter += 1
        signals = Signals(
            severity=SeveritySignal(status=ModelStatus.INVALID_INPUT),
            traffic=TrafficSignal(status=ModelStatus.INVALID_INPUT),
            data_quality=DataQualitySignal(
                data_quality_score=1.0, anomaly=True,
                reasons=["hard_invalid_input"],
            ),
        )
        return DecisionRecord(
            decision_id=f"dec-{self._counter:06d}",
            incident_id=incident.incident_id,
            state=DecisionState.REJECTED_INPUT,
            priority=Priority.LOW,
            matched_rules=["R-INPUT-REJECT-01"],
            signals=signals,
            laya=None,
            reasons=[
                "Hard-invalid input rejected; automated priority suppressed.",
                "; ".join(f.message for f in validation.hard_errors[:5]),
            ],
            decision_time_simulated=self.simulation.clock.now,
            lineage=build_lineage(signals, ["R-INPUT-REJECT-01"]),
        )

    def decide_for(
        self,
        incident_id: str,
        *,
        pool,
        adapter: LayaAdapter,
        dry_run: bool = False,
        policy_position: PolicyPosition | None = None,
    ) -> DecisionRecord:
        """Pure decision computation against `pool` (live or sandbox). No persistence."""
        incident = self.simulation.incidents[incident_id]
        reports = self.simulation.reports_for(incident_id)
        validation = self._validation_for(incident_id, reports)

        if not reports:
            raise KeyError(f"no reports for incident {incident_id}")

        correlation = correlate(reports)
        self.trust.observe(reports)
        trust_block = self.trust.block_for(sorted({r.source_id for r in reports}))
        primary = sorted(reports, key=lambda e: e.simulated_time)[0]
        features = build_features(
            reports,
            history=history_features(
                self.simulation.incidents,
                primary.location.zone.value,
                primary.incident_type.value,
                exclude_id=incident_id,
            ),
        )
        severity_out = self.severity.predict(features)
        traffic_out = self.traffic.predict(features)
        anomaly_out = self.anomaly.predict(
            features, reports, validation, correlation.contradictions
        )

        competing = sum(
            1
            for inc in list(self.simulation.incidents.values())  # snapshot: feed thread may insert
            if inc.incident_id != incident_id
            and inc.lifecycle
            in (
                IncidentLifecycle.DETECTED,
                IncidentLifecycle.VALIDATED,
                IncidentLifecycle.PRIORITIZED,
                IncidentLifecycle.RESOURCE_ASSIGNED,
                IncidentLifecycle.ACTIVE,
            )
        )
        state = build_state(
            incident_id=incident_id,
            primary=primary,
            features=features,
            severity=severity_out,
            traffic=traffic_out,
            anomaly=anomaly_out,
            available_ambulances=pool.available_count(ResourceType.AMBULANCE),
            active_competing_incidents=competing,
        )
        laya_response: NormalizedLayaResponse = adapter.ask(state)

        self._counter += 1
        record = decide(
            DecisionContext(
                incident=incident,
                validation=validation,
                severity=severity_out,
                traffic=traffic_out,
                anomaly=anomaly_out,
                contradictions=correlation.contradictions,
                laya=laya_response,
                pool=pool,
                travel=self.travel_times(pool.available(), incident),
                now=self.simulation.clock.now,
                active_competing_incidents=competing,
                laya_mode=adapter.mode,
                decision_id=f"dec-{self._counter:06d}",
                policy_position=(
                    policy_position
                    if policy_position is not None
                    else self.policy_position
                ),
                trust=trust_block,
                service_radius_km=self.service_radius_km,
            )
        )
        return record.model_copy(update={"dry_run": dry_run})

    # --- persistence ----------------------------------------------------

    def _index(self, record: DecisionRecord) -> None:
        """Register a record (live, override, replay-persisted) in the decision
        registries and refresh the by-incident latest-decision cache."""
        self.decisions[record.decision_id] = record
        self.decision_history.append(record)
        self._latest_by_incident[record.incident_id] = record
        self._latest_cached_len = len(self.decision_history)
        if self.on_record is not None:
            self.on_record(record)

    def _persist(
        self,
        record: DecisionRecord,
        incident: IncidentRecord,
    ) -> DecisionRecord:
        self._index(record)
        self._advance_lifecycle(incident, record)
        self._append_audit(record, incident)
        return record

    @staticmethod
    def _advance_lifecycle(incident: IncidentRecord, record: DecisionRecord) -> None:
        if record.state == DecisionState.REJECTED_INPUT:
            incident.validation_status = ValidationStatus.HARD_REJECTED
            return
        if record.assigned_resource_ids:
            incident.assigned_resource_ids = list(record.assigned_resource_ids)
            incident.lifecycle = IncidentLifecycle.RESOURCE_ASSIGNED
        elif record.state in (DecisionState.AUTO_APPROVED, DecisionState.MODEL_DEGRADED):
            incident.lifecycle = IncidentLifecycle.PRIORITIZED
        elif incident.lifecycle == IncidentLifecycle.DETECTED:
            incident.lifecycle = IncidentLifecycle.VALIDATED

    def _append_audit(
        self,
        record: DecisionRecord,
        incident: IncidentRecord,
    ) -> None:
        """Audit failure must not crash the live path — flag it so the state payload
        surfaces an audit-write-failed banner (phase-5 UI state) instead of a 500."""
        laya = record.laya
        try:
            self.audit.append(
                actor="system",
                action="DECISION_EMITTED",
                reason="; ".join(record.reasons)[:1900],
                before_state=incident.lifecycle.value,
                after_state=record.state.value,
                decision_id=record.decision_id,
                incident_id=record.incident_id,
                policy_version=record.policy_version,
                model_versions={
                    "severity": self.severity.version,
                    "traffic": self.traffic.version,
                    "anomaly": self.anomaly.version,
                    "laya_checkpoint": laya.checkpoint if laya else "none",
                },
                laya=AuditLayaMetadata.from_laya_block(
                    laya, questions_version=QUESTIONS_VERSION
                ),
                timestamp=self.simulation.clock.now,
            )
        except Exception:
            self.audit_write_failed = True
        else:
            self.audit_write_failed = False

    # --- overrides (Invariant 7) ----------------------------------------

    def assess_override(
        self,
        decision_id: str,
        override_type: OverrideType,
        new_priority: Priority | None,
    ) -> friction.FrictionAssessment:
        """Rule-based impact preview (enhancement 4). Read-only: no state/audit writes."""
        if override_type != OverrideType.CHANGE_PRIORITY:
            # stray new_priority on other override types is not a priority raise
            new_priority = None
        decision = self.decisions.get(decision_id)
        if decision is None:
            raise KeyError(f"unknown decision {decision_id}")
        # the preview would otherwise advertise an action that apply_override refuses
        self.refuse_if_resolved(decision.incident_id)
        incident = self.simulation.incidents[decision.incident_id]
        plan: dict[str, object] = {}
        if override_type == OverrideType.ASSIGN_RESOURCES and self.override_route_selector is None:
            # Preview what apply_override will do: the same types, the first of them with a
            # free unit (apply takes one unit from it), not the minimum across Laya's types.
            types, substitution, rejected = self._operator_plan(decision, incident)
            if rejected:
                available = 0
                plan = {"input_rejected": True}
            else:
                available = next(
                    (n for n in map(self.simulation.pool.available_count, types) if n), 0
                )
                plan = {"assign_types": types, "type_substitution": substitution}
        elif decision.recommended_resources:
            available = min(
                self.simulation.pool.available_count(t)
                for t in decision.recommended_resources
            )
        else:
            available = self.simulation.pool.available_count()
        return friction.assess(
            decision,
            override_type,
            new_priority,
            incident,
            available_recommended=available,
            **plan,
        )

    def refuse_if_resolved(self, incident_id: str) -> None:
        """Raise IncidentResolvedError when the incident is closed; an unknown id passes
        (each caller reports unknown ids its own way)."""
        incident = self.simulation.incidents.get(incident_id)
        if incident is not None and incident.lifecycle == IncidentLifecycle.RESOLVED:
            raise IncidentResolvedError(f"incident {incident_id} is already resolved")

    def apply_override(self, req: OverrideRequest) -> DecisionRecord:
        original = self.decisions.get(req.decision_id)
        if original is None:
            raise KeyError(f"unknown decision {req.decision_id}")
        # Lost-update guard: an override builds its record from `original`, so applying it
        # to a decision that was already superseded (a later override or re-optimisation)
        # would silently discard that newer state.
        current = self._latest_decision(original.incident_id)
        if current is not None and current.decision_id != original.decision_id:
            raise SupersededDecisionError(
                f"decision {original.decision_id} was superseded by {current.decision_id}; "
                "reload and override the current decision"
            )
        # A resolved incident is closed: it takes no override of any type. Its decisions still
        # list the units it released, which may belong to another incident by now, so an
        # override built from them would mint a record claiming someone else's unit.
        self.refuse_if_resolved(original.incident_id)
        if req.override_type == OverrideType.CHANGE_PRIORITY and req.new_priority is None:
            raise ValueError("CHANGE_PRIORITY requires new_priority")
        # new_priority is meaningful only for CHANGE_PRIORITY: a stray value on any
        # other override type must not be graded as a priority raise (preview parity).
        effective_new = (
            req.new_priority if req.override_type == OverrideType.CHANGE_PRIORITY else None
        )
        new_priority = effective_new or original.priority
        assessment = self.assess_override(
            req.decision_id, req.override_type, effective_new
        )
        friction.enforce(assessment, req)
        route_allocation = None
        manual = None
        if req.override_type == OverrideType.ASSIGN_RESOURCES:
            if self.override_route_selector is not None:
                route_allocation = self.override_route_selector(self, original)
            if route_allocation is None:  # no selector, or it declined: the policy table decides
                manual = self._assign_by_policy(original)
        dismissing = req.override_type == OverrideType.DISMISS_INCIDENT
        self._counter += 1
        override_record = original.model_copy(
            update={
                "decision_id": f"dec-{self._counter:06d}",
                "state": DecisionState.OVERRIDE_ACTIVE,
                "priority": new_priority,
                "matched_rules": list(
                    dict.fromkeys(original.matched_rules + ["R-OVERRIDE-01"])
                ),
                "reasons": original.reasons
                + [f"Operator {req.operator_id} overrode decision "
                   f"({req.override_type.value}): {req.reason}"]
                + ([route_allocation["audit_suffix"].strip()] if route_allocation else [])
                + (manual.notes if manual else []),
                "override": OverrideRecord(
                    operator_id=req.operator_id,
                    override_type=req.override_type,
                    reason=req.reason,
                    timestamp=self.simulation.clock.now,
                    previous_state=original.state,
                    previous_priority=original.priority,
                    cited_clause=req.cited_clause,
                    reason_code=req.reason_code,
                    impact_tier=assessment.tier,
                    context_code=req.context_code,
                    break_glass=req.break_glass,
                ),
                "assigned_resource_ids": (
                    []  # a dismissal releases the units; its record must not claim them
                    if dismissing
                    else list(original.assigned_resource_ids)
                    if req.override_type.value != "ASSIGN_RESOURCES"
                    else self._assign_recommended(original, route_allocation, manual)
                ),
                **({"unit_review": None} if dismissing else {}),
            }
        )
        if manual is not None:
            # also when nothing was assigned: the review then states the shortage
            override_record = override_record.model_copy(update={
                "unit_review": self._merge_review(original, manual)
            })
        elif not dismissing and (
            override_record.assigned_resource_ids != original.assigned_resource_ids
        ):
            override_record = override_record.model_copy(update={
                "unit_review": self._operator_review(
                    original, override_record.assigned_resource_ids
                )
            })
        incident = self.simulation.incidents[original.incident_id]
        released = self._held_units(incident.incident_id) if dismissing else []
        # Invariant 7: audit first. An override that cannot be audited must not take
        # effect, so release any units the copy above just assigned and fail closed.
        try:
            self.audit.append(
                actor=req.operator_id,
                action="OVERRIDE_APPLIED",
                reason=req.reason
                + (route_allocation["audit_suffix"] if route_allocation else "")
                + (f" {' '.join(manual.notes)}" if manual and manual.notes else "")
                + (self._resolution_note(released) if dismissing else ""),
                before_state=original.state.value,
                after_state=DecisionState.OVERRIDE_ACTIVE.value,
                decision_id=original.decision_id,
                incident_id=original.incident_id,
                policy_version=original.policy_version,
                laya=AuditLayaMetadata.from_laya_block(
                    original.laya, questions_version=QUESTIONS_VERSION
                ),
                timestamp=self.simulation.clock.now,
                cited_clause=req.cited_clause,
                reason_code=req.reason_code.value if req.reason_code else None,
                impact_tier=assessment.tier.value,
                context_code=req.context_code.value if req.context_code else None,
                break_glass=req.break_glass,
            )
        except Exception as exc:
            for rid in override_record.assigned_resource_ids:
                if rid not in original.assigned_resource_ids:
                    self.simulation.pool.release(rid)
            raise AuditWriteError("override not applied: audit write failed") from exc
        self._index(override_record)
        if dismissing:
            # the audit entry above already records the resolution and the released units
            self._close_incident(incident, released)
        if override_record.assigned_resource_ids != original.assigned_resource_ids:
            incident.assigned_resource_ids = list(
                override_record.assigned_resource_ids
            )
            # Advance only after the operator action has been successfully audited.
            if (override_record.assigned_resource_ids
                    and incident.lifecycle != IncidentLifecycle.RESOLVED
                    and incident.validation_status != ValidationStatus.HARD_REJECTED):
                self._advance_lifecycle(incident, override_record)
        return override_record

    # --- incident resolution ---------------------------------------------

    def resolve_incident(self, incident_id: str, *, operator_id: str, reason: str) -> list[str]:
        """Close an incident and return its units to the pool. Returns the released unit ids.

        Audit first (Invariant 7): INCIDENT_RESOLVED is written before anything changes, so
        an audit failure raises AuditWriteError with the incident and every unit untouched.
        Raises KeyError for an unknown incident, IncidentResolvedError if already resolved."""
        incident = self.simulation.incidents.get(incident_id)
        if incident is None:
            raise KeyError(f"unknown incident {incident_id}")
        if incident.lifecycle == IncidentLifecycle.RESOLVED:
            raise IncidentResolvedError(f"incident {incident_id} is already resolved")
        released = self._held_units(incident_id)
        latest = self._latest_decision(incident_id)
        try:
            self.audit.append(
                actor=operator_id,
                action="INCIDENT_RESOLVED",
                reason=reason + self._resolution_note(released),
                before_state=incident.lifecycle.value,
                after_state=IncidentLifecycle.RESOLVED.value,
                decision_id=latest.decision_id if latest else None,
                incident_id=incident_id,
                policy_version=latest.policy_version if latest else None,
                timestamp=self.simulation.clock.now,
            )
        except Exception as exc:
            raise AuditWriteError("incident not resolved: audit write failed") from exc
        self._close_incident(incident, released)
        return released

    def _held_units(self, incident_id: str) -> list[str]:
        """Units the pool says this incident holds (not the incident's own list, which can
        name a unit that a re-optimisation has since given to another incident)."""
        return sorted(
            r.resource_id
            for r in self.simulation.pool.all()
            if r.assigned_incident_id == incident_id
            and r.status in (ResourceStatus.ASSIGNED, ResourceStatus.BUSY)
        )

    def _close_incident(self, incident: IncidentRecord, released: list[str]) -> None:
        for rid in released:
            self.simulation.pool.release(rid)
        incident.assigned_resource_ids = []
        incident.lifecycle = IncidentLifecycle.RESOLVED

    @staticmethod
    def _resolution_note(released: list[str]) -> str:
        return f" [incident resolved; units released: {', '.join(released) or 'none'}]"

    def _operator_review(self, original: DecisionRecord, assigned: list[str]) -> UnitReview:
        """A route-reviewed assignment follows its own selector, so it cannot reuse the
        allocator's reasons."""
        kept = [
            u for u in (original.unit_review.units if original.unit_review else [])
            if u.selected and u.resource_id in original.assigned_resource_ids
        ]
        added = []
        for rid in assigned:
            if rid in original.assigned_resource_ids:
                continue
            unit = self.simulation.pool.get(rid)
            added.append(UnitAssessment(
                resource_id=rid, type=unit.type, zone=unit.zone,
                status=ResourceStatus.AVAILABLE, selected=True,
                reason_code="route_review",
                reason="Assigned by operator override after route review.",
            ))
        return UnitReview(units=kept + added)

    @staticmethod
    def _operator_plan(
        original: DecisionRecord, incident: IncidentRecord
    ) -> tuple[list[ResourceType], str | None, bool]:
        """What an operator's ASSIGN_RESOURCES would dispatch: unit types, the note saying
        Laya's types were replaced (or None), and whether the input was rejected (then
        nothing is dispatched). The preview and the assignment both read this."""
        if (
            original.state == DecisionState.REJECTED_INPUT
            or incident.validation_status == ValidationStatus.HARD_REJECTED
        ):
            return [], None, True
        types, substitution = operator_types(
            incident.incident_type, list(original.recommended_resources)
        )
        return types, substitution, False

    def _assign_by_policy(self, original: DecisionRecord) -> _ManualAssignment:
        """An operator's ASSIGN_RESOURCES follows the automatic allocation: unit types come
        from Laya if they suit the incident type, else from the policy table; free units are
        ranked as the automatic path ranks them. Nothing free means nothing assigned."""
        incident = self.simulation.incidents[original.incident_id]
        pool = self.simulation.pool
        types, substitution, rejected = self._operator_plan(original, incident)
        if rejected:
            # a rejected input has no real type or zone (the record may be a placeholder
            # shell), so nothing is dispatched and nothing is substituted
            return _ManualAssignment(
                [], UnitReview(), ["The input was rejected, so no unit was assigned."]
            )
        result = allocate_for_incident(
            pool,
            incident_id=incident.incident_id,
            zone=incident.zone,
            incident_type=incident.incident_type,
            priority=original.priority,
            recommended=types,
            policy_position=original.policy_position,
            travel=self.travel_times(pool.available(), incident),
            operator_request=True,
        )
        notes = [substitution] if substitution else []
        if result.contention:
            # name the types actually tried: Laya's when they stood, else the table's
            tried = result.requested_types
            wanted = ", ".join(t.value for t in tried)
            kind = "recommended type" if substitution is None else "policy table type"
            notes.append(
                f"No free unit of the {kind}{'s' if len(tried) > 1 else ''} ({wanted}); "
                "nothing assigned."
            )
        assert result.review is not None
        review = result.review.model_copy(update={"type_substitution": substitution})
        return _ManualAssignment(list(result.assigned_ids), review, notes)

    @staticmethod
    def _merge_review(original: DecisionRecord, manual: _ManualAssignment) -> UnitReview:
        """The units the incident already held stay first and selected; the allocator's
        review of this assignment follows, without repeating them."""
        kept = [
            u for u in (original.unit_review.units if original.unit_review else [])
            if u.selected and u.resource_id in original.assigned_resource_ids
        ]
        kept_ids = {u.resource_id for u in kept}
        rest = [u for u in manual.review.units if u.resource_id not in kept_ids]
        return manual.review.model_copy(update={"units": kept + rest})

    def _assign_recommended(
        self, record: DecisionRecord, route_allocation=None, manual=None
    ) -> list[str]:
        if route_allocation is not None:
            rid = route_allocation["selected_resource_id"]
            if record.assigned_resource_ids or len(record.recommended_resources) != 1:
                raise ValueError("Route-aware assignment requires one unassigned primary type")
            candidates = self.simulation.pool.available(record.recommended_resources[0])
            if not any(r.resource_id == rid and r.assigned_incident_id is None for r in candidates):
                raise ValueError("Reviewed resource is no longer available")
            self.simulation.pool.assign(rid, record.incident_id)
            return [rid]
        return list(record.assigned_resource_ids) + manual.assigned_ids

    # --- policy sandbox (enhancement 2) --------------------------------

    def switch_policy(
        self,
        position: PolicyPosition,
        *,
        reoptimise_active: bool = False,
        actor: str = "operator",
    ) -> dict[str, object]:
        """Runtime three-position policy switch (enhancement 2).

        Returns a switch report: previous/new position, objective weights, the latest
        decision ids of open incidents whose (priority, assigned units) would differ
        under the new position, and how many open incidents were re-optimised.
        Mid-scenario switches apply to new decisions only unless the operator
        explicitly passes reoptimise_active=True.
        """
        previous = self.policy_position
        weights = weights_for(position)
        if position == previous:
            return {
                "previous_position": previous,
                "position": position,
                "objective_weights": weights,
                "affected_decisions": [],
                "reoptimised": 0,
            }

        open_incidents = [
            inc
            for inc in list(self.simulation.incidents.values())  # snapshot: feed thread may insert
            if inc.lifecycle != IncidentLifecycle.RESOLVED
            and inc.validation_status != ValidationStatus.HARD_REJECTED
            and self.simulation.reports_for(inc.incident_id)
        ]

        affected: list[str] = []
        saved_counter = self._counter
        for inc in open_incidents:
            latest = self._latest_decision(inc.incident_id)
            if latest is None:
                continue
            # equal-footing sandbox: start from a pool where this incident's own
            # units are free, so both positions pick from the full candidate set
            base = copy.deepcopy(self.simulation.pool)
            for rid in latest.assigned_resource_ids:
                res = base.get(rid)
                if res is not None and res.assigned_incident_id == inc.incident_id:
                    base.release(rid)
            prev_rec = self.decide_for(
                inc.incident_id,
                pool=copy.deepcopy(base),
                adapter=self.adapter,
                dry_run=True,
                policy_position=previous,
            )
            new_rec = self.decide_for(
                inc.incident_id,
                pool=copy.deepcopy(base),
                adapter=self.adapter,
                dry_run=True,
                policy_position=position,
            )
            differs = (
                prev_rec.priority != new_rec.priority
                or prev_rec.assigned_resource_ids != new_rec.assigned_resource_ids
            )
            if differs:
                affected.append(latest.decision_id)
        self._counter = saved_counter
        self.policy_position = position

        reoptimised = 0
        if reoptimise_active:
            for inc in open_incidents:
                latest = self._latest_decision(inc.incident_id)
                if latest is None:
                    continue
                for rid in latest.assigned_resource_ids:
                    res = self.simulation.pool.get(rid)
                    if res is not None and res.assigned_incident_id == inc.incident_id:
                        self.simulation.pool.release(rid)
                record = self.decide_for(
                    inc.incident_id,
                    pool=self.simulation.pool,
                    adapter=self.adapter,
                    dry_run=False,
                )
                self._persist(record, inc)
                reoptimised += 1

        # state is already switched and re-optimised decisions are audited one by one,
        # so a failure here is flagged for the banner (like DECISION_EMITTED), not a 500
        try:
            self.audit.append(
                actor=actor,
                action="POLICY_POSITION_SWITCHED",
                reason=(
                    f"{previous.value} -> {position.value}; "
                    f"affected_decisions={len(affected)}; reoptimised={reoptimised}"
                ),
                before_state=previous.value,
                after_state=position.value,
                timestamp=self.simulation.clock.now,
            )
        except Exception:
            self.audit_write_failed = True
        return {
            "previous_position": previous,
            "position": position,
            "objective_weights": weights,
            "affected_decisions": affected,
            "reoptimised": reoptimised,
        }

    def attach_image(
        self, incident_id: str, facts: VisionFacts, actor: str = "system"
    ) -> VisionAttachment:
        """Attach vision evidence to an incident. Evidence, not authority: records
        + soft flags + audit only — never writes severity (spec: vision-evidence).
        `actor` is the signed-in person when there is one; the audit reason holds the image hash,
        so the picture can be found again."""
        from jevcity.ingestion.vision_findings import vision_findings

        incident = self.simulation.incidents.get(incident_id)
        if incident is None:
            raise KeyError(incident_id)
        findings = vision_findings(facts, incident)
        latest = self._latest_decision(incident_id)
        attachment = VisionAttachment(
            image_id=facts.image_sha256, facts=facts, soft_findings=findings,
            latest_decision_id=latest.decision_id if latest else None,
        )
        try:
            self.audit.append(
                actor=actor,
                action="VISION_ATTACHED",
                reason=(f"scene={facts.scene.value}; damage={facts.damage_severity.value}; "
                        f"status={facts.status.value}; image={facts.image_sha256}; "
                        f"findings={[f.code for f in findings]}"),
                before_state="",
                after_state="vision_attached",
                incident_id=incident_id,
                decision_id=attachment.latest_decision_id,
                timestamp=self.simulation.clock.now,
            )
        except Exception as exc:
            raise AuditWriteError("evidence not attached: audit write failed") from exc
        incident.vision = attachment
        return attachment

    def _latest_decision(self, incident_id: str) -> DecisionRecord | None:
        if len(self.decision_history) != self._latest_cached_len:
            self._latest_by_incident.clear()
            for record in self.decision_history:
                self._latest_by_incident[record.incident_id] = record
            self._latest_cached_len = len(self.decision_history)
        return self._latest_by_incident.get(incident_id)

    # --- What-If (Invariants 6, 15) -------------------------------------

    def run_what_if(self, req: WhatIfRequest) -> WhatIfResult:
        sandbox_pool = copy.deepcopy(self.simulation.pool)
        incidents = list(self.simulation.incidents.values())
        decidable = [i for i in incidents if self.simulation.reports_for(i.incident_id)]
        if not decidable:
            raise RuntimeError("no decidable incidents to run What-If against")
        # A resolved incident is closed and its units are free: a dry run against it would
        # show a unit assigned to an incident that no longer exists.
        open_ = [i for i in decidable if i.lifecycle != IncidentLifecycle.RESOLVED]
        if not open_:
            raise RuntimeError("every incident is resolved; What-If needs an open incident")
        target = open_[-1]
        sandbox_adapter = LayaAdapter(mode=LayaMode.MOCK, cache={})
        with self.sandbox_scope():
            if req.scenario == WhatIfScenario.REMOVE_ONE_AMBULANCE:
                removable = [
                    r for r in sandbox_pool.all()
                    if r.type == ResourceType.AMBULANCE
                ]
                if removable:
                    sandbox_pool.remove(sorted(removable, key=lambda r: r.resource_id)[0].resource_id)
            elif req.scenario == WhatIfScenario.CLOSE_ROAD:
                pass  # reserved: accepted by the API but a deliberate no-op (the UI hides it)
            elif req.scenario == WhatIfScenario.SECOND_EMERGENCY:
                self.simulation.second_emergency()
                pending = self.simulation.raw_events[self._processed:]
                if pending:
                    shell_id = str(pending[-1].get("incident_id"))
                    shell = self.simulation.incidents.get(shell_id)
                    if shell is None:
                        shell = self._rejected_shell(shell_id)
                        self.simulation.incidents[shell_id] = shell
                    target = shell

            record = self.decide_for(
                target.incident_id,
                pool=sandbox_pool,
                adapter=sandbox_adapter,
                dry_run=True,
            )
            self._sandbox_counter += 1
            sandbox_id = f"sbx-{self._sandbox_counter:06d}"

        return WhatIfResult(
            sandbox_id=sandbox_id,
            scenario=req.scenario,
            dry_run=True,
            laya_mode=sandbox_adapter.mode.value,
            decision=record,
            audit_written=False,
            live_state_mutated=False,
        )

    # --- helpers ---------------------------------------------------------

    def reset_session(self) -> None:
        """Forget all per-session state after the simulation was started or reset.

        The audit log and the decision-id counter are deliberately kept: both are
        monotonic, so ids never repeat across sessions in the durable chain."""
        self.adapter = LayaAdapter(mode=self.adapter.mode)
        self.trust = TrustRegistry()
        self.decisions.clear()
        self.decision_history.clear()
        self._latest_by_incident.clear()
        self._latest_cached_len = 0
        # both validation views are cleared together so they can never drift apart
        self.validation_by_event.clear()
        self._validation_by_incident.clear()
        self.audit_write_failed = False
        self._processed = 0
        # A replay audits its recording's fixed ids (inc-00001..) without moving the
        # generator's counter, so the simulation's own floor can sit below the audit's.
        # Re-seed from the audit so a new report never reuses an id already in the chain.
        self.simulation.seed_incident_counter(self.audit.max_incident_seq())

    def validations_for(self, incident_id: str) -> list[ValidationResult]:
        """Every check result for the reports of this incident, in the order received."""
        return list(self._validation_by_incident.get(incident_id, []))

    def _validation_for(
        self, incident_id: str, reports: list[EventEnvelope]
    ) -> ValidationResult:
        found = self._validation_by_incident.get(incident_id)
        if found:
            for status in (
                ValidationStatus.HARD_REJECTED,
                ValidationStatus.SOFT_FLAGGED,
                ValidationStatus.VALID,
            ):
                for v in found:
                    if v.validation_status == status:
                        return v
        if not reports:
            raise ValueError("no reports")
        return validate_raw(reports[0].model_dump(mode="json"))

    @staticmethod
    def _rejected_shell(incident_id: str) -> IncidentRecord:
        from datetime import UTC, datetime

        return IncidentRecord(
            incident_id=incident_id,
            incident_type=IncidentType.ACCIDENT,
            zone=Zone.NORTH,
            lifecycle=IncidentLifecycle.DETECTED,
            validation_status=ValidationStatus.HARD_REJECTED,
            first_seen_simulated=datetime(2026, 9, 27, 10, 0, tzinfo=UTC),
            latest_simulated=datetime(2026, 9, 27, 10, 0, tzinfo=UTC),
            report_count=1,
        )
