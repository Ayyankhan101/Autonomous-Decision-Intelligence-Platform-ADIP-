"""Workstream B1 tests: feed infra, zone config, Peshawar fleet, /api/feeds routes."""
from __future__ import annotations

from datetime import UTC, datetime, timedelta

import httpx
import pytest
from fastapi.testclient import TestClient

from jevcity.api.app import build_engine, create_app
from jevcity.feeds import FeedError, FeedManager, GdacsFeed, ReliefWebFeed, SeismicFeed, WeatherFeed
from jevcity.feeds.base import FeedHealth
from jevcity.schemas import (
    EventEnvelope,
    FeedMode,
    IncidentType,
    Location,
    QualityHints,
    ReportedAttributes,
    SeverityHint,
    Zone,
)
from jevcity.simulation.resource_pool import PESHAWAR_FLEET, ResourcePool
from jevcity.simulation.state import SimulationState

# --- fixtures -------------------------------------------------------------

USGS_QUIKE_JSON = {
    "features": [
        {
            "properties": {"id": "us1000abcd", "mag": 4.8, "place": "12km NE of Peshawar", "time": 1758960000000},
            "geometry": {"coordinates": [71.65, 34.05, 10.0]},
        },
        {
            # out of bbox
            "properties": {"id": "far000", "mag": 5.0, "place": "Somewhere", "time": 1758960000000},
            "geometry": {"coordinates": [100.0, 40.0, 10.0]},
        },
        {
            # below magnitude
            "properties": {"id": "small0", "mag": 2.9, "place": "Nearby", "time": 1758960000000},
            "geometry": {"coordinates": [71.58, 34.01, 5.0]},
        },
    ]
}

GDACS_JSON = {
    "features": [
        {
            "properties": {"alertId": "FL123", "eventType": "FL", "alertLevel": "red", "country": "PK"},
            "geometry": {"coordinates": [71.50, 33.90]},
        },
        {
            "properties": {"alertId": "EQ999", "eventType": "EQ", "alertLevel": "orange", "country": "AF"},
            "geometry": {"coordinates": [71.0, 34.5]},  # ~60km — inside 300km
        },
        {
            "properties": {"alertId": "FAR1", "eventType": "FL", "alertLevel": "red", "country": "ID"},
            "geometry": {"coordinates": [120.0, -5.0]},  # far away
        },
    ]
}

RELIEFWEB_JSON = {
    "data": [
        {
            "fields": {
                "name": "Pakistan: Floods - Aug 2026",
                "url": {"url": "https://reliefweb.int/disaster/fl2026pakistan"},
                "date": {"created": "2026-08-14T12:00:00+00:00"},
            }
        }
    ]
}

OPEN_METEO_FLOOD_JSON = {
    "current": {
        "temperature_2m": 24.1,
        "precipitation": 12.5,
        "wind_speed_10m": 31.0,
        "weather_code": 65,
    }
}

OPEN_METEO_CALM_JSON = {
    "current": {
        "temperature_2m": 30.0,
        "precipitation": 0.0,
        "wind_speed_10m": 5.0,
        "weather_code": 1,
    }
}


def _client_for(handler) -> httpx.Client:
    return httpx.Client(transport=httpx.MockTransport(handler))


# --- zone config + fleet ---------------------------------------------------

def test_peshawar_fleet_pool_builds_fresh_each_reset():
    pool1 = ResourcePool(PESHAWAR_FLEET)
    assert pool1.available_count() == 17
    pool1.assign("amb-hbt-01", "inc-x")
    assert pool1.available_count() == 16

    sim = SimulationState(fleet=PESHAWAR_FLEET)
    assert sim.pool.available_count() == 17
    sim.pool.assign("amb-hbt-01", "inc-y")
    sim.reset()
    # reset builds a fresh pool from the spec — mutation does not leak
    assert sim.pool.available_count() == 17
    assert sim.pool.get("amb-hbt-01").status.value == "available"


def test_sim_pool_ids_differ_between_default_and_peshawar():
    default_ids = {r.resource_id for r in ResourcePool.default().all()}
    pesh_ids = {r.resource_id for r in ResourcePool(PESHAWAR_FLEET).all()}
    assert default_ids != pesh_ids
    assert "amb-hbt-01" in pesh_ids
    assert "amb-01" in default_ids


