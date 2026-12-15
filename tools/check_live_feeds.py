from __future__ import annotations

import argparse
import base64
import http.client
import json
import time
from contextlib import closing
from datetime import UTC, datetime, timedelta
from pathlib import Path

PUBLIC_SOURCES = ("weather", "seismic", "gdacs")
SOURCE_NAMES = (*PUBLIC_SOURCES, "reliefweb")


def summarize(feed: dict, now: datetime) -> dict:
    last_success = feed.get("last_poll")
    if feed.get("detail") == "not_configured":
        status = "not_configured"
    elif feed["consecutive_failures"]:
        status = "failed"
    elif not last_success or not feed["ok"]:
        status = "pending"
    elif now - datetime.fromisoformat(last_success) > timedelta(minutes=10):
        status = "stale"
    else:
        status = "ok"
    return {
        "source": feed["name"],
        "status": status,
        "records_after_filter": feed["events_last_poll"] if status == "ok" else None,
        "last_success": last_success,
        "consecutive_failures": feed["consecutive_failures"],
    }


def passed(rows: list[dict]) -> bool:
    return {row["source"] for row in rows} >= set(PUBLIC_SOURCES) and all(row["status"] == "ok" or (
        row["source"] == "reliefweb" and row["status"] == "not_configured"
    ) for row in rows)


def probe(port: int, auth: str, timeout: float) -> dict:
    deadline = time.monotonic() + timeout
    while True:
        with closing(http.client.HTTPConnection("127.0.0.1", port, timeout=2)) as conn:
            conn.request("GET", "/api/feeds", headers={"Authorization": auth})
            response = conn.getresponse()
            if response.status != 200:
                raise RuntimeError(f"Authenticated feed status returned HTTP {response.status}")
            payload = json.load(response)
        if payload["mode"] != "live" or not payload["running"]:
            raise RuntimeError("Live feed polling is not active on this staging instance")
        now = datetime.now(UTC)
        sources = {feed["name"]: summarize(feed, now) for feed in payload["feeds"]}
        rows = [
            sources.get(name, {"source": name, "status": "missing"})
            for name in dict.fromkeys((*SOURCE_NAMES, *sources))
        ]
        if not any(row["status"] == "pending" for row in rows) or time.monotonic() >= deadline:
            return {"checked_at": now.isoformat(), "sources": rows, "passed": passed(rows)}
        time.sleep(1)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--state-dir", type=Path, default=Path.home() / ".local/state/adip-civic-live")
    parser.add_argument("--port", type=int, default=18359)
    parser.add_argument("--timeout", type=float, default=45)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    if not 0 <= args.timeout <= 60:
        parser.error("--timeout must be between 0 and 60 seconds")
    credentials = json.loads((args.state_dir / "browser-auth.json").read_text())
    encoded = base64.b64encode(f"{credentials['username']}:{credentials['password']}".encode()).decode()
    report = probe(args.port, f"Basic {encoded}", args.timeout)
    if args.output:
        with args.output.open("x") as output:
            json.dump(report, output, indent=2)
            output.write("\n")
    for row in report["sources"]:
        print(f"{row['source']}\t{row['status']}\t{row.get('records_after_filter')}")
    return 0 if report["passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
