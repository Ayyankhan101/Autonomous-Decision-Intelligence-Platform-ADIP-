"""Key-free contextual sources. None of these reports authorizes dispatch."""
from __future__ import annotations

from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from math import isfinite
from time import monotonic, time
from urllib.parse import urlparse

import httpx

from jevcity.schemas import FeedAdvisory
from .base import FeedError, clip, unique_advisories

# A server may ask for a pause, but not for an unlimited one.
MAX_RETRY_AFTER_S = 3600.0
EONET_URL = "https://eonet.gsfc.nasa.gov/api/v3/events"
GDELT_URL = "https://api.gdeltproject.org/api/v2/doc/doc"
FLOOD_URL = "https://flood-api.open-meteo.com/v1/flood"
AIR_URL = "https://air-quality-api.open-meteo.com/v1/air-quality"
# The upper limit of each class of the US Air Quality Index. Above the last one the air is hazardous.
AQI_CLASSES = (
    (50, "good"), (100, "moderate"), (150, "unhealthy_for_sensitive_groups"), (200, "unhealthy"), (300, "very_unhealthy"),
)


def _timestamp(value):
    if not isinstance(value, str):
        return None
    try:
        dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        try:
            dt = datetime.strptime(value, "%Y%m%dT%H%M%SZ")
        except ValueError:
            return None
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def _url(value):
    if isinstance(value, str) and urlparse(value).scheme in ("http", "https") and urlparse(value).hostname:
        return value
    return None


class _ContextFeed:
    def __init__(self, client):
        self._client = client
        self.advisories: list[FeedAdvisory] = []

    def _get(self, url, params):
        try:
            response = self._client.get(url, params=params)
            response.raise_for_status()
            data = response.json()
            if not isinstance(data, dict):
                raise ValueError("expected object")
            return data
        except Exception as exc:
            raise FeedError(f"{self.name}: {type(exc).__name__}") from exc

    def _rows(self, data, key):
        rows = data.get(key)
        if not isinstance(rows, list):
            raise FeedError(f"{self.name}: invalid {key}")
        return [row for row in rows if isinstance(row, dict)]  # one bad row never fails a poll


class EonetFeed(_ContextFeed):
    name = "eonet"

    def poll(self) -> list[FeedAdvisory]:
        data = self._get(EONET_URL, {"status": "open", "bbox": "68,37,75,31", "limit": 20})
        out = []
        for event in self._rows(data, "events"):
            title = event.get("title")
            if not isinstance(title, str) or not title.strip():
                continue
            geometry = event.get("geometry")
            if not isinstance(geometry, list):
                geometry = []
            dates = [_timestamp(g.get("date")) for g in geometry if isinstance(g, dict)]
            published = max((dt for dt in dates if dt is not None), default=None)
            out.append(FeedAdvisory(title=clip(f"NASA EONET regional hazard: {title}"),
                                    url=_url(event.get("link")), published=published))
        out = unique_advisories(out)
        self.advisories = out
        return out


def _retry_delay(value: str) -> float:
    try:
        if value.isascii() and value.isdecimal():
            delay = float(value)
        else:
            delay = parsedate_to_datetime(value).timestamp() - time()
    except (ValueError, TypeError, OverflowError, OSError):
        delay = 0
    return min(MAX_RETRY_AFTER_S, max(5.0, delay))


class GdeltNewsFeed(_ContextFeed):
    name = "gdelt"
    _retry_at = 0.0
    _backoff = 5.0

    @property
    def retry_after(self) -> float:
        return max(0.0, self._retry_at - monotonic())

    def _get(self, url, params):
        if self.retry_after:
            raise FeedError("gdelt: request cooldown")
        delay = 5.0
        try:
            return super()._get(url, params)
        except FeedError as exc:
            cause = exc.__cause__
            if isinstance(cause, httpx.HTTPStatusError) and cause.response.status_code == 429:
                value = cause.response.headers.get("Retry-After", "").strip()
                delay = max(self._backoff, _retry_delay(value))
                self._backoff = min(60.0, self._backoff * 2)
                raise FeedError("gdelt: HTTP 429 rate limited") from exc
            raise
        finally:
            self._retry_at = monotonic() + delay

    def poll(self) -> list[FeedAdvisory]:
        data = self._get(GDELT_URL, {
            "query": '("Peshawar" OR "Khyber Pakhtunkhwa") (accident OR fire OR flood OR earthquake OR collapse)',
            "mode": "ArtList", "format": "json", "timespan": "7d",
            "maxrecords": 15, "sort": "DateDesc",
        })
        out = []
        seen = set()
        for article in self._rows(data, "articles"):
            title, url = article.get("title"), _url(article.get("url"))
            if not isinstance(title, str) or not title.strip() or not url or url in seen:
                continue
            seen.add(url)
            out.append(FeedAdvisory(title=clip(f"Unverified news lead: {title}"), url=url,
                                    published=_timestamp(article.get("seendate"))))
        self._backoff = 5.0
        self.advisories = out
        return out


def _amount(value) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and isfinite(value) and value >= 0


class AirQualityFeed(_ContextFeed):
    """Modeled air quality for Peshawar. A reading, so there is no advisory."""
    name = "air_quality"
    last_snapshot: dict | None = None

    def poll(self) -> list[FeedAdvisory]:
        data = self._get(AIR_URL, {"latitude": 34.008, "longitude": 71.578, "current": "us_aqi,pm2_5,pm10"})
        current = data.get("current")
        reading = {name: current.get(name) for name in ("us_aqi", "pm2_5", "pm10")} if isinstance(current, dict) else {}
        if not reading or not all(_amount(value) for value in reading.values()):
            raise FeedError("air_quality: no usable reading")
        reading["us_aqi"] = round(reading["us_aqi"])
        reading["summary"] = next((name for limit, name in AQI_CLASSES if reading["us_aqi"] <= limit), "hazardous")
        self.last_snapshot = reading
        return []


class FloodForecastFeed(_ContextFeed):
    name = "flood_forecast"
    last_snapshot: list[dict] | None = None

    def poll(self) -> list[FeedAdvisory]:
        data = self._get(FLOOD_URL, {
            "latitude": 34.01, "longitude": 71.7, "daily": "river_discharge",
            "forecast_days": 3, "timezone": "GMT",
        })
        daily = data.get("daily")
        if not isinstance(daily, dict):
            raise FeedError("flood_forecast: missing daily forecast")
        times, values = daily.get("time"), daily.get("river_discharge")
        if not isinstance(times, list) or not isinstance(values, list) or len(times) != len(values):
            raise FeedError("flood_forecast: invalid time/value arrays")
        out, days = [], []
        for day, value in zip(times, values):
            if _timestamp(day) is None or not _amount(value):
                continue
            days.append({"day": day, "discharge_m3s": value})
            out.append(FeedAdvisory(title=f"Open-Meteo modeled regional river discharge: {value:.1f} m³/s on {day} (forecast, not a flood report)",
                                    url="https://open-meteo.com/en/docs/flood-api", published=None))
        if not out:
            raise FeedError("flood_forecast: no usable forecast values")
        self.last_snapshot = days
        self.advisories = out
        return out
