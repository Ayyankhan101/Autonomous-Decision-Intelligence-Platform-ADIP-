"""USGS seismic feed (free, no API key). Peshawar bbox + M>=4.0 filter.

Context only. IncidentType has no earthquake value, and filing a quake under another
type gets response units assigned to it, so quakes are advisories and never incidents.
"""
from __future__ import annotations

import math
from datetime import datetime, timezone

from jevcity.schemas import FeedAdvisory

from .base import FeedError, advisory_location, clip, haversine_km, unique_advisories
from .public_context import _url

URL = "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_day.geojson"

BBOX = {"lat_min": 33.0, "lat_max": 35.5, "lon_min": 70.5, "lon_max": 72.5}
MIN_MAGNITUDE = 4.0
CENTER = (34.008, 71.578)


class SeismicFeed:
    name = "seismic"

    def __init__(self, client) -> None:
        self._client = client
        self.advisories: list[FeedAdvisory] = []

    def poll(self) -> list[FeedAdvisory]:
        try:
            resp = self._client.get(URL)
            resp.raise_for_status()
            payload = resp.json()
        except Exception as exc:
            raise FeedError(f"usgs: {exc}") from exc
        if not isinstance(payload, dict) or not isinstance(payload.get("features"), list):
            raise FeedError("usgs: invalid feature collection")
        out: list[FeedAdvisory] = []
        for feat in payload["features"]:
            try:
                advisory = self._record(feat)
            except (ValueError, TypeError, AttributeError, OverflowError, OSError):
                continue  # one malformed record never fails the poll
            if advisory is not None:
                out.append(advisory)
        out = unique_advisories(out)
        self.advisories = out
        return out

    def _record(self, feat: dict) -> FeedAdvisory | None:
        props = feat.get("properties") or {}
        geom = feat.get("geometry") or {}
        mag = props.get("mag")
        coords = geom.get("coordinates") or []
        if mag is None or len(coords) < 2:
            return None
        lat, lon, mag = float(coords[1]), float(coords[0]), float(mag)
        # NaN compares false with every bound, so it would pass the filters below.
        if not all(math.isfinite(v) for v in (lat, lon, mag)):
            return None
        if not (BBOX["lat_min"] <= lat <= BBOX["lat_max"]
                and BBOX["lon_min"] <= lon <= BBOX["lon_max"]):
            return None
        if mag < MIN_MAGNITUDE:
            return None
        return self._to_advisory(props, lat, lon, mag)

    def _to_advisory(
        self, props: dict, lat: float, lon: float, mag: float
    ) -> FeedAdvisory:
        dist_km = haversine_km(CENTER[0], CENTER[1], lat, lon)
        place = props.get("place") or "unknown"
        when_ms = props.get("time")
        try:
            published = (
                datetime.fromtimestamp(when_ms / 1000, tz=timezone.utc)
                if isinstance(when_ms, (int, float))
                else None
            )
        except (ValueError, OverflowError, OSError):
            published = None  # an impossible time drops the date, not the quake
        return FeedAdvisory(
            title=clip(
                f"M{mag:.1f} earthquake {dist_km:.0f}km from Peshawar "
                f"(context only, not an incident): {place}"
            ),
            url=_url(props.get("url")),
            published=published,
            location=advisory_location(lat, lon, props.get("place")),
        )
