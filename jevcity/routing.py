"""Optional OSRM road routing, shared by unit selection and route previews.

Configured by ``JEVCITY_OSRM_URL``; unset means no network calls. When set, unit
and incident coordinates are sent to that provider. Times are free-flow estimates
from map data: they do not include live traffic.
"""
from __future__ import annotations

import math
import os
import threading
import time
from collections.abc import Sequence

import httpx

from jevcity.decision_engine.guardrail.allocate import TravelEstimate

# Match the legacy map's illustrative mock marker positions. Never use these
# coordinates as live telemetry or invent positions for missing live data.
CENTROIDS = {
    "central": (34.007, 71.575),
    "north": (34.036, 71.565),
    "south": (33.979, 71.565),
    "east": (34.01, 71.64),
    "west": (34.015, 71.495),
}
UNIT_SPREAD = 0.006
INCIDENT_SPREAD = 0.008

# Decisions are made under the engine lock, so a slow router must not stall them.
# TIMEOUT_S is the total time for one call (connect, headers and body together), not the
# time between two reads: a router that sends one byte at a time must not hold the lock.
TIMEOUT_S = 1.0
MAX_BODY_BYTES = 1_000_000
RETRY_AFTER_S = 30.0
_CACHE_LIMIT = 4096
_UNAVAILABLE = "Road routing provider unavailable or invalid response."
_OFF_MAP = "The router could not match a unit or the incident to a road."

Point = tuple[float, float]


class _OffMap(Exception):
    """A position lies too far from any road in the router's map."""


class RouterOverrun(httpx.TransportError):
    """The router's answer took longer or grew larger than a call may use."""


# A call that has run out of time is abandoned, not killed, so the slots are limited: a router
# that keeps answering slowly can leave at most this many unfinished calls behind.
_SLOTS = threading.BoundedSemaphore(16)


def _fetch(url: str, params: dict, deadline_s: float, max_bytes: int) -> httpx.Response:
    deadline = time.monotonic() + deadline_s
    with httpx.stream(
        "GET", url, params=params, timeout=deadline_s, follow_redirects=False,
        headers={"Accept-Encoding": "identity"},
    ) as response:
        declared = response.headers.get("content-length", "")
        if declared.isdigit() and int(declared) > max_bytes:
            raise RouterOverrun(f"router answer larger than {max_bytes} bytes")
        body = bytearray()
        for chunk in response.iter_raw():  # raw: never decompress what a router sends
            body += chunk
            if len(body) > max_bytes:
                raise RouterOverrun(f"router answer larger than {max_bytes} bytes")
            if time.monotonic() > deadline:
                raise RouterOverrun(f"router answer slower than {deadline_s} s")
        headers = {"content-type": response.headers.get("content-type", "application/json")}
        return httpx.Response(response.status_code, headers=headers, content=bytes(body),
                              request=response.request)


def road_get(
    url: str, *, params: dict, deadline_s: float = TIMEOUT_S, max_bytes: int = MAX_BODY_BYTES,
) -> httpx.Response:
    """GET a road service with one total deadline and one size limit.

    Raises `RouterOverrun` (an `httpx.TransportError`) when either is exceeded. The deadline
    also covers a router that sends its headers a byte at a time, because the request runs on
    a helper thread that this call stops waiting for. Limit: such a helper is abandoned, not
    stopped, and a router that keeps dripping its headers keeps it alive until it stops (the
    HTTP parser caps the headers at 16 KiB). At most 16 helpers can exist at once."""
    slots = _SLOTS
    if not slots.acquire(blocking=False):
        raise RouterOverrun("earlier router calls are still unfinished")
    box: dict[str, object] = {}

    def work() -> None:
        try:
            box["response"] = _fetch(url, params, deadline_s, max_bytes)
        except BaseException as exc:  # noqa: BLE001 — handed back to the caller below
            box["error"] = exc
        finally:
            slots.release()

    thread = threading.Thread(target=work, daemon=True, name="road-get")
    thread.start()
    thread.join(deadline_s)
    if thread.is_alive():
        raise RouterOverrun(f"no complete router answer within {deadline_s} s")
    if "error" in box:
        raise box["error"]  # type: ignore[misc]
    return box["response"]  # type: ignore[return-value]


def osrm_url() -> str:
    return os.environ.get("JEVCITY_OSRM_URL", "").strip().rstrip("/")