# --- feed health / circuit breaker -----------------------------------------

def test_circuit_breaker_opens_after_three_failures():
    health = FeedHealth(name="t")
    for _ in range(3):
        health.record_failure("boom")
    assert health.held_open()
    assert health.consecutive_failures == 3
    snap = health.snapshot()
    assert not snap.ok
    assert snap.detail == "boom"


def test_circuit_breaker_closes_on_success():
    health = FeedHealth(name="t")
    for _ in range(3):
        health.record_failure("boom")
    health.record_success(2, datetime.now(UTC))
    assert not health.held_open()
    assert health.consecutive_failures == 0
    assert health.snapshot().total_events == 2


# --- weather feed ----------------------------------------------------------

def test_weather_flood_risk_is_an_advisory():
    feed = WeatherFeed(_client_for(lambda req: httpx.Response(200, json=OPEN_METEO_FLOOD_JSON)))
    (advisory,) = feed.poll()
    assert "12.5 mm/h" in advisory.title
    assert "not a flood report" in advisory.title
    assert feed.advisories == [advisory]
    assert feed.last_snapshot["flood_risk"] is True


def test_weather_calm_no_events():
    feed = WeatherFeed(_client_for(lambda req: httpx.Response(200, json=OPEN_METEO_CALM_JSON)))
    assert feed.poll() == []
    assert feed.advisories == []
    assert feed.last_snapshot["flood_risk"] is False


def test_weather_upstream_error_raises_feed_error():
    feed = WeatherFeed(_client_for(lambda req: httpx.Response(500)))
    with pytest.raises(FeedError):
        feed.poll()


# --- seismic feed ----------------------------------------------------------

def test_seismic_filters_bbox_and_magnitude():
    feed = SeismicFeed(_client_for(lambda req: httpx.Response(200, json=USGS_QUIKE_JSON)))
    advisories = feed.poll()
    assert len(advisories) == 1
    assert "M4.8" in advisories[0].title
    assert "not an incident" in advisories[0].title
    assert advisories[0].published == datetime.fromtimestamp(1758960000, tz=UTC)
    assert feed.advisories == advisories


# --- gdacs feed ------------------------------------------------------------

def test_gdacs_distance_filter_and_type_mapping():
    feed = GdacsFeed(_client_for(lambda req: httpx.Response(200, json=GDACS_JSON)))
    records = feed.poll()
    assert records == feed.advisories
    fl, eq = records
    assert "Red flood alert" in fl.title and "not an incident" in fl.title
    assert "earthquake" in eq.title and "not an incident" in eq.title


# --- reliefweb feed --------------------------------------------------------

def test_reliefweb_returns_advisories_not_events(monkeypatch):
    monkeypatch.setenv("RELIEFWEB_APPNAME", "fixture-only")
    feed = ReliefWebFeed(_client_for(lambda req: httpx.Response(200, json=RELIEFWEB_JSON)))
    out = feed.poll()
    assert len(out) == 1
    assert out[0].title == "Pakistan: Floods - Aug 2026"
    assert out[0].url == "https://reliefweb.int/disaster/fl2026pakistan"
    assert feed.advisories == out


# --- FeedManager -----------------------------------------------------------

class _StubPoller:
    name = "stub"

    def __init__(self, events=None, error=None):
        self._events = events or []
        self._error = error
        self.calls = 0

    def poll(self):
        self.calls += 1
        if self._error:
            raise FeedError(self._error)
        return self._events


def _make_event(i: int) -> EventEnvelope:
    now = datetime.now(UTC)
    return EventEnvelope(
        event_id=f"evt-stub-{i}",
        incident_id=f"inc-stub-{i}",
        source_id="feed-stub",
        incident_type=IncidentType.ACCIDENT,
        simulated_time=now,
        ingest_time=now,
        location=Location(zone=Zone.NORTH, lat=34.01, lon=71.57, road_segment_id="stub"),
        reported_attributes=ReportedAttributes(severity=SeverityHint.MINOR),
        quality_hints=QualityHints(is_synthetic=True),
    )


