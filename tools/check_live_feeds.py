"""Opt-in, real HTTP probe of JevCity adapters. Never substitutes fixtures."""
from __future__ import annotations

import json
import os
from time import sleep
from datetime import UTC, datetime
from pathlib import Path

import httpx

from jevcity.feeds import FeedError, GdacsFeed, ReliefWebFeed, SeismicFeed, WeatherFeed
from jevcity.feeds.public_context import AirQualityFeed, EonetFeed, FloodForecastFeed, GdeltNewsFeed


FEED_CLASSES = (WeatherFeed, AirQualityFeed, SeismicFeed, GdacsFeed, EonetFeed, GdeltNewsFeed, FloodForecastFeed, ReliefWebFeed)


def main() -> int:
    report = {"checked_at": datetime.now(UTC).isoformat(), "sources": []}
    failed = False
    with httpx.Client(timeout=15.0) as client:
        for feed_class in FEED_CLASSES:
            feed = feed_class(client)
            row = {"source": feed.name}
            report["sources"].append(row)
            if feed.name == "reliefweb" and not os.environ.get("RELIEFWEB_APPNAME", "").strip():
                row["status"] = "not_configured"
                row["detail"] = "Requires an approved RELIEFWEB_APPNAME"
                continue
            responses = []

            def observe(response: httpx.Response) -> None:
                responses.append(response.status_code)
                if 200 <= response.status_code < 300:
                    response.read()
                    payload = response.json()
                    if isinstance(payload, dict):
                        if isinstance(payload.get("features"), list):
                            row["upstream_records"] = len(payload["features"])
                        elif isinstance(payload.get("data"), list):
                            row["upstream_records"] = len(payload["data"])
                        elif isinstance(payload.get("events"), list):
                            row["upstream_records"] = len(payload["events"])
                        elif isinstance(payload.get("articles"), list):
                            row["upstream_records"] = len(payload["articles"])
                        elif isinstance(payload.get("daily"), dict):
                            row["upstream_records"] = len(payload["daily"].get("time", []))
                        elif isinstance(payload.get("current"), dict):
                            row["upstream_records"] = 1

            client.event_hooks["response"] = [observe]
            try:
                try:
                    records = feed.poll()
                except FeedError:
                    if not isinstance(feed, GdeltNewsFeed) or responses != [429]:
                        raise
                    delay = feed.retry_after
                    if delay > 30:
                        raise
                    sleep(delay)
                    records = feed.poll()
                row["status"] = "ok"
                row["records_after_filter"] = len(records)
                if isinstance(feed, WeatherFeed):
                    row["weather_snapshot"] = feed.last_snapshot
                if isinstance(feed, AirQualityFeed):
                    row["air_quality"] = feed.last_snapshot
                if not responses or not 200 <= responses[-1] < 300:
                    raise RuntimeError("No successful upstream HTTP response")
            except Exception as exc:
                if (
                    isinstance(feed, GdeltNewsFeed)
                    and isinstance(exc, FeedError)
                    and responses
                    and all(code == 429 for code in responses)
                ):
                    # GDELT's free tier limits shared runner addresses. Every attempt was
                    # refused with 429, so there is nothing to judge: record it, do not fail.
                    row["status"] = "rate_limited"
                    row["detail"] = "GDELT answered HTTP 429 on every attempt; not verified"
                else:
                    row["status"] = "failed"
                    # Do not expose configured appname or URL parameters in logs.
                    row["error_type"] = type(exc).__name__
                    failed = True
            row["http_statuses"] = responses
    output = json.dumps(report, indent=2)
    Path("live-feed-report.json").write_text(output + "\n", encoding="utf-8")
    print(output)
    return int(failed)


if __name__ == "__main__":
    raise SystemExit(main())
