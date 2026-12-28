"""GDACS alert feed (free, no API key). Flood + earthquake, orange/red only.

Every alert is context only (advisories, never incidents): a regional alert up to
MAX_DISTANCE_KM away is not a city incident report. Distance filter keeps only
alerts near Peshawar.
"""
from __future__ import annotations

import math
from datetime import datetime, timezone

from jevcity.schemas import FeedAdvisory

from .base import FeedError, advisory_location, clip, haversine_km, unique_advisories

URL = (
    "https://www.gdacs.org/gdacsapi/api/events/geteventlist/SEARCH"
    "?eventlist=FL;EQ&alertlevel=orange;red"
)
CENTER = (34.008, 71.578)
MAX_DISTANCE_KM = 300.0


def _source_time(props: dict) -> datetime | None:
    value = props.get("fromdate") or props.get("fromDate")
    if not value:
        return None
    try:
        observed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except ValueError:
        return None
    return observed if observed.tzinfo else observed.replace(tzinfo=timezone.utc)


class GdacsFeed:
    name = "gdacs"

    def __init__(self, client) -> None:
        self._client = client
        self.advisories: list[FeedAdvisory] = []

    def poll(self) -> list[FeedAdvisory]:
        try:
            resp = self._client.get(URL)
            resp.raise_for_status()
            payload = resp.json()
        except Exception as exc:
            raise FeedError(f"gdacs: {exc}") from exc
        if not isinstance(payload, dict) or not isinstance(payload.get("features"), list):
            raise FeedError("gdacs: invalid feature collection")
        advisories: list[FeedAdvisory] = []
        for feat in payload["features"]:
            try:
                advisory = self._record(feat)
            except (ValueError, TypeError, AttributeError, OverflowError, OSError):
                continue  # one malformed record never fails the poll
            if advisory is not None:
                advisories.append(advisory)
        advisories = unique_advisories(advisories)
        self.advisories = advisories
        return advisories

    def _record(self, feat: dict) -> FeedAdvisory | None:
        raw = feat.get("properties") or {}
        props = dict(raw)
        props["eventType"] = raw.get("eventType") or raw.get("eventtype")
        props["alertLevel"] = raw.get("alertLevel") or raw.get("alertlevel")
        props["alertId"] = raw.get("alertId") or raw.get("alertid")
        if props.get("eventType") not in ("FL", "EQ") or str(props.get("alertLevel", "")).lower() not in ("orange", "red"):
            return None
        # The search also returns events that ended months ago. They are no alert now.
        if str(raw.get("iscurrent", "true")).lower() == "false":
            return None
        if not (props.get("alertId") or props.get("eventid") or props.get("eventId")):
            return None
        geom = feat.get("geometry") or {}
        coords = geom.get("coordinates") or []
        if len(coords) < 2:
            return None
        lon, lat = float(coords[0]), float(coords[1])
        # NaN compares false with every bound, so it would pass the distance filter.
        if not (math.isfinite(lon) and math.isfinite(lat)):
            return None
        dist = haversine_km(CENTER[0], CENTER[1], lat, lon)
        if dist > MAX_DISTANCE_KM:
            return None
        return self._to_advisory(props, dist, lat, lon)

    def _to_advisory(self, props: dict, dist_km: float, lat: float, lon: float) -> FeedAdvisory:
        kind = "flood" if props["eventType"] == "FL" else "earthquake"
        return FeedAdvisory(
            title=clip(
                f"{str(props['alertLevel']).capitalize()} {kind} alert, "
                f"{dist_km:.0f}km from Peshawar (context only, not an incident) "
                f"({props.get('country') or 'PK'})"
            ),
            published=_source_time(props),
            location=advisory_location(lat, lon, props.get("country")),
        )
