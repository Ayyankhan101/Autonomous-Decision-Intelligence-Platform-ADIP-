"""Additive provenance labels, so a client can say what is real and what is simulated.

- Feed advisories carry `incident_inferred` (always false: advisories never become incidents)
  and an optional `location {lat, lon, place}`, filled only where the source record carries
  coordinates or a place name (USGS and GDACS). Never invented.
- Resource rows carry `availability_source: "simulation"`: unit availability is simulated.
"""
from __future__ import annotations

import json
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from jevcity.api.app import build_engine, create_app
from jevcity.feeds import FeedManager, GdacsFeed, ReliefWebFeed, SeismicFeed, WeatherFeed
from jevcity.feeds.public_context import EonetFeed, FloodForecastFeed, GdeltNewsFeed
from jevcity.schemas import FeedAdvisory, FeedMode, Resource, ResourceType, Zone
from jevcity.simulation.resource_pool import ResourcePool
from jevcity.simulation.state import SimulationState

FIXTURES = Path(__file__).resolve().parents[2] / "datasets" / "jevcity" / "feeds"
SCHEMAS = Path(__file__).resolve().parents[2] / "schemas"


def _fixture(name: str) -> dict:
    return json.loads((FIXTURES / f"{name}.json").read_text())


def _client(handler) -> httpx.Client:
    return httpx.Client(transport=httpx.MockTransport(handler))


def _usgs(props: dict, coords=(71.65, 34.05, 10.0)) -> dict:
    return {"features": [{"properties": props, "geometry": {"coordinates": list(coords)}}]}


def _gdacs(props: dict, coords=(71.5, 33.9)) -> dict:
    base = {"alertId": "FL1", "eventType": "FL", "alertLevel": "red"}
    return {"features": [{"properties": {**base, **props}, "geometry": {"coordinates": list(coords)}}]}


# --- FeedAdvisory model ----------------------------------------------------------


def test_advisory_defaults_say_not_an_incident_and_no_location():
    advisory = FeedAdvisory(title="x")
    assert advisory.incident_inferred is False
    assert advisory.location is None
    dumped = advisory.model_dump(mode="json")
    assert dumped["incident_inferred"] is False and dumped["location"] is None


def test_an_advisory_can_never_claim_an_inferred_incident():
    with pytest.raises(ValidationError):
        FeedAdvisory(title="x", incident_inferred=True)


# --- USGS ------------------------------------------------------------------------


def test_usgs_advisory_carries_the_source_coordinates_and_place():
    feed = SeismicFeed(_client(lambda req: httpx.Response(200, json=_fixture("usgs-seismic"))))
    (advisory,) = feed.poll()
    assert advisory.incident_inferred is False
    assert advisory.location is not None
    assert (advisory.location.lat, advisory.location.lon) == (34.05, 71.65)
    assert advisory.location.place == "12km NE of Peshawar"


def test_usgs_record_without_a_place_does_not_invent_one():
    body = _usgs({"mag": 4.8, "time": 1758960000000})
    (advisory,) = SeismicFeed(_client(lambda req: httpx.Response(200, json=body))).poll()
    assert advisory.location is not None
    assert (advisory.location.lat, advisory.location.lon) == (34.05, 71.65)
    assert advisory.location.place is None  # the title says "unknown"; the location must not


# --- GDACS -----------------------------------------------------------------------


def test_gdacs_advisory_carries_the_source_coordinates():
    feed = GdacsFeed(_client(lambda req: httpx.Response(200, json=_fixture("gdacs"))))
    by_lat = {a.location.lat: a for a in feed.poll()}
    flood = by_lat[33.9]
    assert flood.incident_inferred is False
    assert (flood.location.lat, flood.location.lon) == (33.9, 71.5)
    assert flood.location.place == "PK"  # the record's own country field


def test_gdacs_record_without_a_country_does_not_invent_a_place():
    body = _gdacs({})
    (advisory,) = GdacsFeed(_client(lambda req: httpx.Response(200, json=body))).poll()
    assert advisory.location is not None and advisory.location.place is None
    assert "PK" in advisory.title  # existing title fallback is untouched ...
    # ... and does not leak into the structured field


def test_gdacs_non_finite_coordinate_drops_the_record_not_the_poll():
    # NaN gives no distance to filter on (and the old title read "nankm from Peshawar"), so the
    # record is skipped; the other alert in the same reply stays.
    body = _gdacs({"country": "PK"}, coords=(float("nan"), 33.9))
    body["features"].append(_gdacs({"alertId": "FL2", "country": "PK"})["features"][0])
    text = json.dumps(body)  # json.dumps writes NaN, and httpx parses it back
    client = _client(lambda req: httpx.Response(200, content=text,
                                                headers={"content-type": "application/json"}))
    (advisory,) = GdacsFeed(client).poll()
    assert "nan" not in advisory.title.lower()
    assert advisory.location is not None and advisory.location.lat == 33.9
    assert advisory.incident_inferred is False