def point(record, mock: bool, spread: float, identifier: str) -> Point | None:
    """(lon, lat) of a unit or incident; mock mode fills gaps with marker positions."""
    if record.lat is not None and record.lon is not None:
        return (record.lon, record.lat)
    if not mock:
        return None
    lat, lon = CENTROIDS[record.zone.value]
    h = 0
    encoded = identifier.encode("utf-16-le", errors="surrogatepass")
    for i in range(0, len(encoded), 2):
        h = (h * 31 + int.from_bytes(encoded[i:i + 2], "little")) & 0xffffffff
    dx = ((h & 0xffff) / 65535 - 0.5) * 2 * spread
    dy = (((h >> 16) & 0xffff) / 65535 - 0.5) * 2 * spread
    return (lon + dx, lat + dy)


def _table(base: str, starts: list[Point], end: Point) -> list[float | None] | None:
    """Road seconds from each start to the end; None if the reply cannot be trusted."""
    coords = ";".join(f"{lon},{lat}" for lon, lat in [*starts, end])
    response = road_get(
        f"{base}/table/v1/driving/{coords}",
        params={
            "sources": ";".join(str(i) for i in range(len(starts))),
            "destinations": str(len(starts)),
            "annotations": "duration",
            "radiuses": ";".join(["1000"] * (len(starts) + 1)),
        },
        deadline_s=TIMEOUT_S,
        max_bytes=MAX_BODY_BYTES,
    )
    if response.status_code == 400 and response.json().get("code") == "NoSegment":
        raise _OffMap
    response.raise_for_status()
    payload = response.json()
    if not isinstance(payload, dict) or payload.get("code") != "Ok":
        return None
    rows = payload.get("durations")
    if not isinstance(rows, list) or len(rows) != len(starts):
        return None
    seconds = []
    for row in rows:
        if not isinstance(row, list) or len(row) != 1:
            return None
        value = row[0]
        if value is not None and (
            isinstance(value, bool)
            or not isinstance(value, (int, float))
            or not math.isfinite(value)
            or value < 0
        ):
            return None
        seconds.append(value)
    return seconds


class RoadTimeEstimator:
    """Estimated road seconds from units to an incident.

    Answers are cached per trip, so re-deciding an incident (what-if, policy
    switch) ranks on the same numbers. A router that fails in any way (no answer in time,
    an answer that is too large, an error status, a reply that cannot be trusted) is left
    alone for a while instead of delaying every decision. A position that is merely off the
    road map is not a failure of the router.
    """

    def __init__(self, *, mock: bool) -> None:
        self.mock = mock
        self._cache: dict[tuple[str, Point, Point], float | None] = {}
        self._retry_at = 0.0

    def cooling_down(self) -> bool:
        """True while the router is being left alone after a failure."""
        return time.monotonic() < self._retry_at

    def mark_failed(self) -> None:
        self._retry_at = time.monotonic() + RETRY_AFTER_S

    def __call__(self, units: Sequence, incident) -> TravelEstimate:
        source = "simulation" if self.mock else "station_and_report"

        def fallback(reason: str) -> TravelEstimate:
            return TravelEstimate({}, source, reason)

        base = osrm_url()
        if not base:
            return fallback("Road routing is not configured.")
        end = point(incident, self.mock, INCIDENT_SPREAD, incident.incident_id)
        if end is None:
            return fallback("The incident has no coordinates.")
        starts = {}
        for unit in units:
            start = point(unit, self.mock, UNIT_SPREAD, unit.resource_id)
            if start is not None:
                starts[unit.resource_id] = start
        if not starts:
            return fallback("No available unit has coordinates.")

        if len(self._cache) > _CACHE_LIMIT:
            self._cache.clear()
        missing = list(dict.fromkeys(
            s for s in starts.values() if (base, s, end) not in self._cache
        ))
        if missing:
            if self.cooling_down():
                return fallback(_UNAVAILABLE)
            try:
                seconds = _table(base, missing, end)
            except _OffMap:
                return fallback(_OFF_MAP)
            except (httpx.HTTPError, httpx.InvalidURL, ValueError, AttributeError):
                seconds = None
            if seconds is None:
                self.mark_failed()
                return fallback(_UNAVAILABLE)
            for start, value in zip(missing, seconds, strict=True):
                self._cache[(base, start, end)] = value

        known = {
            rid: value
            for rid, start in starts.items()
            if (value := self._cache[(base, start, end)]) is not None
        }
        if not known:
            return fallback("The router found no connected road route.")
        return TravelEstimate(known, source)
