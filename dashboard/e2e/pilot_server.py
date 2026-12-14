from __future__ import annotations

import json
import os
from pathlib import Path

import httpx
import uvicorn

from jevcity.api.app import build_engine, create_app
from jevcity.feeds import FeedManager, WeatherFeed
from jevcity.schemas import FeedMode, IncidentType, SeverityHint, Zone


def run() -> None:
    os.environ["JEVCITY_FEED_MODE"] = "mock"
    os.environ["JEVCITY_AUDIT_PATH"] = ":memory:"
    os.environ["JEVCITY_READ_ONLY"] = "1"
    os.environ["JEVCITY_RATE_LIMIT"] = "0"
    os.environ.pop("ADIP_API_TOKEN", None)
    test_osrm_port = os.environ.get("JEVCITY_TEST_OSRM_PORT")
    if test_osrm_port:
        os.environ["JEVCITY_OSRM_URL"] = f"http://127.0.0.1:{int(test_osrm_port)}"
    else:
        os.environ.pop("JEVCITY_OSRM_URL", None)
    fixture_path = Path(__file__).resolve().parents[2] / "datasets/jevcity/feeds/open-meteo.json"
    observation = json.loads(fixture_path.read_text())
    observation["current"]["time"] = "2026-01-01T12:00"
    engine = build_engine(feed_mode=FeedMode.LIVE)
    transport = httpx.MockTransport(lambda request: httpx.Response(200, json=observation))
    with httpx.Client(transport=transport) as upstream:
        manager = FeedManager(
            [WeatherFeed(upstream)], engine.simulation, client=upstream,
            lock=engine.lock, process_pending=engine.process_pending,
        )
        assert manager.poll_once() == (1, 0)
        assert manager.poll_once() == (0, 0)
    engine.simulation.inject_incident(
        IncidentType.FIRE, Zone.NORTH, SeverityHint.SEVERE, multi_report=False,
    )
    engine.process_pending()
    uvicorn.run(create_app(engine), host="127.0.0.1", port=18352)


if __name__ == "__main__":
    run()
