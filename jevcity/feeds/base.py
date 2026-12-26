"""Live environmental feed manager (workstream B1).

Each feed is a poller hitting a free, no-key public API on a daemon thread.
Feeds append `EventEnvelope`s into `SimulationState.append_replay`; the engine's
`process_pending()` then decides on them exactly as it does simulated events.
Circuit-breaker mirrors the laya adapter: after N consecutive failures a feed is
held open for a probe period so a dead upstream cannot spin the daemon.
"""
from __future__ import annotations

import math
import random
import threading
import time
from contextlib import AbstractContextManager, nullcontext
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from collections.abc import Callable
from typing import Protocol

import httpx

from jevcity.geo import haversine_km as haversine_km  # re-exported for the feed pollers
from jevcity.schemas import EventEnvelope, FeedAdvisory, FeedLocation, FeedStatus

CIRCUIT_BREAKER_THRESHOLD = 3
PROBE_INTERVAL_S = 300.0
# Provider text is untrusted: no record may grow the API answer without limit.
MAX_TITLE_CHARS = 300


def clip(text: str, limit: int = MAX_TITLE_CHARS) -> str:
    """Cut provider text to at most `limit` characters."""
    return text if len(text) <= limit else text[: limit - 1].rstrip() + "…"


def unique_advisories(items: list[FeedAdvisory]) -> list[FeedAdvisory]:
    """Drop records that repeat an earlier one, keeping the first and the order."""
    seen: set[str] = set()
    out: list[FeedAdvisory] = []
    for item in items:
        key = item.model_dump_json()
        if key not in seen:
            seen.add(key)
            out.append(item)
    return out


def advisory_location(lat: object, lon: object, place: object) -> FeedLocation | None:
    """A location built only from what the source record carries: finite in-range
    coordinates and/or a non-empty place name. Anything else is dropped, not repaired,
    so one malformed record can never fail a whole poll or smuggle in a guess."""
    coords_ok = (
        all(isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)
            for v in (lat, lon))
        and -90 <= lat <= 90  # type: ignore[operator]
        and -180 <= lon <= 180  # type: ignore[operator]
    )
    name = place.strip() if isinstance(place, str) and place.strip() else None
    if not coords_ok and name is None:
        return None
    return FeedLocation(
        lat=lat if coords_ok else None,  # type: ignore[arg-type]
        lon=lon if coords_ok else None,  # type: ignore[arg-type]
        place=clip(name) if name is not None else None,
    )


class FeedError(RuntimeError):
    """Raised by a poller when the upstream call fails or returns bad data."""


class FeedPoller(Protocol):
    name: str

    def poll(self) -> list[EventEnvelope] | list[FeedAdvisory]:
        """Return zero or more events. Raise FeedError on upstream failure."""
        ...


@dataclass
class FeedHealth:
    name: str
    ok: bool = False
    last_poll: datetime | None = None
    consecutive_failures: int = 0
    events_last_poll: int = 0
    total_events: int = 0
    detail: str | None = None
    _held_until: float = field(default=0.0, repr=False)

    def held_open(self) -> bool:
        return time.monotonic() < self._held_until

    def record_success(self, event_count: int, when: datetime) -> None:
        self.ok = True
        self.last_poll = when
        self.consecutive_failures = 0
        self.events_last_poll = event_count
        self.total_events += event_count
        self.detail = None
        self._held_until = 0.0

    def record_failure(self, detail: str) -> None:
        self.ok = False
        self.consecutive_failures += 1
        self.detail = detail
        self.events_last_poll = 0
        if self.consecutive_failures >= CIRCUIT_BREAKER_THRESHOLD:
            self._held_until = time.monotonic() + PROBE_INTERVAL_S

    def snapshot(self) -> FeedStatus:
        return FeedStatus(
            name=self.name,
            ok=self.ok,
            last_poll=self.last_poll,
            consecutive_failures=self.consecutive_failures,
            events_last_poll=self.events_last_poll,
            total_events=self.total_events,
            detail=self.detail,
        )


