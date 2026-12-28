"""Key-free public context adapters and safe ingestion behavior."""
from datetime import UTC, datetime

import httpx
import pytest

from jevcity.feeds import FeedError, FeedManager
from jevcity.feeds.public_context import AirQualityFeed, EonetFeed, FloodForecastFeed, GdeltNewsFeed
from jevcity.simulation.state import SimulationState


@pytest.mark.parametrize(("cls", "payload", "count"), [
    (EonetFeed, {"events": [{"title": "Regional hazard", "link": "https://eonet.gsfc.nasa.gov/api/v3/events/EONET_1",
                             "geometry": [{"date": "2026-12-14T01:00:00Z"}]}]}, 1),
    (GdeltNewsFeed, {"articles": [
        {"title": "Accident report", "url": "https://example.org/report", "seendate": "20261214T120000Z"},
        {"title": "Duplicate", "url": "https://example.org/report"},
        {"title": "Invalid URL", "url": "javascript:alert(1)"}]}, 1),
    (FloodForecastFeed, {"daily": {"time": ["2026-12-14", "2026-12-15"], "river_discharge": [12.0, 13.0]}}, 2),
])
def test_context_adapters_do_not_create_incidents(cls, payload, count):
    sim = SimulationState()
    with httpx.Client(transport=httpx.MockTransport(lambda req: httpx.Response(200, json=payload))) as client:
        feed = cls(client)
        mgr = FeedManager([feed], sim, client=client)
        assert mgr.poll_once() == (0, 0)
        assert mgr.health(feed.name).ok
        assert len(feed.advisories) == count
        assert not sim.raw_events
        if cls is GdeltNewsFeed:
            assert feed.advisories[0].published == datetime(2026, 12, 14, 12, tzinfo=UTC)
            assert "Unverified" in feed.advisories[0].title


@pytest.mark.parametrize("cls", [EonetFeed, FloodForecastFeed, GdeltNewsFeed])
def test_context_adapters_reject_error_payload(cls):
    with httpx.Client(transport=httpx.MockTransport(lambda req: httpx.Response(200, json={"error": "bad"}))) as client:
        with pytest.raises(FeedError):
            cls(client).poll()


@pytest.mark.parametrize(("cls", "payload"), [(EonetFeed, {"events": []}), (GdeltNewsFeed, {"articles": []})])
def test_quiet_context_feed_is_healthy(cls, payload):
    with httpx.Client(transport=httpx.MockTransport(lambda req: httpx.Response(200, json=payload))) as client:
        assert cls(client).poll() == []


@pytest.mark.parametrize(("value", "delay"), [
    ("2", 5), ("bad", 5), ("12", 12), ("Thu, 01 Jan 1970 00:00:20 GMT", 20),
])
def test_gdelt_cooldown_preserves_last_success(monkeypatch, value, delay):
    now = 100
    monkeypatch.setattr("jevcity.feeds.public_context.monotonic", lambda: now)
    monkeypatch.setattr("jevcity.feeds.public_context.time", lambda: 0)
    replies = iter([
        httpx.Response(200, json={"articles": [{"title": "News", "url": "https://example.org"}]}),
        httpx.Response(429, headers={"Retry-After": value}),
        httpx.Response(200, json={"articles": []}),
    ])
    with httpx.Client(transport=httpx.MockTransport(lambda req: next(replies))) as client:
        feed = GdeltNewsFeed(client)
        manager = FeedManager([feed], SimulationState(), client=client)
        assert manager.poll_once() == (0, 0)
        last = manager.health(feed.name).last_poll
        assert last and len(feed.advisories) == 1
        now += 4
        assert manager.poll_once() == (0, 0)
        assert manager.health(feed.name).ok
        assert manager.health(feed.name).last_poll == last
        with pytest.raises(FeedError, match="cooldown"):
            feed.poll()
        now += 1
        assert manager.poll_once() == (0, 1)
        assert feed.retry_after == delay
        now += delay - 1
        for _ in range(5):
            assert manager.poll_once() == (0, 0)
        assert manager.health(feed.name).consecutive_failures == 1
        assert not manager.health(feed.name).ok
        assert manager.health(feed.name).last_poll == last
        assert len(feed.advisories) == 1
        now += 1
        assert manager.poll_once() == (0, 0)
        assert manager.health(feed.name).ok and not feed.advisories