def test_feed_manager_poll_once_appends_events():
    sim = SimulationState()
    stub = _StubPoller(events=[_make_event(1), _make_event(2)])
    mgr = FeedManager([stub], target=sim)
    ingested, errors = mgr.poll_once()
    assert ingested == 2
    assert errors == 0
    assert len(sim.events) == 2
    assert mgr.health("stub").total_events == 2


def test_feed_manager_swallows_poller_error():
    sim = SimulationState()
    bad = _StubPoller(error="down")
    mgr = FeedManager([bad], target=sim)
    ingested, errors = mgr.poll_once()
    assert ingested == 0
    assert errors == 1
    assert not mgr.health("stub").ok


def test_feed_manager_holds_broken_feed_open():
    sim = SimulationState()
    bad = _StubPoller(error="down")
    mgr = FeedManager([bad], target=sim)
    for _ in range(3):
        mgr.poll_once()
    assert mgr.health("stub").held_open()
    calls_before = bad.calls
    mgr.poll_once()
    assert bad.calls == calls_before  # circuit open: poller not called


# --- API routes ------------------------------------------------------------

def test_feeds_routes_mock_mode():
    client = TestClient(create_app(build_engine()))
    r = client.get("/api/feeds")
    assert r.status_code == 200
    body = r.json()
    assert body["mode"] == "mock"
    assert body["running"] is False
    assert body["feeds"] == []

    r2 = client.post("/api/feeds/refresh")
    assert r2.status_code == 409


def _real_feeds(request: httpx.Request) -> httpx.Response:
    """What the six public sources answer on a quiet day."""
    return httpx.Response(200, json={
        "api.open-meteo.com": OPEN_METEO_CALM_JSON,
        "air-quality-api.open-meteo.com": {"current": {"us_aqi": 167, "pm2_5": 88.9, "pm10": 91.5}},
        "flood-api.open-meteo.com": {"daily": {"time": ["2026-12-28"], "river_discharge": [120.3]}},
        "eonet.gsfc.nasa.gov": {"events": []},
    }.get(request.url.host, {"features": []}))


def _simulation_with_real_feeds(monkeypatch, handler):
    import jevcity.feeds.base as base_mod

    monkeypatch.setenv("JEVCITY_CONTEXT_FEEDS", "1")
    mock_client = httpx.Client(transport=httpx.MockTransport(handler))
    monkeypatch.setattr(base_mod.httpx, "Client", lambda **kw: mock_client)
    return create_app(build_engine())


def test_real_feeds_run_beside_the_simulation_and_change_nothing_in_it(monkeypatch):
    app = _simulation_with_real_feeds(monkeypatch, _real_feeds)
    client = TestClient(app)
    before = client.get("/api/incidents").json()
    assert client.post("/api/feeds/refresh").json() == {"events_ingested": 0, "feed_errors": 0}

    body = client.get("/api/feeds").json()
    assert body["mode"] == "mock"
    # GDELT often refuses shared addresses and ReliefWeb needs an approved name, so neither is asked.
    assert [f["name"] for f in body["feeds"]] == [
        "weather", "air_quality", "flood_forecast", "seismic", "gdacs", "eonet",
    ]
    assert all(f["ok"] for f in body["feeds"])
    assert body["weather"]["temperature_c"] is not None
    assert body["air_quality"] == {"us_aqi": 167, "pm2_5": 88.9, "pm10": 91.5, "summary": "unhealthy"}
    assert body["river"] == [{"day": "2026-12-28", "discharge_m3s": 120.3}]

    checks = {check["name"]: check for check in client.get("/api/health").json()["checks"]}
    assert checks["Data feeds"]["detail"] == (
        "Feeds are simulated. For information only, 6 of 6 public sources are answering."
    )

    assert client.get("/api/incidents").json() == before
    assert client.get("/api/dashboard").json()["state"]["feed_mode"] == "mock"
    # The Presenter needs the simulated trips, which live mode refuses.
    assert client.post("/api/simulation/execution", json={"speed": 4}).status_code == 200


