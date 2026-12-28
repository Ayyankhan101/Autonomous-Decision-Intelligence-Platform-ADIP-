"""JevCity Command Center API (plan §5 endpoint list). Port 8200 — triage app owns 8100.

Run: uvicorn jevcity.api.app:app --no-proxy-headers --port 8200
"""
from __future__ import annotations

import functools
import logging
import math
import os
import sqlite3
import threading
import time
from collections import OrderedDict
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Annotated

from fastapi import Depends, FastAPI, HTTPException, Query, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from pydantic import BaseModel, ConfigDict, Field

from adip.auth import check_token_env, route_path
from adip.validation import install_json_safe_validation_handler
from jevcity.simulation.execution import Execution
from jevcity.api.access import DEV_ORIGINS, Access, _client_key
from jevcity.api.body_limit import BodyLimit
from jevcity.api.history_routes import history_router
from jevcity.api.unit_routes import RoutePreview, preview_route
from jevcity.audit.log import AuditLog
from jevcity.decision_engine.engine import (
    AuditWriteError,
    IncidentResolvedError,
    JevCityEngine,
    SupersededDecisionError,
)
from jevcity.decision_engine.laya_adapter.adapter import LayaAdapter
from jevcity.decision_engine.laya_adapter.remote import remote_laya
from jevcity.decision_engine.policy_position import weights_for
from jevcity.feeds import FeedManager, GdacsFeed, ReliefWebFeed, SeismicFeed, WeatherFeed
from jevcity.feeds.public_context import AirQualityFeed, EonetFeed, FloodForecastFeed, GdeltNewsFeed
from jevcity.geo import DEFAULT_SERVICE_RADIUS_KM
from jevcity.history.recorder import HistoryRecorder
from jevcity.schemas.access import Permission
from jevcity.schemas import (
    AuditListResponse,
    AuditVerifyResponse,
    DashboardPayload,
    DecisionListResponse,
    DecisionRecord,
    FeedMode,
    FeedRefreshResponse,
    FeedsResponse,
    FeedStatus,
    IncidentListResponse,
    IncidentResponse,
    ImpactPreviewRequest,
    ImpactPreviewResponse,
    LayaMode,
    LayaModeRequest,
    LayaModeResponse,
    OverrideApplyResponse,
    OverrideRequest,
    PolicyPositionRequest,
    PolicyPositionResponse,
    ResolveIncidentRequest,
    ResolveIncidentResponse,
    ResourceListResponse,
    SecondEmergencyRequest,
    SimulationActionResponse,
    SimulationBadDataRequest,
    SimulationIncidentRequest,
    SimulationResetRequest,
    SimulationStartRequest,
    StatePayload,
    SybilFloodRequest,
    SybilFloodResponse,
    UploadRequest,
    UploadResponse,
    FactsResponse,
    VisionAttachRequest,
    VisionAttachResponse,
    VisionMode,
    VisionModeRequest,
    VisionModeResponse,
    WhatIfRequest,
    WhatIfResult,
)
from jevcity.paths import AUDIT_DB, VISION_IMAGES
from jevcity.simulation.replay import load_recording, stream
from jevcity.simulation.seeds import SeedConfig
from jevcity.simulation.state import SimulationState
from vision.analyzer import VisionAnalyzer
from vision.store import ImageStore, ImageStoreFull, decode_b64, sniff_mime

_log = logging.getLogger(__name__)


def _laya_mode_from_env() -> LayaMode:
    """JEVCITY_LAYA_MODE: mock (default when unset) | cache | live. Any other value,
    including an empty one, fails at startup instead of silently falling back to mock."""
    raw = os.environ.get("JEVCITY_LAYA_MODE")
    if raw is None:
        return LayaMode.MOCK
    try:
        return LayaMode(raw.strip().lower())
    except ValueError:
        allowed = ", ".join(m.value for m in LayaMode)
        raise ValueError(
            f"invalid JEVCITY_LAYA_MODE={raw!r}: expected one of {allowed}"
        ) from None


def _service_radius_km_from_env() -> float:
    """JEVCITY_SERVICE_RADIUS_KM: positive kilometres, default 50. A value that is not a
    finite positive number fails at startup instead of silently using the default."""
    raw = os.environ.get("JEVCITY_SERVICE_RADIUS_KM")
    if raw is None:
        return DEFAULT_SERVICE_RADIUS_KM
    try:
        value = float(raw)
    except ValueError:
        value = math.nan
    if not math.isfinite(value) or value <= 0:
        raise ValueError(
            f"invalid JEVCITY_SERVICE_RADIUS_KM={raw!r}: expected a positive number of km"
        )
    return value


