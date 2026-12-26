"""Simulation aggregate: clock, seeded RNGs, raw event feed, incident/resource registries.
Owns the session seed story (plan Phase 1) and powers every simulation control endpoint."""
from __future__ import annotations

from datetime import UTC, datetime

from jevcity.schemas import (
    EventEnvelope,
    IncidentRecord,
    IncidentType,
    InjectionMode,
    ResourceType,
    SeverityHint,
    ValidationStatus,
    Zone,
)
from jevcity.schemas.resources import IncidentLifecycle

from .bad_data import apply_bad_data
from .clock import SimClock
from .event_gen import EventGenerator
from .resource_pool import ResourcePool
from .seeds import SeedConfig, build_rngs


class SimulationState:
    def __init__(
        self,
        config: SeedConfig | None = None,
        *,
        fleet: list[tuple[str, ResourceType, Zone, float]] | None = None,
        peshawar: bool = False,
    ) -> None:
        self._fleet_spec = fleet
        self._peshawar = peshawar
        self._incident_floor = 0
        self.reset(config or SeedConfig())

    @property
    def uses_station_fleet(self) -> bool:
        """True for the live-mode fleet, whose units carry station coordinates."""
        return self._peshawar

    def seed_incident_counter(self, floor: int) -> None:
        """Continue incident numbering after `floor` (the highest id already in the durable
        audit), so a restart never reissues an id that names another incident."""
        self._incident_floor = max(self._incident_floor, floor)
        self.generator._incident_counter = max(self.generator._incident_counter, floor)

    def reset(self, config: SeedConfig | None = None) -> None:
        self.config = config or self.config
        self.session_rng, self.scenario_rng = build_rngs(self.config)
        # The live fleet runs on real time, also after Start or Reset.
        self.clock = SimClock(datetime.now(UTC)) if self._peshawar else SimClock()
        # Incident ids, like decision ids, stay monotonic across start/reset: the audit
        # chain is kept, so a new session must not reissue ids it already holds.
        previous = getattr(self, "generator", None)
        if previous is not None:
            self._incident_floor = max(self._incident_floor, previous._incident_counter)
        self.generator = EventGenerator(self.session_rng, self.scenario_rng)
        self.generator._incident_counter = self._incident_floor
        if self._peshawar:
            self.pool = ResourcePool.peshawar()
        elif self._fleet_spec:
            self.pool = ResourcePool(self._fleet_spec)
        else:
            self.pool = ResourcePool.default()
        self.running = False
        self.paused = False
        self.raw_events: list[dict] = []
        self.events: list[EventEnvelope] = []
        self.incidents: dict[str, IncidentRecord] = {}
        self.second_emergency_fired = False

    # --- controls -----------------------------------------------------

    def start(self, session_seed: int, scenario_seed: int) -> None:
        self.reset(SeedConfig(session_seed=session_seed, scenario_seed=scenario_seed))
        self.running = True
        self.paused = False

    def pause(self) -> None:
        self.running = False
        self.paused = True

    def resume(self) -> None:
        self.running = True
        self.paused = False

    # --- event injection ----------------------------------------------

    def inject_incident(
        self,
        incident_type: IncidentType,
        zone: Zone,
        severity: SeverityHint | None = None,
        *,
        source_id: str = "sensor-auto-01",
        notes: str | None = None,
        multi_report: bool = False,
        bad_data_mode: InjectionMode | None = None,
        lat: float | None = None,
        lon: float | None = None,
    ) -> str:
        self.clock.tick()
        event = self.generator.make_incident(
            incident_type,
            zone,
            severity,
            source_id=source_id,
            when=self.clock.now,
            notes=notes,
            incident_id=self._next_unique_incident_id(),
            lat=lat,
            lon=lon,
        )
        raw = event.model_dump(mode="json")
        if bad_data_mode is not None:
            raw = apply_bad_data(raw, bad_data_mode)
        self.raw_events.append(raw)
        try:
            parsed = EventEnvelope.model_validate(raw)
        except ValueError:
            return event.incident_id  # hard-rejected at ingestion; id reserved
        self.events.append(parsed)
        self._register_incident(parsed)
        if multi_report:
            self._add_second_report(parsed, contradict=True)
        return event.incident_id

    def inject_bad_data(self, mode: InjectionMode, target_incident_id: str | None = None) -> str:
        if target_incident_id is None:
            incident_type = self.scenario_rng.choice(list(IncidentType))
            zone = self.scenario_rng.choice(list(Zone))
            return self.inject_incident(
                incident_type, zone, bad_data_mode=mode
            )
        match = [e for e in self.events if e.incident_id == target_incident_id]
        if not match:
            raise KeyError(f"unknown incident {target_incident_id}")
        base = match[0]
        self.clock.tick()
        second = self.generator.second_report(
            base, when=self.clock.now, source_id="sensor-inject-01", contradict=True
        )
        raw = apply_bad_data(second.model_dump(mode="json"), mode)
        self.raw_events.append(raw)
        try:
            parsed = EventEnvelope.model_validate(raw)
        except ValueError:
            return target_incident_id
        self.events.append(parsed)
        self._register_incident(parsed)
        return target_incident_id

    def second_emergency(
        self,
        incident_type: IncidentType = IncidentType.FIRE,
        zone: Zone = Zone.NORTH,
    ) -> str:
        """Second emergency while resources may be limited (plan Phase 1 scenario)."""
        self.second_emergency_fired = True
        return self.inject_incident(incident_type, zone, SeverityHint.SEVERE)

    def inject_sybil(
        self,
        incident_type: IncidentType = IncidentType.ACCIDENT,
        zone: Zone = Zone.EAST,
        severity: SeverityHint = SeverityHint.SEVERE,
        *,
        reports: int = 5,
    ) -> tuple[str, list[str]]:
        """Sybil-style flood (enhancement 1): one honest seed report plus N fabricated
        reports from fake identities that contradict the primary observation in a single
        burst. Returns (incident_id, fake_source_ids)."""
        self.clock.tick()
        seed = self.generator.make_incident(
            incident_type,
            zone,
            severity,
            source_id="sensor-auto-01",
            when=self.clock.now,
            incident_id=self._next_unique_incident_id(),
        )
        seed_raw = seed.model_dump(mode="json")
        self.raw_events.append(seed_raw)
        parsed = EventEnvelope.model_validate(seed_raw)
        self.events.append(parsed)
        self._register_incident(parsed)

        fake_sources: list[str] = []
        fake_severity = (
            SeverityHint.MINOR if severity != SeverityHint.MINOR else SeverityHint.SEVERE
        )
        for i in range(reports):
            source_id = f"sybil-walker-{i:03d}"
            fake_sources.append(source_id)
            self.clock.tick()
            fake = self.generator.second_report(
                parsed, when=self.clock.now, source_id=source_id, contradict=False
            )
            attrs = fake.reported_attributes.model_copy(deep=True)
            attrs.severity = fake_severity
            fake = fake.model_copy(update={"reported_attributes": attrs})
            fake_raw = fake.model_dump(mode="json")
            self.raw_events.append(fake_raw)
            self.events.append(fake)
            self._register_incident(fake)
        return seed.incident_id, fake_sources

    def append_replay(self, event: EventEnvelope) -> None:
        """Register one pre-recorded or feed event (plan Phase 1 replay path). The same event
        delivered again is dropped: it is not a second report."""
        if any(e.event_id == event.event_id for e in self.reports_for(event.incident_id)):
            return
        self.generator.taken_event_ids.add(event.event_id)
        self.raw_events.append(event.model_dump(mode="json"))
        self.events.append(event)
        self._register_incident(event)

    # --- internals ----------------------------------------------------

    def _next_unique_incident_id(self) -> str:
        """Generator ids restart at inc-00001 on a fresh engine while replayed recordings
        carry fixed ids — keep injected ids clear of everything already registered,
        otherwise a live event silently merges into an unrelated recorded incident."""
        while True:
            candidate = self.generator.next_incident_id()
            if candidate not in self.incidents:
                return candidate

    def _register_incident(self, event: EventEnvelope) -> None:
        existing = self.incidents.get(event.incident_id)
        # The placeholder of an unreadable report gives way to the first readable one.
        if existing is None or existing.validation_status == ValidationStatus.HARD_REJECTED:
            self.incidents[event.incident_id] = IncidentRecord(
                incident_id=event.incident_id,
                incident_type=event.incident_type,
                zone=event.location.zone,
                lifecycle=IncidentLifecycle.DETECTED,
                validation_status=ValidationStatus.VALID,
                first_seen_simulated=event.simulated_time,
                latest_simulated=event.simulated_time,
                source_ids=[event.source_id],
                report_count=1,
                notes=event.reported_attributes.notes,
                severity_hint=event.reported_attributes.severity,
                lat=event.location.lat,
                lon=event.location.lon,
            )
        else:
            existing.latest_simulated = event.simulated_time
            existing.report_count += 1
            if event.source_id not in existing.source_ids:
                existing.source_ids.append(event.source_id)
            if existing.notes is None and event.reported_attributes.notes is not None:
                existing.notes = event.reported_attributes.notes

    def _add_second_report(self, first: EventEnvelope, *, contradict: bool) -> None:
        self.clock.tick()
        second = self.generator.second_report(
            first, when=self.clock.now, source_id="sensor-alt-02", contradict=contradict
        )
        self.raw_events.append(second.model_dump(mode="json"))
        self.events.append(second)
        self._register_incident(second)

    def reports_for(self, incident_id: str) -> list[EventEnvelope]:
        return [e for e in self.events if e.incident_id == incident_id]

    @property
    def simulated_time(self) -> datetime:
        return self.clock.now