def test_a_failed_real_feed_shows_no_old_reading(monkeypatch):
    down = []
    app = _simulation_with_real_feeds(
        monkeypatch, lambda req: httpx.Response(503) if down else _real_feeds(req)
    )
    manager = app.state.feed_manager
    manager.poll_once()
    down.append(True)
    manager.poll_once()

    body = TestClient(app).get("/api/feeds").json()
    assert not any(f["ok"] for f in body["feeds"])
    assert (body["weather"], body["air_quality"], body["river"], body["advisories"]) == (None, None, [], [])
    # The simulation does not need them, so the system itself is not degraded.
    checks = {check["name"]: check for check in TestClient(app).get("/api/health").json()["checks"]}
    assert checks["Data feeds"]["ok"] is True
    assert "0 of 6 public sources are answering. Not answering: weather," in checks["Data feeds"]["detail"]


def test_a_source_that_was_not_asked_lately_is_not_called_ok(monkeypatch):
    """When the feed loop stalls, "no earthquake in the last day" must not stay on the page as current."""
    app = _simulation_with_real_feeds(monkeypatch, _real_feeds)
    manager = app.state.feed_manager
    manager.poll_once()
    old = datetime.now(UTC) - timedelta(seconds=2 * manager.cycle_seconds + 5)
    for poller in manager.pollers:
        manager.health(poller.name).last_poll = old

    body = TestClient(app).get("/api/feeds").json()
    assert not any(f["ok"] for f in body["feeds"])
    assert {f["detail"] for f in body["feeds"]} == {"no_recent_poll"}
    assert (body["weather"], body["air_quality"], body["river"]) == (None, None, [])


def test_feeds_refresh_live_mode_with_mock_transport(monkeypatch):
    monkeypatch.delenv("RELIEFWEB_APPNAME", raising=False)
    import jevcity.feeds.base as base_mod

    monkeypatch.setenv("JEVCITY_FEED_MODE", "live")
    handler = lambda req: httpx.Response(200, json=OPEN_METEO_CALM_JSON)  # noqa: E731
    mock_client = httpx.Client(transport=httpx.MockTransport(handler))
    monkeypatch.setattr(base_mod.httpx, "Client", lambda **kw: mock_client)

    engine = build_engine(feed_mode=FeedMode.LIVE)
    # context manager runs the app lifespan, which starts the feed daemon
    with TestClient(create_app(engine)) as client:
        r = client.get("/api/feeds")
        assert r.status_code == 200
        body = r.json()
        assert body["mode"] == "live"
        assert body["running"] is True
        assert {f["name"] for f in body["feeds"]} == {
            "weather", "air_quality", "seismic", "gdacs", "eonet", "gdelt", "flood_forecast", "reliefweb",
        }

        r2 = client.post("/api/feeds/refresh")
        assert r2.status_code == 200
        assert "events_ingested" in r2.json()


def test_feeds_not_running_without_lifespan(monkeypatch):
    """Constructed-but-never-started manager must not claim running=True."""
    import jevcity.feeds.base as base_mod

    monkeypatch.setenv("JEVCITY_FEED_MODE", "live")
    handler = lambda req: httpx.Response(200, json=OPEN_METEO_CALM_JSON)  # noqa: E731
    mock_client = httpx.Client(transport=httpx.MockTransport(handler))
    monkeypatch.setattr(base_mod.httpx, "Client", lambda **kw: mock_client)

    client = TestClient(create_app(build_engine(feed_mode=FeedMode.LIVE)))
    assert client.get("/api/feeds").json()["running"] is False


def test_live_mode_uses_peshawar_fleet_and_wall_clock(monkeypatch):
    monkeypatch.setenv("JEVCITY_FEED_MODE", "live")
    before = datetime.now(UTC)
    engine = build_engine(feed_mode=FeedMode.LIVE)
    after = datetime.now(UTC)
    ids = {r.resource_id for r in engine.simulation.pool.all()}
    assert "amb-hbt-01" in ids
    # live clock starts at wall-clock (not the sim epoch)
    assert before <= engine.simulation.clock.now <= after


# --- B2: zone placement ----------------------------------------------------

def test_peshawar_pool_stations_have_coords():
    pool = ResourcePool.peshawar()
    res = pool.get("amb-hbt-01")
    assert res is not None
    assert res.lat is not None and res.lon is not None
    # Hayatabad ambulance station coords (real, workstream B1)
    assert abs(res.lat - 33.9895) < 1e-6
    assert abs(res.lon - 71.5700) < 1e-6