def build_engine(
    *,
    mode: LayaMode | None = None,
    audit_path: str | Path | None = None,
    session_seed: int = 42,
    scenario_seed: int = 7,
    feed_mode: FeedMode | None = None,
) -> JevCityEngine:
    if mode is None:
        mode = _laya_mode_from_env()
    service_radius_km = _service_radius_km_from_env()
    if feed_mode is None:
        feed_mode = FeedMode(os.environ.get("JEVCITY_FEED_MODE", "mock"))
    if audit_path is None:
        # Durable by default: the SHA-256 hash chain survives restarts, matching
        # JevCityEngine's own default (engine.py: audit or AuditLog()). Env opt-in
        # for a custom location; tests pin ":memory:" via the conftest autouse
        # fixture so runs stay isolated and repo-clean.
        audit_path = os.environ.get("JEVCITY_AUDIT_PATH", str(AUDIT_DB))
    if feed_mode is FeedMode.LIVE:
        simulation = SimulationState(
            SeedConfig(session_seed, scenario_seed),
            peshawar=True,
        )
        simulation.clock.reset(start=datetime.now(UTC))
    else:
        simulation = SimulationState(SeedConfig(session_seed, scenario_seed))
    return JevCityEngine(
        simulation,
        adapter=LayaAdapter(mode=mode),
        audit=AuditLog(audit_path),
        service_radius_km=service_radius_km,
    )


# Least time between two runs of POST /api/feeds/refresh.
FEED_REFRESH_MIN_SECONDS = 30.0


class _RateLimiter:
    """In-process token bucket keyed by client key (`_client_key`: 'anonymous' when the
    ASGI scope has no client). Runtime control state only: time.monotonic()
    never touches stored metadata, so the image-metadata no-wall-clock rule
    (vision/store.py) stays intact. Single-process — no shared state between
    apps or workers. At most `max_keys` buckets: those that have refilled go first
    (a full bucket is the same as none), then the ones used longest ago."""

    def __init__(self, per_minute: int, max_keys: int = 4096) -> None:
        self.rate = per_minute / 60.0
        self.capacity = float(per_minute)
        self.max_keys = max_keys
        self._buckets: OrderedDict[str, tuple[float, float]] = OrderedDict()
        self._lock = threading.Lock()

    def take(self, host: str) -> float:
        """Consume one token for host. Returns 0.0 when allowed, else the
        seconds until a token is available (for Retry-After)."""
        with self._lock:
            now = time.monotonic()
            tokens, last = self._buckets.get(host, (self.capacity, now))
            tokens = min(self.capacity, tokens + (now - last) * self.rate)
            allowed = tokens >= 1.0
            self._buckets[host] = (tokens - 1.0 if allowed else tokens, now)
            self._buckets.move_to_end(host)
            self._trim(now)
            if allowed:
                return 0.0
            return (1.0 - tokens) / self.rate if self.rate else 1.0

    def _trim(self, now: float) -> None:
        if len(self._buckets) <= self.max_keys:
            return
        for key, (tokens, last) in list(self._buckets.items()):
            if tokens + (now - last) * self.rate >= self.capacity:
                del self._buckets[key]
        while len(self._buckets) > self.max_keys:
            self._buckets.popitem(last=False)


class PlaybackRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    speed: int = Field(default=4, strict=True)


class ExecutionDashboard(DashboardPayload):
    execution: dict


