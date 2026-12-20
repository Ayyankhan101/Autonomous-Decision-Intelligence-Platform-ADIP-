"""Open-Meteo weather feed (free, no API key). Peshawar coordinates.

Weather is context only. Heavy precipitation raises a flood-risk flag and one
advisory; modeled rainfall is not a flood report, so it never creates an
incident.
"""
from __future__ import annotations

import math
from datetime import datetime, timezone

from jevcity.schemas import FeedAdvisory

from .base import FeedError

URL = (
    "https://api.open-meteo.com/v1/forecast"
    "?latitude=34.008&longitude=71.578"
    "&current=temperature_2m,precipitation,wind_speed_10m,weather_code"
)

# WMO weather codes worth mapping (subset; unknown codes → "unknown").
_CODE_LABELS = {
    0: "clear", 1: "mainly_clear", 2: "partly_cloudy", 3: "overcast",
    45: "fog", 48: "rime_fog",
    51: "light_drizzle", 53: "drizzle", 55: "dense_drizzle",
    61: "light_rain", 63: "rain", 65: "heavy_rain",
    80: "rain_showers", 81: "heavy_rain_showers", 82: "violent_showers",
    95: "thunderstorm", 96: "thunderstorm_hail", 99: "thunderstorm_heavy_hail",
}
FLOOD_RAIN_MM_H = 7.5  # Heuristic rate threshold, not a verified flood.


class WeatherFeed:
    name = "weather"

    def __init__(self, client) -> None:
        self._client = client
        self.last_snapshot: dict | None = None
        self.advisories: list[FeedAdvisory] = []

    def poll(self) -> list[FeedAdvisory]:
        try:
            resp = self._client.get(URL)
            resp.raise_for_status()
            payload = resp.json()
        except Exception as exc:
            raise FeedError(f"open-meteo: {exc}") from exc
        current = payload.get("current") or {}
        try:
            temp = float(current["temperature_2m"])
            precip = float(current["precipitation"])
            wind = float(current["wind_speed_10m"])
            code = int(current["weather_code"])
            interval = int(current.get("interval", 3600))
            if interval <= 0 or not all(math.isfinite(v) for v in (temp, precip, wind)) or precip < 0 or wind < 0:
                raise ValueError("invalid weather observation")
            rate = precip * 3600 / interval
            source_time = current.get("time")
            observed = (datetime.fromisoformat(source_time).replace(tzinfo=timezone.utc)
                        if source_time else datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0))
        except (KeyError, TypeError, ValueError) as exc:
            raise FeedError(f"open-meteo bad payload: {exc}") from exc

        flood_risk = rate >= FLOOD_RAIN_MM_H
        self.last_snapshot = {
            "temperature_c": temp,
            "precipitation_mm": precip,
            "wind_speed_kmh": wind,
            "weather_code": code,
            "summary": _CODE_LABELS.get(code, "unknown"),
            "flood_risk": flood_risk,
        }
        self.advisories = [
            FeedAdvisory(
                title=(
                    f"Heavy rain, flood risk: {rate:.1f} mm/h modeled "
                    f"(threshold {FLOOD_RAIN_MM_H}), not a flood report"
                ),
                published=observed,
            )
        ] if flood_risk else []
        return self.advisories