# --- everything else stays unlocated ----------------------------------------------


def test_other_feeds_have_no_location_and_are_not_incidents(monkeypatch):
    weather = WeatherFeed(_client(lambda req: httpx.Response(200, json=_fixture("open-meteo"))))
    eonet = EonetFeed(_client(lambda req: httpx.Response(
        200, json={"events": [{"title": "Storm", "link": "https://example.org/x", "geometry": [
            {"date": "2026-01-01T00:00:00Z", "coordinates": [71.5, 34.0]}]}]})))
    gdelt = GdeltNewsFeed(_client(lambda req: httpx.Response(
        200, json={"articles": [{"title": "News", "url": "https://example.org/n",
                                 "seendate": "20260101T120000Z"}]})))
    flood = FloodForecastFeed(_client(lambda req: httpx.Response(
        200, json={"daily": {"time": ["2026-01-01"], "river_discharge": [12.5]}})))
    monkeypatch.setenv("RELIEFWEB_APPNAME", "demo")
    relief = ReliefWebFeed(_client(lambda req: httpx.Response(
        200, json={"data": [{"fields": {"name": "Floods", "url": "https://reliefweb.int/d/1"}}]})))
    advisories = [a for feed in (weather, eonet, gdelt, flood, relief) for a in feed.poll()]
    assert len(advisories) == 5
    for advisory in advisories:
        assert advisory.location is None
        assert advisory.incident_inferred is False


def test_feeds_api_exposes_the_provenance_fields(monkeypatch):
    monkeypatch.setenv("JEVCITY_FEED_MODE", "live")

    def handler(req: httpx.Request) -> httpx.Response:
        host = req.url.host
        if "usgs" in host:
            return httpx.Response(200, json=_fixture("usgs-seismic"))
        if "gdacs" in host:
            return httpx.Response(200, json=_fixture("gdacs"))
        return httpx.Response(503)

    with _client(handler) as transport:
        manager = FeedManager(
            [SeismicFeed(transport), GdacsFeed(transport)], SimulationState(), client=transport
        )
        monkeypatch.setattr("jevcity.api.app.FeedManager", lambda **kwargs: manager)
        monkeypatch.setattr("httpx.Client", lambda **kwargs: transport, raising=False)
        monkeypatch.setattr(manager, "start", lambda: None)
        with TestClient(create_app(build_engine(feed_mode=FeedMode.LIVE))) as client:
            manager.poll_once()
            advisories = client.get("/api/feeds").json()["advisories"]
    assert len(advisories) == 3
    assert all(a["incident_inferred"] is False for a in advisories)
    by_source = {a["source"] for a in advisories}
    assert by_source == {"seismic", "gdacs"}
    quake = next(a for a in advisories if a["source"] == "seismic")
    assert quake["location"] == {"lat": 34.05, "lon": 71.65, "place": "12km NE of Peshawar"}


# --- resources ------------------------------------------------------------------


def test_resource_rows_are_labelled_as_simulated_availability(client):
    assert Resource(resource_id="r", type=ResourceType.AMBULANCE, zone=Zone.NORTH
                    ).availability_source == "simulation"
    rows = client.get("/api/resources").json()["resources"]
    assert rows and all(r["availability_source"] == "simulation" for r in rows)


def test_dashboard_bundle_resources_carry_the_label(client):
    rows = client.get("/api/dashboard").json()["resources"]["resources"]
    assert rows and all(r["availability_source"] == "simulation" for r in rows)


def test_live_fleet_is_labelled_simulated_too():
    assert all(r.availability_source == "simulation" for r in ResourcePool.peshawar().all())


def test_resource_cannot_claim_a_live_availability_source():
    with pytest.raises(ValidationError):
        Resource(resource_id="r", type=ResourceType.AMBULANCE, zone=Zone.NORTH,
                 availability_source="live")  # type: ignore[arg-type]


# --- committed JSON schemas ------------------------------------------------------


def test_committed_schemas_describe_the_new_fields():
    advisory = json.loads((SCHEMAS / "feed_advisory.json").read_text())
    assert {"incident_inferred", "location"} <= set(advisory["properties"])
    resource = json.loads((SCHEMAS / "resource.json").read_text())
    assert "availability_source" in resource["properties"]