def test_default_pool_resources_have_no_coords():
    pool = ResourcePool.default()
    res = pool.get("amb-01")
    assert res is not None
    assert res.lat is None and res.lon is None


def test_inject_incident_with_lat_lon():
    sim = SimulationState()
    inc_id = sim.inject_incident(
        IncidentType.FLOOD, Zone.SOUTH, lat=34.008, lon=71.578
    )
    rec = sim.incidents[inc_id]
    assert rec.lat == 34.008
    assert rec.lon == 71.578


def test_inject_incident_without_lat_lon():
    sim = SimulationState()
    inc_id = sim.inject_incident(IncidentType.FIRE, Zone.CENTRAL)
    rec = sim.incidents[inc_id]
    # mock mode: zone centroid + jitter (not None — Location requires lat/lon)
    assert rec.lat is not None
    assert rec.lon is not None
    assert 33.995 < rec.lat < 34.020  # near central centroid 34.007 (±0.008)
    assert 71.565 < rec.lon < 71.585  # near central centroid 71.575 (±0.008)


def test_live_incident_route_accepts_lat_lon(monkeypatch):
    import jevcity.feeds.base as base_mod

    monkeypatch.setenv("JEVCITY_FEED_MODE", "live")
    handler = lambda req: httpx.Response(200, json=OPEN_METEO_CALM_JSON)  # noqa: E731
    mock_client = httpx.Client(transport=httpx.MockTransport(handler))
    monkeypatch.setattr(base_mod.httpx, "Client", lambda **kw: mock_client)

    engine = build_engine(feed_mode=FeedMode.LIVE)
    engine.simulation.start(42, 7)  # resume: inject requires running
    client = TestClient(create_app(engine))
    r = client.post(
        "/api/simulation/incident",
        json={"incident_type": "flood", "zone": "south", "lat": 34.008, "lon": 71.578},
    )
    assert r.status_code == 200
    inc_id = r.json()["incident_id"]
    rec = engine.simulation.incidents[inc_id]
    assert rec.lat == 34.008
    assert rec.lon == 71.578


def test_feed_manager_advisories_never_enter_incident_queue(monkeypatch):
    monkeypatch.setenv("RELIEFWEB_APPNAME", "fixture-only")
    sim = SimulationState()
    with _client_for(lambda req: httpx.Response(200, json=RELIEFWEB_JSON)) as client:
        feed = ReliefWebFeed(client)
        manager = FeedManager([feed], target=sim, client=client)
        assert manager.poll_once() == (0, 0)
        assert manager.health("reliefweb").ok
        assert len(feed.advisories) == 1
        assert not sim.raw_events


def test_feed_manager_processes_new_events_only_once():
    engine = build_engine(audit_path=":memory:")
    event = _make_event(1)
    with _client_for(lambda req: httpx.Response(200)) as client:
        manager = FeedManager(
            [_StubPoller(events=[event])], target=engine.simulation,
            client=client, lock=engine.lock, process_pending=engine.process_pending,
        )
        assert manager.poll_once() == (1, 0)
        assert len(engine.decision_history) == 1
        assert manager.poll_once() == (0, 0)
        assert len(engine.simulation.raw_events) == 1
        assert len(engine.decision_history) == 1


@pytest.mark.parametrize(
    "feed_class, payload",
    [(SeismicFeed, USGS_QUIKE_JSON), (GdacsFeed, {"features": GDACS_JSON["features"][1:2]})],
)
def test_feed_earthquake_never_creates_an_incident_or_dispatch(feed_class, payload):
    engine = build_engine(audit_path=":memory:")
    body = {"features": payload["features"]}
    with _client_for(lambda req: httpx.Response(200, json=body)) as client:
        manager = FeedManager(
            [feed_class(client)], target=engine.simulation,
            client=client, lock=engine.lock, process_pending=engine.process_pending,
        )
        assert manager.poll_once() == (0, 0)
        assert not engine.simulation.raw_events
        assert not engine.simulation.incidents
        assert not engine.decision_history
        (advisory,) = manager.context_snapshot()[1]
        assert advisory.source == feed_class.name
        body["features"] = []  # the quake drops off the provider's list
        manager.poll_once()
        assert manager.context_snapshot()[1] == []


