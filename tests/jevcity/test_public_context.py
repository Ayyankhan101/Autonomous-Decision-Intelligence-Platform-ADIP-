"""Key-free public context adapters and safe ingestion behavior."""
from datetime import UTC, datetime

import httpx
import pytest

from jevcity.feeds import FeedError, FeedManager
from jevcity.feeds.public_context import EonetFeed, FloodForecastFeed, GdeltNewsFeed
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