@pytest.mark.parametrize(("delay", "statuses", "payload", "exit_code", "status"), [
    ("5", [429, 200], {"articles": []}, 0, "ok"),
    ("5", [429, 200], {"error": "invalid"}, 1, "failed"),
    # A GDELT rate limit on every attempt is recorded, not treated as a provider fault.
    ("5", [429, 429], {}, 0, "rate_limited"),
    ("31", [429], {}, 0, "rate_limited"),
    # Anything else still fails the probe, including a 429 followed by a real error.
    ("5", [503], {}, 1, "failed"),
    ("5", [429, 503], {}, 1, "failed"),
])
def test_gdelt_live_probe(monkeypatch, tmp_path, delay, statuses, payload, exit_code, status):
    import json
    from tools import check_live_feeds as probe

    now = 100
    requests = []

    def respond(request):
        requests.append(now)
        return httpx.Response(statuses[len(requests) - 1], headers={"Retry-After": delay}, json=payload)

    def advance(seconds):
        nonlocal now
        now += seconds

    client = httpx.Client(transport=httpx.MockTransport(respond))
    monkeypatch.chdir(tmp_path)
    monkeypatch.setattr(probe, "FEED_CLASSES", (GdeltNewsFeed,))
    monkeypatch.setattr(probe.httpx, "Client", lambda **kwargs: client)
    monkeypatch.setattr(probe, "sleep", advance)
    monkeypatch.setattr("jevcity.feeds.public_context.monotonic", lambda: now)
    assert probe.main() == exit_code
    row = json.loads((tmp_path / "live-feed-report.json").read_text())["sources"][0]
    assert row["http_statuses"] == statuses
    assert row["status"] == status
    assert requests == [100, 105][:len(statuses)]


def test_gdelt_repeated_limits_back_off_and_reset(monkeypatch):
    now = 100
    monkeypatch.setattr("jevcity.feeds.public_context.monotonic", lambda: now)
    statuses = iter([429] * 6 + [200, 429])
    with httpx.Client(transport=httpx.MockTransport(
        lambda req: httpx.Response(next(statuses), json={"articles": []})
    )) as client:
        feed = GdeltNewsFeed(client)
        for delay in (5, 10, 20, 40, 60, 60):
            with pytest.raises(FeedError, match="429"):
                feed.poll()
            assert feed.retry_after == delay
            now += delay
        assert feed.poll() == []
        now += 5
        with pytest.raises(FeedError, match="429"):
            feed.poll()
        assert feed.retry_after == 5


def _air(**current):
    body = {"us_aqi": 167, "pm2_5": 88.9, "pm10": 91.5, **current}
    client = httpx.Client(transport=httpx.MockTransport(lambda _: httpx.Response(200, json={"current": body})))
    return AirQualityFeed(client)


def test_air_quality_is_a_reading_and_never_a_report():
    feed = _air()
    assert feed.poll() == []
    assert feed.advisories == []
    assert feed.last_snapshot == {"us_aqi": 167, "pm2_5": 88.9, "pm10": 91.5, "summary": "unhealthy"}


@pytest.mark.parametrize("aqi,summary", [
    (0, "good"), (50, "good"), (51, "moderate"), (100, "moderate"), (101, "unhealthy_for_sensitive_groups"),
    (150, "unhealthy_for_sensitive_groups"), (151, "unhealthy"), (200, "unhealthy"), (201, "very_unhealthy"),
    (300, "very_unhealthy"), (301, "hazardous"), (720, "hazardous"),
])
def test_air_quality_uses_the_limits_of_the_us_index(aqi, summary):
    feed = _air(us_aqi=aqi)
    feed.poll()
    assert feed.last_snapshot["summary"] == summary


@pytest.mark.parametrize("bad", [{"us_aqi": None}, {"us_aqi": True}, {"us_aqi": -1}, {"us_aqi": "167"}, {"pm2_5": None}])
def test_air_quality_refuses_a_value_that_is_not_a_reading(bad):
    with pytest.raises(FeedError):
        _air(**bad).poll()


def test_flood_forecast_keeps_its_numbers():
    payload = {"daily": {"time": ["2026-12-28", "2026-12-29"], "river_discharge": [120.34, None]}}
    client = httpx.Client(transport=httpx.MockTransport(lambda _: httpx.Response(200, json=payload)))
    feed = FloodForecastFeed(client)
    feed.poll()
    assert feed.last_snapshot == [{"day": "2026-12-28", "discharge_m3s": 120.34}]