class FeedManager:
    """Daemon thread cycling every feed, jittered. Owns health per feed."""

    def __init__(
        self,
        pollers: list[FeedPoller],
        target,
        cycle_seconds: float = 30.0,
        client: httpx.Client | None = None,
        lock: AbstractContextManager | None = None,
        process_pending: Callable[[], object] | None = None,
    ) -> None:
        self.pollers = pollers
        self.target = target
        # held only while appending to `target`: the daemon thread must not mutate the
        # simulation while an API handler is mid-decision (network I/O stays outside it)
        self._target_lock = lock or nullcontext()
        self._process_pending = process_pending
        self.cycle_seconds = cycle_seconds
        self._client = client or httpx.Client(timeout=10.0)
        self._health: dict[str, FeedHealth] = {
            p.name: FeedHealth(name=p.name) for p in pollers
        }
        self._advisories: dict[str, list[FeedAdvisory]] = {}
        self._snapshot_lock = threading.Lock()
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self._lock = threading.Lock()

    def start(self) -> None:
        if self._thread is not None and self._thread.is_alive():
            return
        self._stop.clear()
        self._thread = threading.Thread(
            target=self._run, daemon=True, name="feed-manager"
        )
        self._thread.start()

    @property
    def running(self) -> bool:
        """True only while the daemon thread is alive (not merely constructed)."""
        return self._thread is not None and self._thread.is_alive()

    def stop(self) -> None:
        self._stop.set()
        if self._thread is not None:
            self._thread.join(timeout=5.0)
            self._thread = None

    def close(self) -> None:
        """Stop the daemon and release the HTTP client (app shutdown)."""
        self.stop()
        self._client.close()

    def poll_once(self) -> tuple[int, int]:
        """Run one cycle synchronously. Returns (events_ingested, feed_errors)."""
        with self._lock:
            return self._poll_locked()

    def _poll_locked(self) -> tuple[int, int]:
        ingested = 0
        errors = 0
        for poller in self.pollers:
            health = self._health[poller.name]
            if health.held_open():
                continue
            try:
                # A skipped refresh changes neither last success nor the failure count.
                if getattr(poller, "retry_after", 0) > 0:
                    continue
                events = poller.poll()
            except Exception as exc:  # noqa: BLE001 — one dead feed must not kill the cycle
                with self._snapshot_lock:
                    health.record_failure(str(exc))
                errors += 1
                continue
            with self._snapshot_lock:
                health.record_success(len(events), datetime.now(timezone.utc))
                self._advisories[poller.name] = list(getattr(poller, "advisories", []))
            for event in events:
                if isinstance(event, FeedAdvisory):
                    continue  # Advisory context is not an incident.
                try:
                    if not isinstance(event, EventEnvelope):
                        raise TypeError("unexpected feed record")
                    with self._target_lock:
                        if any(row.get("event_id") == event.event_id for row in self.target.raw_events):
                            continue
                        self.target.append_replay(event)
                        ingested += 1
                        if self._process_pending is not None:
                            self._process_pending()
                except Exception:  # noqa: BLE001 — isolate ingestion or decision errors
                    with self._snapshot_lock:
                        health.record_failure(f"ingestion failed: {getattr(event, 'event_id', 'unknown')}")
                    errors += 1
        return ingested, errors

    def snapshots(self) -> list[FeedStatus]:
        return [self._health[p.name].snapshot() for p in self.pollers]

    def context_snapshot(self) -> tuple[list[FeedStatus], list[FeedAdvisory]]:
        """Pair cached context with the matching poll status without waiting for HTTP."""
        with self._snapshot_lock:
            statuses = self.snapshots()
            now = datetime.now(timezone.utc)
            advisories = []
            for status in statuses:
                if status.last_poll is None or (not status.ok and status.name != "gdelt"):
                    continue
                # Allow one missed cycle or jitter before expiring a successful poll.
                stale_at = status.last_poll + timedelta(seconds=2 * self.cycle_seconds)
                advisories.extend(
                    item.model_copy(update={
                        "source": status.name,
                        "retrieved_at": status.last_poll,
                        "stale_at": stale_at,
                        "stale": not status.ok or now >= stale_at,
                    })
                    for item in self._advisories.get(status.name, [])
                )
        return statuses, advisories

    def health(self, name: str) -> FeedHealth | None:
        return self._health.get(name)

    def _run(self) -> None:
        while not self._stop.is_set():
            self.poll_once()
            jitter = random.uniform(0.8, 1.2)
            self._stop.wait(self.cycle_seconds * jitter)
