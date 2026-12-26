"""One bad provider record never fails a poll; provider text is bounded (platform-8, 9, 15)."""
from __future__ import annotations

import json

import httpx
import pytest

from jevcity.feeds import FeedError
from jevcity.feeds.base import MAX_TITLE_CHARS
from jevcity.feeds.gdacs import GdacsFeed
from jevcity.feeds.public_context import (
    MAX_RETRY_AFTER_S,
    EonetFeed,
    GdeltNewsFeed,
    _retry_delay,
)
from jevcity.feeds.reliefweb import ReliefWebFeed
from jevcity.feeds.seismic import SeismicFeed


def _client(body, status=200, headers=None):
    # httpx refuses NaN in json=, but a provider can still send it.
    payload = json.dumps(body).encode()
    return httpx.Client(transport=httpx.MockTransport(
        lambda request: httpx.Response(status, content=payload, headers=headers)
    ))


def _quake(**props):
    base = {"mag": 4.8, "place": "12km NE of Peshawar", "time": 1758960000000}
    base.update(props)
    return {"properties": base, "geometry": {"coordinates": [71.65, 34.05, 10.0]}}


def _alert(alert_id="FL123", lon=71.5, lat=33.9, **props):
    base = {"alertId": alert_id, "eventType": "FL", "alertLevel": "red", "country": "PK"}
    base.update(props)
    return {"properties": base, "geometry": {"coordinates": [lon, lat]}}


# --- platform-8: one bad record is skipped, the others stay -----------------

BAD_QUAKES = [
    "not a record",
    _quake(mag="abc"),
    {"properties": {"mag": 4.8}, "geometry": {"coordinates": ["abc", 34.05]}},
    {"properties": {"mag": 4.8}, "geometry": None},
    {"properties": None, "geometry": {"coordinates": None}},
    {"properties": {"mag": 4.8, "time": 1}, "geometry": {"coordinates": [float("nan"), 34.05]}},
    {"properties": {"mag": float("nan")}, "geometry": {"coordinates": [71.65, 34.05]}},
    {"properties": {"mag": 4.8}, "geometry": {"coordinates": [71.65, float("inf")]}},
]


@pytest.mark.parametrize("bad", BAD_QUAKES)
def test_seismic_skips_a_bad_record_and_keeps_the_others(bad):
    body = {"features": [_quake(), bad, _quake(place="Second place")]}
    with _client(body) as client:
        out = SeismicFeed(client).poll()
    assert [a.title.rsplit(": ", 1)[1] for a in out] == ["12km NE of Peshawar", "Second place"]


def test_seismic_keeps_a_quake_whose_time_is_out_of_range_but_drops_the_time():
    body = {"features": [_quake(time=10**30), _quake(time=float("nan"), place="Other")]}
    with _client(body) as client:
        out = SeismicFeed(client).poll()
    assert len(out) == 2
    assert all(a.published is None for a in out)


def test_seismic_removes_duplicates():
    body = {"features": [_quake(), _quake(), _quake()]}
    with _client(body) as client:
        assert len(SeismicFeed(client).poll()) == 1


BAD_ALERTS = [
    "not a record",
    {"properties": _alert()["properties"], "geometry": None},
    _alert(lon="abc"),
    _alert(lon=float("nan")),
    _alert(lat=float("inf")),
    {"properties": "text", "geometry": {"coordinates": [71.5, 33.9]}},
]


@pytest.mark.parametrize("bad", BAD_ALERTS)
def test_gdacs_skips_a_bad_record_and_keeps_the_others(bad):
    body = {"features": [_alert("A1"), bad, _alert("A2", lon=71.0, lat=34.5)]}
    with _client(body) as client:
        out = GdacsFeed(client).poll()
    assert len(out) == 2


def test_gdacs_nan_distance_is_not_let_through_the_distance_filter():
    with _client({"features": [_alert(lon=float("nan"))]}) as client:
        assert GdacsFeed(client).poll() == []


def test_gdacs_removes_duplicates():
    with _client({"features": [_alert(), _alert(), _alert()]}) as client:
        assert len(GdacsFeed(client).poll()) == 1


def test_eonet_skips_a_bad_record_and_keeps_the_others():
    body = {"events": [
        {"title": "Flood", "geometry": None},
        "not a record",
        {"title": "Fire", "geometry": [{"date": "2026-12-14T01:00:00Z"}, "junk"]},
        {"title": 7},
    ]}
    with _client(body) as client:
        out = EonetFeed(client).poll()
    assert [a.title for a in out] == [
        "NASA EONET regional hazard: Flood", "NASA EONET regional hazard: Fire"]