def _rain_body(poll: int) -> dict:
    """One ongoing heavy rain: a new 15-minute observation on each poll."""
    current = dict(OPEN_METEO_FLOOD_JSON["current"], time=f"2026-12-14T12:{poll * 15:02d}", interval=900)
    return {"current": current}


@pytest.mark.parametrize(
    "feed_class, body_for_poll",
    [(WeatherFeed, _rain_body), (GdacsFeed, lambda poll: {"features": GDACS_JSON["features"][:1]})],
)
def test_feed_flood_never_creates_an_incident_or_dispatch(feed_class, body_for_poll):
    engine = build_engine(audit_path=":memory:")
    polls = iter(range(3))
    with _client_for(lambda req: httpx.Response(200, json=body_for_poll(next(polls)))) as client:
        manager = FeedManager(
            [feed_class(client)], target=engine.simulation,
            client=client, lock=engine.lock, process_pending=engine.process_pending,
        )
        for _ in range(3):
            assert manager.poll_once() == (0, 0)
        assert not engine.simulation.raw_events
        assert not engine.simulation.incidents
        assert not engine.decision_history
        assert engine.simulation.pool.available_count() == len(engine.simulation.pool.all())
        (advisory,) = manager.context_snapshot()[1]
        assert advisory.source == feed_class.name
        assert "flood" in advisory.title
        assert "not a" in advisory.title


@pytest.mark.parametrize("feed_class", [SeismicFeed, GdacsFeed, ReliefWebFeed])
def test_invalid_collection_is_error_not_empty_success(feed_class, monkeypatch):
    monkeypatch.setenv("RELIEFWEB_APPNAME", "fixture-only")
    with _client_for(lambda req: httpx.Response(200, json={"error": "bad response"})) as client:
        with pytest.raises(FeedError):
            feed_class(client).poll()


def test_weather_interval_and_source_time_are_used():
    current = dict(OPEN_METEO_CALM_JSON["current"])
    current.update(precipitation=2.0, interval=900, time="2026-12-14T12:00")
    with _client_for(lambda req: httpx.Response(200, json={"current": current})) as client:
        feed = WeatherFeed(client)
        (advisory,) = feed.poll()
        assert advisory.published == datetime(2026, 12, 14, 12, tzinfo=UTC)
        assert "8.0 mm/h" in advisory.title


def test_gdacs_leaves_out_an_alert_that_has_ended():
    """The search also returns events of past months, marked `iscurrent: "false"`."""
    def alert(eventid, **more):
        return {
            "geometry": {"type": "Point", "coordinates": [71.6, 34.0]},
            "properties": {"eventid": eventid, "eventtype": "FL", "alertlevel": "red", "country": place(eventid), **more},
        }

    def place(eventid):
        return f"Place {eventid}"

    payload = {"features": [alert(1, iscurrent="false"), alert(2, iscurrent="true"), alert(3), alert(4, iscurrent=False)]}
    feed = GdacsFeed(httpx.Client(transport=httpx.MockTransport(lambda _: httpx.Response(200, json=payload))))
    assert [item.title.rsplit("(", 1)[1] for item in feed.poll()] == ["Place 2)", "Place 3)"]


def test_gdacs_accepts_lowercase_provider_fields():
    data = {"features": [{
        "properties": {"eventid": 123, "eventtype": "FL", "alertlevel": "red",
                       "country": "PK", "fromdate": "2026-12-14T12:00:00Z"},
        "geometry": {"coordinates": [71.50, 33.90]},
    }]}
    with _client_for(lambda req: httpx.Response(200, json=data)) as client:
        (advisory,) = GdacsFeed(client).poll()
        assert "flood" in advisory.title
        assert advisory.published == datetime(2026, 12, 14, 12, tzinfo=UTC)


def test_gdacs_earthquake_advisory_keeps_source_date():
    data = {"features": [{
        "properties": {"eventid": 456, "eventtype": "EQ", "alertlevel": "red",
                       "country": "PK", "fromdate": "2026-12-14T12:00:00"},
        "geometry": {"coordinates": [71.50, 33.90]},
    }]}
    with _client_for(lambda req: httpx.Response(200, json=data)) as client:
        (advisory,) = GdacsFeed(client).poll()
        assert advisory.published == datetime(2026, 12, 14, 12, tzinfo=UTC)
