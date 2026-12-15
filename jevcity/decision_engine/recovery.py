from __future__ import annotations

import sqlite3
from collections import defaultdict
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, JsonValue

from jevcity.audit.log import AuditCheckpointError
from jevcity.schemas import (
    DecisionRecord, EventEnvelope, FeedMode, IncidentRecord, PolicyPosition, Resource,
    ValidationResult,
)
from jevcity.simulation.resource_pool import ResourcePool
from jevcity.simulation.seeds import SeedConfig

from .engine import JevCityEngine

RandomState = tuple[int, tuple[int, ...], float | None]


class TrustCheckpoint(BaseModel):
    veracity: dict[str, float]
    availability: dict[str, float]
    sources: set[str]
    observed_events: set[str]
    recent_times: dict[str, list[datetime]]


class SessionCheckpoint(BaseModel):
    model_config = ConfigDict(extra="forbid")

    version: Literal[1] = 1
    feed_mode: FeedMode
    session_seed: int
    scenario_seed: int
    session_rng: RandomState
    scenario_rng: RandomState
    clock: datetime
    running: bool
    paused: bool
    second_emergency_fired: bool
    incident_counter: int
    event_counter: int
    raw_events: list[dict[str, JsonValue]]
    events: list[EventEnvelope]
    incidents: list[IncidentRecord]
    resources: list[Resource]
    decisions: list[DecisionRecord]
    validations: list[ValidationResult]
    trust: TrustCheckpoint
    processed: int
    decision_counter: int
    policy_position: PolicyPosition

    @classmethod
    def capture(cls, engine: JevCityEngine, feed_mode: FeedMode) -> SessionCheckpoint:
        sim = engine.simulation
        trust = engine.trust
        return cls(
            feed_mode=feed_mode,
            session_seed=sim.config.session_seed,
            scenario_seed=sim.config.scenario_seed,
            session_rng=sim.session_rng.getstate(),
            scenario_rng=sim.scenario_rng.getstate(),
            clock=sim.clock.now,
            running=sim.running,
            paused=sim.paused,
            second_emergency_fired=sim.second_emergency_fired,
            incident_counter=sim.generator._incident_counter,
            event_counter=sim.generator._event_counter,
            raw_events=sim.raw_events,
            events=sim.events,
            incidents=list(sim.incidents.values()),
            resources=sim.pool.all(),
            decisions=engine.decision_history,
            validations=list(engine.validation_by_event.values()),
            trust=TrustCheckpoint(
                veracity=trust.veracity, availability=trust.availability,
                sources=trust._ever_seen, observed_events=trust._observed_events,
                recent_times=dict(trust._recent_times),
            ),
            processed=engine._processed,
            decision_counter=engine._counter,
            policy_position=engine.policy_position,
        )

    def restore(self, engine: JevCityEngine) -> None:
        sim = engine.simulation
        sim.reset(SeedConfig(self.session_seed, self.scenario_seed))
        sim.session_rng.setstate(self.session_rng)
        sim.scenario_rng.setstate(self.scenario_rng)
        sim.clock.reset(self.clock)
        sim.running = self.running
        sim.paused = self.paused
        sim.second_emergency_fired = self.second_emergency_fired
        sim.generator._incident_counter = self.incident_counter
        sim.generator._event_counter = self.event_counter
        sim.raw_events = self.raw_events
        sim.events = self.events
        sim.incidents = {incident.incident_id: incident for incident in self.incidents}
        sim.pool = ResourcePool(self.resources)
        engine.reset_session()
        for decision in self.decisions:
            engine._index(decision)
        for validation in self.validations:
            engine.validation_by_event[validation.event_id] = validation
            engine._validation_by_incident.setdefault(validation.incident_id, []).append(validation)
        engine.trust.veracity = self.trust.veracity
        engine.trust.availability = self.trust.availability
        engine.trust._ever_seen = self.trust.sources
        engine.trust._observed_events = self.trust.observed_events
        engine.trust._recent_times = defaultdict(list, self.trust.recent_times)
        engine._processed = self.processed
        engine._counter = max(self.decision_counter, engine.audit.max_decision_seq())
        engine.policy_position = self.policy_position


class SessionRecovery:
    def __init__(self, engine: JevCityEngine, feed_mode: FeedMode) -> None:
        self.engine = engine
        self.feed_mode = feed_mode
        self.revision, payload = engine.audit.open_checkpoint()
        if payload is not None:
            snapshot = SessionCheckpoint.model_validate_json(payload)
            if snapshot.feed_mode != feed_mode:
                raise AuditCheckpointError("Session recovery requires the original feed mode")
            snapshot.restore(engine)

    @contextmanager
    def transaction(self) -> Iterator[None]:
        engine = self.engine
        before = SessionCheckpoint.capture(engine, self.feed_mode).model_dump_json()
        adapter = engine.adapter
        audit_failed = engine.audit_write_failed
        try:
            with engine.audit.checkpoint_transaction(self.revision):
                yield
                if engine.audit_write_failed and not audit_failed:
                    raise AuditCheckpointError("Audit write failed during session operation")
                updated = SessionCheckpoint.capture(engine, self.feed_mode).model_dump_json()
                engine.audit.save_checkpoint(self.revision + 1, updated)
        except BaseException as exc:
            SessionCheckpoint.model_validate_json(before).restore(engine)
            engine.adapter = adapter
            engine.audit_write_failed = audit_failed or isinstance(exc, (AuditCheckpointError, sqlite3.Error))
            raise
        self.revision += 1