def test_gdelt_skips_a_row_that_is_not_an_object():
    body = {"articles": ["junk", {"title": "News", "url": "https://example.org/a"}]}
    with _client(body) as client:
        assert len(GdeltNewsFeed(client).poll()) == 1


def test_a_collection_that_is_not_a_list_is_still_an_error():
    with _client({"events": {"title": "x"}}) as client:
        with pytest.raises(FeedError):
            EonetFeed(client).poll()


def test_reliefweb_skips_a_bad_record_and_removes_duplicates(monkeypatch):
    monkeypatch.setenv("RELIEFWEB_APPNAME", "fixture-only")
    good = {"fields": {"name": "Floods", "url": "https://reliefweb.int/disaster/a"}}
    body = {"data": ["junk", {"fields": {"name": 12345}}, {"fields": "text"}, good, good]}
    with _client(body) as client:
        out = ReliefWebFeed(client).poll()
    assert [a.title for a in out] == ["Floods"]


# --- platform-9: a server cannot switch a feed off for good -----------------

@pytest.mark.parametrize("value", [
    "999999999", "9" * 400, "Fri, 31 Dec 9999 23:59:59 GMT",
])
def test_retry_delay_has_a_ceiling(value):
    assert _retry_delay(value) == MAX_RETRY_AFTER_S == 3600.0


def test_gdelt_cooldown_after_a_huge_retry_after_is_bounded():
    with _client({}, status=429, headers={"Retry-After": "999999999"}) as client:
        feed = GdeltNewsFeed(client)
        with pytest.raises(FeedError, match="429"):
            feed.poll()
        assert 0 < feed.retry_after <= 3600.0


# --- platform-15: links and text from a provider are checked ----------------

@pytest.mark.parametrize("link", ["javascript:alert(document.cookie)", "data:text/html,<b>x</b>"])
@pytest.mark.parametrize("shape", ["plain", "object"])
def test_reliefweb_drops_links_that_are_not_http(monkeypatch, link, shape):
    monkeypatch.setenv("RELIEFWEB_APPNAME", "fixture-only")
    url = link if shape == "plain" else {"url": link}
    body = {"data": [{"fields": {"name": "Floods", "url": url}}]}
    with _client(body) as client:
        (advisory,) = ReliefWebFeed(client).poll()
    assert advisory.url is None


def test_reliefweb_keeps_a_normal_link(monkeypatch):
    monkeypatch.setenv("RELIEFWEB_APPNAME", "fixture-only")
    body = {"data": [{"fields": {"name": "Floods", "url": {"url": "https://reliefweb.int/d/1"}}}]}
    with _client(body) as client:
        (advisory,) = ReliefWebFeed(client).poll()
    assert advisory.url == "https://reliefweb.int/d/1"


def test_reliefweb_title_is_cut(monkeypatch):
    monkeypatch.setenv("RELIEFWEB_APPNAME", "fixture-only")
    body = {"data": [{"fields": {"name": "F" * 1_000_000}}]}
    with _client(body) as client:
        (advisory,) = ReliefWebFeed(client).poll()
    assert len(advisory.title) <= MAX_TITLE_CHARS


def test_seismic_title_and_place_are_cut_and_keep_the_context_marker():
    with _client({"features": [_quake(place="P" * 1_000_000)]}) as client:
        (advisory,) = SeismicFeed(client).poll()
    assert len(advisory.title) <= MAX_TITLE_CHARS
    assert "context only, not an incident" in advisory.title
    assert len(advisory.location.place) <= MAX_TITLE_CHARS


def test_gdacs_eonet_and_gdelt_titles_are_cut():
    with _client({"features": [_alert(country="C" * 1_000_000)]}) as client:
        (alert,) = GdacsFeed(client).poll()
    with _client({"events": [{"title": "E" * 1_000_000}]}) as client:
        (event,) = EonetFeed(client).poll()
    with _client({"articles": [{"title": "N" * 1_000_000, "url": "https://example.org/a"}]}) as client:
        (news,) = GdeltNewsFeed(client).poll()
    for advisory in (alert, event, news):
        assert len(advisory.title) <= MAX_TITLE_CHARS