def create_app(
    engine: JevCityEngine | None = None,
    *,
    response_seconds: dict[str, int] | None = None,
    travel_speed_mps: float = 12,
    clear_stray_images: bool = False,
) -> FastAPI:
    """`clear_stray_images` removes picture files that no entry refers to when the app starts.
    Only the server turns it on (the module-level `app` below): a test or a demo script that
    builds an app must not clear the folder that a running server uses."""
    engine = engine or build_engine()
    execution = Execution(
        engine, durations=response_seconds, speed_mps=travel_speed_mps, traffic=True
    )
    feed_mode = FeedMode(os.environ.get("JEVCITY_FEED_MODE", "mock"))
    recorder = HistoryRecorder(engine, execution, feed_mode)
    check_token_env()
    access = Access.from_env()

    def drive(stop):
        while not stop.wait(0.25):
            with engine.lock:
                execution.pulse()
                recorder.capture()
            recorder.flush()

    def serialized(fn):
        """One state-changing operator action at a time. The engine, resource pool and id
        counters are shared mutable state; FastAPI runs sync handlers on a thread pool, so
        without this two requests (or a request and the feed daemon) can interleave and
        issue duplicate decision ids or double-allocate a unit."""

        @functools.wraps(fn)
        def wrapper(*args, **kwargs):
            try:
                with engine.lock:
                    # A reset clears the engine, so what happened before it is copied first.
                    recorder.capture()
                    try:
                        previous = (engine.simulation.clock.now, len(engine.decision_history))
                        result = fn(*args, **kwargs)
                        # A sandbox restores both values before releasing this lock.
                        if previous != (engine.simulation.clock.now, len(engine.decision_history)):
                            execution.sync()
                        return result
                    finally:
                        recorder.capture()
            finally:
                recorder.flush()

        return wrapper

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        # The picture registry is in memory: files that an earlier run left have no entry and
        # no way to be reached again.
        if clear_stray_images:
            image_store.clear_orphans()
        stop = threading.Event()
        driver = threading.Thread(target=drive, args=(stop,), daemon=True, name="jevcity-ticks")
        driver.start()
        # Live feeds run on a daemon thread tied to the app lifecycle: started on
        # startup, joined and its httpx client closed on shutdown. Mock mode: no-op.
        if feed_manager is not None:
            feed_manager.start()
        try:
            yield
        finally:
            stop.set()
            driver.join()
            if feed_manager is not None:
                feed_manager.close()
            with engine.lock:
                recorder.capture()
            recorder.close()
            access.close()

    app = FastAPI(
        title="JevCity Command Center API",
        version="0.1.0",
        lifespan=lifespan,
        dependencies=[Depends(access.authorize)],
        # The list of routes is for signed-in people only, and a browser cannot sign in to it.
        **({"docs_url": None, "redoc_url": None, "openapi_url": None} if access.required else {}),
    )
    install_json_safe_validation_handler(app)

    @app.exception_handler(sqlite3.Error)
    def storage_unavailable(_request: Request, exc: sqlite3.Error) -> JSONResponse:
        # A locked or damaged file: say that it is the storage, and let the page ask again.
        _log.error("a stored file cannot be read or written: %s", exc)
        return JSONResponse(
            {"detail": "a stored file cannot be read or written now; try again"}, status_code=503
        )

    app.add_middleware(
        CORSMiddleware,
        # allow_credentials=False: other origins may only use the service token (a bearer header).
        # The session cookie is SameSite=Strict and Access.refuse also requires same-origin
        # writes. Only the Vite dev server may call from a browser: with sign-in off, any other
        # page could otherwise read and change the API through the browser of the user.
        allow_origins=list(DEV_ORIGINS),
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    rate_per_min = int(os.environ.get("JEVCITY_RATE_LIMIT", "180"))
    limiter = _RateLimiter(rate_per_min) if rate_per_min > 0 else None
    # Body cap, counted on the bytes that arrive (BodyLimit, added below): JSON routes take
    # 64 KiB; JEVCITY_MAX_BODY_BYTES (default 10 MiB) is the limit of POST /api/images, whose
    # payload is also capped inside decode_b64 (vision/store.py).
    body_cap = int(os.environ.get("JEVCITY_MAX_BODY_BYTES", str(10 * 1024 * 1024)))

    @app.middleware("http")
    async def api_guard_middleware(request: Request, call_next):
        # only /api/* is guarded; the static dashboard mount at "/" and /docs
        # stay loadable because a browser navigation cannot send a bearer header
        # route_path: without the server's root path, as the router sees it (uvicorn --root-path)
        if not route_path(request.scope).startswith("/api"):
            return await call_next(request)
        if limiter is not None:
            wait = limiter.take(_client_key(request.client.host if request.client else None))
            if wait > 0:
                return JSONResponse(
                    {"detail": "rate limit exceeded"},
                    status_code=429,
                    headers={"Retry-After": str(max(1, math.ceil(wait)))},
                )
        refusal = access.refuse(request)
        return refusal if refusal is not None else await call_next(request)

    # Added after the guard, so it runs first: an oversized body is refused before anything else.
    app.add_middleware(BodyLimit, image_limit=body_cap)

    SANDBOX_STORE_MAX = 50
    sandbox_store: dict[str, WhatIfResult] = {}
    vision_analyzer = VisionAnalyzer(mode=VisionMode.MOCK)

    def cited_images() -> set[str]:
        """The pictures that incidents cite now; the store never removes these."""
        return {i.vision.image_id for i in engine.simulation.incidents.values()
                if i.vision is not None}

    image_store = ImageStore(VISION_IMAGES, cited=cited_images, guard=engine.lock)

    feed_manager: FeedManager | None = None
    reliefweb_configured = bool(os.environ.get("RELIEFWEB_APPNAME", "").strip())
    live_feeds = feed_mode is FeedMode.LIVE
    # The simulation can show the public sources for information only. None of these pollers returns an
    # event, so nothing enters the simulated city.
    if live_feeds or os.environ.get("JEVCITY_CONTEXT_FEEDS", "").strip() == "1":
        import httpx as _httpx

        _client = _httpx.Client(timeout=10.0)
        feed_manager = FeedManager(
            pollers=[
                WeatherFeed(_client),
                AirQualityFeed(_client),
                FloodForecastFeed(_client),
                SeismicFeed(_client),
                GdacsFeed(_client),
                EonetFeed(_client),
                *([GdeltNewsFeed(_client)] if live_feeds else []),
                *([ReliefWebFeed(_client)] if live_feeds and reliefweb_configured else []),
            ],
            target=engine.simulation,
            cycle_seconds=300.0,
            client=_client,
            lock=engine.lock,
            process_pending=engine.process_pending,
        )

    def _decisions_for(incident_id: str) -> list[DecisionRecord]:
        return [d for d in engine.decision_history if d.incident_id == incident_id]

    # The last decision that was made before the Laya mode was switched (None: none yet).
    # `last_laya_status` looks only at decisions after it, so it never says that the model of the
    # new mode answered when only the old one did. A reset empties the history: the mark is then
    # not in it any more, and every decision counts, which is right, as they all came later.
    laya_switched_after: dict[str, DecisionRecord | None] = {"decision": None}

    def _last_laya_status() -> str | None:
        # Not every decision asks Laya: a report that failed the input checks does not.
        for decision in reversed(engine.decision_history):
            if decision is laya_switched_after["decision"]:
                return None
            # An override is a copy of the decision that it overrides, `laya` block included: it
            # did not ask Laya, so it does not count.
            if decision.laya and decision.override is None:
                return decision.laya.status.value
        return None

    # --- read endpoints -------------------------------------------------

    @app.get("/api/state", response_model=StatePayload)
    def get_state() -> StatePayload:
        sim = engine.simulation
        return StatePayload(
            simulated_time=sim.simulated_time,
            running=sim.running,
            session_seed=sim.config.session_seed,
            scenario_seed=sim.config.scenario_seed,
            incident_count=len(sim.incidents),
            decision_count=len(engine.decisions),
            open_incident_count=sum(
                1
                for i in list(sim.incidents.values())  # snapshot: feed thread may insert
                if i.lifecycle.value not in ("resolved",)
            ),
            available_resources=sim.pool.counts_available_by_type(),
            laya_mode=engine.adapter.mode.value,
            last_laya_status=_last_laya_status(),
            laya_live_on="aws" if remote_laya() else "this computer",
            vision_mode=vision_analyzer.mode.value,
            feed_mode=feed_mode,
            policy_position=engine.policy_position,
            objective_weights=weights_for(engine.policy_position),
            audit_write_failed=engine.audit_write_failed,
        )

    @app.get("/api/incidents", response_model=IncidentListResponse)
    def list_incidents() -> IncidentListResponse:
        return IncidentListResponse(incidents=list(engine.simulation.incidents.values()))

    @app.get("/api/incidents/{incident_id}", response_model=IncidentResponse)
    def get_incident(incident_id: str) -> IncidentResponse:
        # The feed thread and the tick driver write to these collections, so read and copy
        # them under the lock, as get_dashboard does.
        with engine.lock:
            incident = engine.simulation.incidents.get(incident_id)
            if incident is None:
                raise HTTPException(404, f"unknown incident {incident_id}")
            history = _decisions_for(incident_id)
            validations = engine.validations_for(incident_id)
            return IncidentResponse(
                incident=incident,
                validation=validations[0] if validations else None,
                latest_decision=history[-1] if history else None,
                # the order the engine uses to pick the report that the models read
                reports=sorted(
                    engine.simulation.reports_for(incident_id), key=lambda e: e.simulated_time
                ),
                validations=validations,
            ).model_copy(deep=True)

    @app.get("/api/incidents/{incident_id}/routes/{resource_id}", response_model=RoutePreview)
    def get_incident_route(incident_id: str, resource_id: str) -> RoutePreview:
        return preview_route(engine, incident_id, resource_id, mock=feed_mode is FeedMode.MOCK)

    @app.get("/api/decisions", response_model=DecisionListResponse)
    def list_decisions() -> DecisionListResponse:
        return DecisionListResponse(decisions=list(engine.decision_history))

    @app.get("/api/decisions/{decision_id}", response_model=DecisionRecord)
    def get_decision(decision_id: str) -> DecisionRecord:
        record = engine.decisions.get(decision_id)
        if record is None:
            raise HTTPException(404, f"unknown decision {decision_id}")
        return record

    @app.get("/api/resources", response_model=ResourceListResponse)
    def list_resources() -> ResourceListResponse:
        return ResourceListResponse(resources=engine.simulation.pool.all())

    @app.get("/api/audit", response_model=AuditListResponse)
    def list_audit(
        limit: Annotated[int, Query(ge=1, le=1000)] = 100,
    ) -> AuditListResponse:
        return AuditListResponse(entries=engine.audit.entries(limit=limit))

    @app.post("/api/simulation/execution")
    @serialized
    def configure_execution(req: PlaybackRequest) -> dict:
        if feed_mode != FeedMode.MOCK or engine.simulation.uses_station_fleet:
            raise HTTPException(409, "Execution requires the educational mock fleet")
        try:
            execution.enable(req.speed)
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc
        return execution.snapshot()

    @app.get("/api/dashboard", response_model=ExecutionDashboard | DashboardPayload)
    def get_dashboard(
        audit_limit: Annotated[int, Query(ge=1, le=1000)] = 100,
        include_execution: bool = False,
    ) -> DashboardPayload:
        with engine.lock:
            fields = dict(
                state=get_state(),
                incidents=list_incidents(),
                decisions=list_decisions(),
                resources=list_resources(),
                audit=list_audit(limit=audit_limit),
            )
            if include_execution:
                snapshot = ExecutionDashboard(**fields, execution=execution.snapshot())
                return snapshot.model_copy(deep=True)
            return DashboardPayload(**fields).model_copy(deep=True)

    # --- simulation controls -------------------------------------------

    @app.post("/api/simulation/start", response_model=SimulationActionResponse)
    @serialized
    def sim_start(req: SimulationStartRequest, request: Request) -> SimulationActionResponse:
        records = None
        if req.recording is not None:
            try:
                records = load_recording(req.recording)
            except ValueError as exc:
                raise HTTPException(status_code=422, detail=str(exc)) from exc
        engine.audit_session_end(actor=access.signer(request, "operator"), what="Start")
        engine.simulation.start(req.session_seed, req.scenario_seed)
        engine.reset_session()
        execution.reset()
        if records is None:
            return SimulationActionResponse()
        if records and engine.simulation.uses_station_fleet:
            # the live fleet's clock shows today; a recording runs at its own time
            engine.simulation.clock.reset(records[0].simulated_time)
        stream(engine.simulation, records, speed=req.speed, sleeper=lambda _s: None)
        out = engine.process_pending()
        return SimulationActionResponse(
            incident_id=records[0].incident_id if records else None,
            decision_ids=[r.decision_id for r in out],
        )

    @app.post("/api/simulation/pause", response_model=SimulationActionResponse)
    @serialized
    def sim_pause() -> SimulationActionResponse:
        engine.simulation.pause()
        return SimulationActionResponse()

    @app.post("/api/simulation/resume", response_model=SimulationActionResponse)
    @serialized
    def sim_resume() -> SimulationActionResponse:
        """Continue the current session without reseeding or clearing state
        (start() resets; this does not — fixes pause/resume data loss)."""
        engine.simulation.resume()
        return SimulationActionResponse()

    @app.post("/api/simulation/reset", response_model=SimulationActionResponse)
    @serialized
    def sim_reset(req: SimulationResetRequest, request: Request) -> SimulationActionResponse:
        engine.audit_session_end(actor=access.signer(request, "operator"), what="Reset")
        engine.simulation.reset(SeedConfig(req.session_seed, req.scenario_seed))
        engine.reset_session()
        execution.reset()
        return SimulationActionResponse()

    def _require_running() -> None:
        """Inject endpoints are gated on an explicit pause; reads and
        never-started dev/test sessions are not."""
        if engine.simulation.paused:
            raise HTTPException(status_code=409, detail="simulation paused; resume to inject")

    @app.post("/api/simulation/incident", response_model=SimulationActionResponse)
    @serialized
    def sim_incident(req: SimulationIncidentRequest) -> SimulationActionResponse:
        _require_running()
        incident_id = engine.simulation.inject_incident(
            req.incident_type,
            req.zone,
            req.severity,
            source_id=req.source_id,
            notes=req.notes,
            multi_report=req.multi_report,
            lat=req.lat,
            lon=req.lon,
        )
        records = engine.process_pending()
        return SimulationActionResponse(
            incident_id=incident_id, decision_ids=[r.decision_id for r in records]
        )

    @app.post("/api/simulation/bad-data", response_model=SimulationActionResponse)
    @serialized
    def sim_bad_data(req: SimulationBadDataRequest) -> SimulationActionResponse:
        _require_running()
        try:
            if req.target_incident_id is not None:
                engine.refuse_if_resolved(req.target_incident_id)  # unknown ids fall to 404
            incident_id = engine.simulation.inject_bad_data(req.mode, req.target_incident_id)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc).strip("'\"")) from exc
        except IncidentResolvedError as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc
        records = engine.process_pending()
        return SimulationActionResponse(
            incident_id=incident_id, decision_ids=[r.decision_id for r in records]
        )

    @app.post("/api/simulation/sybil", response_model=SybilFloodResponse)
    @serialized
    def sim_sybil(req: SybilFloodRequest) -> SybilFloodResponse:
        _require_running()
        incident_id, fake_sources = engine.simulation.inject_sybil(
            req.incident_type,
            req.zone,
            req.severity,
            reports=req.reports,
        )
        records = engine.process_pending()
        return SybilFloodResponse(
            incident_id=incident_id,
            fake_sources=fake_sources,
            decision_ids=[r.decision_id for r in records],
        )

    @app.post("/api/simulation/second-emergency", response_model=SimulationActionResponse)
    @serialized
    def sim_second_emergency(req: SecondEmergencyRequest) -> SimulationActionResponse:
        _require_running()
        incident_id = engine.simulation.second_emergency(req.incident_type, req.zone)
        records = engine.process_pending()
        return SimulationActionResponse(
            incident_id=incident_id, decision_ids=[r.decision_id for r in records]
        )

    # --- overrides (Invariant 7) ---------------------------------------

    @app.post("/api/overrides", response_model=OverrideApplyResponse)
    @serialized
    def apply_override(req: OverrideRequest, request: Request) -> OverrideApplyResponse:
        req = req.model_copy(update={"operator_id": access.signer(request, req.operator_id)})
        try:
            record = engine.apply_override(req)
        except KeyError as exc:
            raise HTTPException(404, str(exc).strip("'\"")) from exc
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc
        except (SupersededDecisionError, IncidentResolvedError) as exc:
            raise HTTPException(409, str(exc)) from exc
        except AuditWriteError as exc:
            raise HTTPException(503, str(exc)) from exc
        assert record.override is not None
        return OverrideApplyResponse(
            decision_id=record.decision_id, override=record.override
        )

    @app.post("/api/incidents/{incident_id}/resolve", response_model=ResolveIncidentResponse)
    @serialized
    def resolve_incident(
        incident_id: str, req: ResolveIncidentRequest, request: Request
    ) -> ResolveIncidentResponse:
        """Close an incident and return its units to the pool; audited first (503 if the
        audit write fails, with nothing changed)."""
        try:
            released = engine.resolve_incident(
                incident_id,
                operator_id=access.signer(request, req.operator_id),
                reason=req.reason,
                decision_id=req.decision_id,
            )
        except KeyError as exc:
            raise HTTPException(404, str(exc).strip("'\"")) from exc
        except (SupersededDecisionError, IncidentResolvedError) as exc:
            raise HTTPException(409, str(exc)) from exc
        except AuditWriteError as exc:
            raise HTTPException(503, str(exc)) from exc
        # Resolving changes neither the clock nor the decision history, so the wrapper above
        # would not reconcile: a paused run would keep showing a vehicle for a closed incident.
        execution.sync()
        return ResolveIncidentResponse(incident_id=incident_id, released_resource_ids=released)

    @app.post(
        "/api/overrides/impact", response_model=ImpactPreviewResponse
    )
    def override_impact(req: ImpactPreviewRequest) -> ImpactPreviewResponse:
        """Additive endpoint (enhancement 4): dry risk preview; never mutates state."""
        try:
            assessment = engine.assess_override(
                req.decision_id, req.override_type, req.new_priority
            )
        except KeyError as exc:
            raise HTTPException(404, str(exc).strip("'\"")) from exc
        except IncidentResolvedError as exc:
            raise HTTPException(409, str(exc)) from exc
        return ImpactPreviewResponse(
            decision_id=req.decision_id,
            tier=assessment.tier,
            warning=assessment.warning,
            requires_ack=assessment.requires_ack,
            requires_context_code=assessment.requires_context_code,
            requires_break_glass=assessment.requires_break_glass,
            projected=assessment.projected,
        )

    # --- policy sandbox (enhancement 2, additive route) ----------------

    @app.post("/api/policy/position", response_model=PolicyPositionResponse)
    @serialized
    def policy_position_switch(
        req: PolicyPositionRequest, request: Request
    ) -> PolicyPositionResponse:
        """Switch the runtime policy position; changes apply to new decisions only
        unless reoptimise_active=True re-runs open incidents."""
        if req.reoptimise_active and engine.adapter.mode is LayaMode.LIVE and remote_laya():
            raise HTTPException(
                409, "Changing the open cases would ask the Laya model on AWS about each of them, and everybody "
                "would wait. Choose Simulated answers first, or switch without changing the open cases.",
            )
        report = engine.switch_policy(
            req.position,
            reoptimise_active=req.reoptimise_active,
            actor=access.signer(request, "operator"),
        )
        return PolicyPositionResponse(**report)

    # --- demo-liveness pack (additive routes) --------------------------

    @app.get("/api/audit/verify", response_model=AuditVerifyResponse)
    def audit_verify() -> AuditVerifyResponse:
        """Recompute the full SHA-256 hash chain now; never mutates state."""
        report = engine.audit.chain_report()
        return AuditVerifyResponse(**report)

    @app.post("/api/simulation/laya-mode", response_model=LayaModeResponse)
    def laya_mode_switch(req: LayaModeRequest, request: Request) -> LayaModeResponse:
        """Hot-swap the Laya adapter (mock|cache|live). On this computer live loads lazily on the
        first decision; fail-closed routing handles load errors. On AWS the model is started first,
        without the engine lock: until it is ready the decisions keep their present source."""
        remote = remote_laya()
        if req.mode is LayaMode.LIVE and remote is not None:
            try:
                remote.warm()
            except Exception as exc:
                _log.warning("Laya on AWS did not start: %s", type(exc).__name__)
                raise HTTPException(
                    503, "The Laya model on AWS did not start, so nothing was changed. Try again in a minute."
                ) from exc
        return _switch_laya(req, request)

    @serialized
    def _switch_laya(req: LayaModeRequest, request: Request) -> LayaModeResponse:
        previous = engine.adapter.mode
        if req.mode != previous:
            engine.adapter = LayaAdapter(mode=req.mode)
            history = engine.decision_history
            laya_switched_after["decision"] = history[-1] if history else None
            engine.audit_event(
                actor=access.signer(request, "operator"),
                action="LAYA_MODE_SWITCHED",
                reason="Laya's advice comes from another source from the next decision on.",
                before_state=previous.value,
                after_state=req.mode.value,
            )
        return LayaModeResponse(previous_mode=previous, mode=req.mode)

    # --- What-If (Invariants 6, 15) ------------------------------------

    @app.post("/api/what-if/run", response_model=WhatIfResult)
    @serialized
    def what_if_run(req: WhatIfRequest) -> WhatIfResult:
        try:
            result = engine.run_what_if(req)
        except RuntimeError as exc:
            raise HTTPException(409, str(exc)) from exc
        sandbox_store[result.sandbox_id] = result
        while len(sandbox_store) > SANDBOX_STORE_MAX:
            sandbox_store.pop(next(iter(sandbox_store)))
        return result

    @app.get("/api/what-if/{sandbox_id}/result", response_model=WhatIfResult)
    def what_if_result(sandbox_id: str) -> WhatIfResult:
        result = sandbox_store.get(sandbox_id)
        if result is None:
            raise HTTPException(404, f"unknown sandbox {sandbox_id}")
        return result

    # --- Live feeds (workstream B1) -------------------------------------

    @app.get("/api/feeds", response_model=FeedsResponse)
    def get_feeds() -> FeedsResponse:
        advisories: list = []
        statuses = []
        readings: dict = {}
        if feed_manager is not None:
            statuses, advisories = feed_manager.context_snapshot()
            # A feed counts only while its last poll is inside two cycles (the rule that the advisories
            # follow). After that neither its reading nor "ok, nothing found" may look current.
            oldest = datetime.now(UTC) - timedelta(seconds=2 * feed_manager.cycle_seconds)
            for st in statuses:
                if st.ok and st.last_poll and st.last_poll <= oldest:
                    st.ok, st.detail = False, "no_recent_poll"
            answering = {st.name for st in statuses if st.ok and st.last_poll}
            readings = {
                p.name: getattr(p, "last_snapshot", None)
                for p in feed_manager.pollers if p.name in answering
            }
            if live_feeds and not reliefweb_configured:
                statuses.append(FeedStatus(name="reliefweb", ok=False, detail="not_configured"))
        return FeedsResponse(
            mode=feed_mode,
            running=feed_manager is not None and feed_manager.running,
            feeds=statuses,
            weather=readings.get("weather"),
            air_quality=readings.get("air_quality"),
            river=readings.get("flood_forecast") or [],
            advisories=advisories,
        )

    refresh_lock = threading.Lock()
    last_refresh: list[float | None] = [None]  # time.monotonic() of the last run

    @app.post("/api/feeds/refresh", response_model=FeedRefreshResponse)
    def refresh_feeds() -> FeedRefreshResponse:
        if feed_manager is None:
            raise HTTPException(409, "feeds not running (JEVCITY_FEED_MODE=mock without JEVCITY_CONTEXT_FEEDS=1)")
        # The public sources throttle or block an address that asks too often (GDELT already does),
        # so a run is refused, with no outside request, until the pause is over. Taken under the
        # lock before the poll starts, so that two calls at the same moment run one poll.
        with refresh_lock:
            now = time.monotonic()
            if last_refresh[0] is not None and now - last_refresh[0] < FEED_REFRESH_MIN_SECONDS:
                wait = math.ceil(FEED_REFRESH_MIN_SECONDS - (now - last_refresh[0]))
                raise HTTPException(
                    429,
                    f"feeds are refreshed at most once in {FEED_REFRESH_MIN_SECONDS:g} seconds; "
                    f"try again in {wait} s",
                    headers={"Retry-After": str(wait)},
                )
            last_refresh[0] = now
        ingested, errors = feed_manager.poll_once()
        return FeedRefreshResponse(events_ingested=ingested, feed_errors=errors)

    # --- Vision evidence (additive beyond the frozen 16) ----------------

    @app.post("/api/images", response_model=UploadResponse)
    def upload_image(req: UploadRequest) -> UploadResponse:
        try:
            data = decode_b64(req.image_b64)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc))
        mime = sniff_mime(data)
        if mime is None:
            raise HTTPException(status_code=422,
                                detail="unrecognized image format (PNG/JPEG/WebP only)")
        try:
            image_id = image_store.put(data, mime)
        except ImageStoreFull as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc
        facts = vision_analyzer.analyze(data, image_path=image_store.path(image_id))
        image_store.set_facts(image_id, facts)
        return UploadResponse(image_id=image_id, mime=mime, facts=facts)

    @app.get("/api/images/{image_id}/facts", response_model=FactsResponse)
    def get_image_facts(image_id: str) -> FactsResponse:
        meta = image_store.meta(image_id)
        if meta is None:
            raise HTTPException(status_code=404, detail="image_id not found")
        return FactsResponse(image_id=image_id, facts=meta.facts)

    @app.get("/api/images/{image_id}/raw")
    def get_image_raw(image_id: str) -> Response:
        meta = image_store.meta(image_id)
        if meta is None:
            raise HTTPException(status_code=404, detail="image_id not found")
        data = image_store.get_bytes(image_id)
        if data is None:
            raise HTTPException(status_code=404, detail="image bytes not found")
        # A shared cache may keep a picture only when nothing asks the caller to prove who it is.
        shared_ok = not access.required and not os.environ.get("ADIP_API_TOKEN")
        return Response(content=data, media_type=meta.mime,
                        headers={"Cache-Control": "public, max-age=86400" if shared_ok
                                 else "private, no-store"})

    @app.post("/api/incidents/{incident_id}/images",
              response_model=VisionAttachResponse)
    @serialized
    def attach_image_to_incident(incident_id: str, req: VisionAttachRequest, request: Request
                                 ) -> VisionAttachResponse:
        if incident_id not in engine.simulation.incidents:
            raise HTTPException(status_code=404, detail="incident_id not found")
        meta = image_store.meta(req.image_id)
        if meta is None:
            raise HTTPException(status_code=404, detail="image_id not found")
        facts = meta.facts or vision_analyzer.analyze(
            image_store.get_bytes(req.image_id) or b"",
            image_path=image_store.path(req.image_id),
        )
        try:
            attachment = engine.attach_image(
                incident_id, facts, actor=access.signer(request, "system")
            )
        except AuditWriteError as exc:
            raise HTTPException(503, str(exc)) from exc
        return VisionAttachResponse(incident_id=incident_id, vision=attachment)

    @app.post("/api/vision/mode", response_model=VisionModeResponse)
    @serialized
    def vision_mode_switch(req: VisionModeRequest, request: Request) -> VisionModeResponse:
        previous = vision_analyzer.mode
        if req.mode != previous:
            vision_analyzer.mode = req.mode
            engine.audit_event(
                actor=access.signer(request, "operator"),
                action="VISION_MODE_SWITCHED",
                before_state=previous.value,
                after_state=req.mode.value,
            )
        return VisionModeResponse(previous_mode=previous, mode=req.mode)

    app.include_router(
        history_router(recorder, can_verify=lambda request: access.allows(request, Permission.VERIFY))
    )
    app.include_router(access.router())

    dist_dir = Path(__file__).resolve().parents[2] / "dashboard" / "dist"
    if dist_dir.exists():
        # The landing page links to /dashboard. Serve the SPA entry for that
        # path while preserving normal static asset and API routing.
        @app.get("/dashboard", include_in_schema=False)
        def dashboard_entry() -> Response:
            index = dist_dir / "index.html"
            if not index.is_file():
                raise HTTPException(status_code=404, detail="dashboard not built")
            return Response(index.read_text(encoding="utf-8"), media_type="text/html")

        app.mount("/", StaticFiles(directory=str(dist_dir), html=True), name="dashboard")

    app.state.engine = engine
    app.state.execution = execution
    app.state.feed_manager = feed_manager
    app.state.laya_switched_after = laya_switched_after
    return app


app = create_app(clear_stray_images=True)
