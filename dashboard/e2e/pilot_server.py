from __future__ import annotations

import json
import os
from contextlib import nullcontext
from pathlib import Path

import httpx
import uvicorn

from jevcity.feeds import FeedManager, WeatherFeed
from jevcity.schemas import FeedMode, IncidentType, SeverityHint, Zone


def run() -> None:
    os.environ["JEVCITY_FEED_MODE"] = "mock"
    audit_path = os.environ.get("JEVCITY_TEST_AUDIT_PATH", ":memory:")
    os.environ["JEVCITY_AUDIT_PATH"] = ":memory:"
    os.environ["JEVCITY_RECOVER_SESSION"] = "0"
    os.environ["JEVCITY_READ_ONLY"] = "1"
    os.environ["JEVCITY_RATE_LIMIT"] = "0"
    live_feeds = os.environ.get("JEVCITY_STAGING_LIVE_FEEDS") == "1"
    os.environ.pop("ADIP_API_TOKEN", None)
    socket_path = os.environ.get("JEVCITY_TEST_PILOT_SOCKET")
    if live_feeds and (not socket_path or audit_path == ":memory:"):
        raise ValueError("Live staging requires a private backend socket and durable storage")
    if socket_path:
        token = Path(os.environ["JEVCITY_TEST_PILOT_TOKEN_FILE"]).read_text().strip()
        if not token:
            raise ValueError("Private staging requires a backend token")
        os.environ["ADIP_API_TOKEN"] = token
    test_osrm_port = os.environ.get("JEVCITY_TEST_OSRM_PORT")
    if test_osrm_port:
        os.environ["JEVCITY_OSRM_URL"] = f"http://127.0.0.1:{int(test_osrm_port)}"
    else:
        os.environ.pop("JEVCITY_OSRM_URL", None)
    from jevcity.api.app import build_engine, create_app

    os.environ["JEVCITY_AUDIT_PATH"] = audit_path
    os.environ["JEVCITY_RECOVER_SESSION"] = "1" if audit_path != ":memory:" else "0"
    if live_feeds:
        os.environ["JEVCITY_FEED_MODE"] = "live"
        uvicorn.run(create_app(), uds=socket_path, proxy_headers=False)
        return
    fixture_path = Path(__file__).resolve().parents[2] / "datasets/jevcity/feeds/open-meteo.json"
    observation = json.loads(fixture_path.read_text())
    observation["current"]["time"] = "2026-01-01T12:00"
    engine = build_engine(feed_mode=FeedMode.LIVE)
    app = create_app(engine)
    recovery = app.state.session_recovery
    recovered = recovery is not None and recovery.revision > 0
    transport = httpx.MockTransport(lambda request: httpx.Response(200, json=observation))
    with httpx.Client(transport=transport) as upstream:
        manager = FeedManager(
            [WeatherFeed(upstream)], engine.simulation, client=upstream,
            lock=engine.lock, process_pending=engine.process_pending,
        )
        if recovered:
            assert manager.poll_once() == (0, 0)
        else:
            with engine.lock, recovery.transaction() if recovery is not None else nullcontext():
                assert manager.poll_once() == (1, 0)
                assert manager.poll_once() == (0, 0)
                engine.simulation.inject_incident(
                    IncidentType.FIRE, Zone.NORTH, SeverityHint.SEVERE, multi_report=False,
                )
                engine.process_pending()
    if socket_path:
        uvicorn.run(app, uds=socket_path, proxy_headers=False)
    else:
        uvicorn.run(app, host="127.0.0.1", port=int(os.environ.get("JEVCITY_TEST_PILOT_PORT", "18352")))


if __name__ == "__main__":
    run()
