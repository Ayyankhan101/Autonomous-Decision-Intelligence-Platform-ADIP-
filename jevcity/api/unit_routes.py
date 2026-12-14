"""Read-only provider-backed route previews for current assigned units."""
from __future__ import annotations

import os
from dataclasses import dataclass
from typing import Literal

import httpx
from fastapi import HTTPException
from pydantic import BaseModel, Field, ValidationError

from jevcity.decision_engine.engine import JevCityEngine

# Match the legacy map's illustrative mock marker positions. Never use these
# coordinates as live telemetry or invent positions for missing live data.
_CENTROIDS = {
    "central": (34.007, 71.575),
    "north": (34.036, 71.565),
    "south": (33.979, 71.565),
    "east": (34.01, 71.64),
    "west": (34.015, 71.495),
}


def _point(record, mock: bool, spread: float, identifier: str):
    if record.lat is not None and record.lon is not None:
        return (record.lon, record.lat)
    if not mock:
        return None
    lat, lon = _CENTROIDS[record.zone.value]
    h = 0
    encoded = identifier.encode("utf-16-le", errors="surrogatepass")
    for i in range(0, len(encoded), 2):
        h = (h * 31 + int.from_bytes(encoded[i:i + 2], "little")) & 0xffffffff
    dx = ((h & 0xffff) / 65535 - 0.5) * 2 * spread
    dy = (((h >> 16) & 0xffff) / 65535 - 0.5) * 2 * spread
    return (lon + dx, lat + dy)


class RoadGeometry(BaseModel):
    type: Literal["LineString"]
    coordinates: list[tuple[float, float]] = Field(min_length=2)

    def valid_coordinates(self) -> bool:
        return all(-180 <= lon <= 180 and -90 <= lat <= 90
                   for lon, lat in self.coordinates)


class ProviderRoute(BaseModel):
    geometry: RoadGeometry
    distance: float = Field(ge=0, allow_inf_nan=False)
    duration: float = Field(ge=0, allow_inf_nan=False)


class RoutePreview(BaseModel):
    incident_id: str
    resource_id: str
    status: Literal["ok", "unavailable"] = "unavailable"
    reason: str | None = None
    geometry: RoadGeometry | None = None
    distance_m: float | None = None
    duration_s: float | None = None
    alternatives_considered: int = 0
    position_source: Literal["simulation", "station_and_report"]
    provider: Literal["OSRM"] = "OSRM"


@dataclass(frozen=True)
class Snapshot:
    pool: object
    incident: object
    unit: object
    start: tuple[float, float]
    end: tuple[float, float]


def _snapshot(engine, incident_id, resource_id, mock):
    sim = engine.simulation
    inc = sim.incidents.get(incident_id)
    if inc is None:
        raise HTTPException(404, "Unknown incident")
    unit = sim.pool.get(resource_id)
    if (unit is None or resource_id not in inc.assigned_resource_ids
            or unit.assigned_incident_id != incident_id
            or unit.status.value not in ("assigned", "busy")
            or inc.lifecycle.value == "resolved"):
        return "Unit is not currently assigned to this active incident"
    start = _point(unit, mock, 0.006, resource_id)
    end = _point(inc, mock, 0.008, incident_id)
    if start is None or end is None:
        return "Missing unit station or incident coordinates"
    return Snapshot(sim.pool, inc, unit, start, end)


def preview_route(
    engine: JevCityEngine, incident_id: str, resource_id: str, *, mock: bool,
) -> RoutePreview:
    result = RoutePreview(
        incident_id=incident_id, resource_id=resource_id,
        position_source="simulation" if mock else "station_and_report",
    )
    with engine.lock:
        snap = _snapshot(engine, incident_id, resource_id, mock)
    if isinstance(snap, str):
        result.reason = snap
        return result
    base = os.environ.get("JEVCITY_OSRM_URL", "").strip().rstrip("/")
    if not base:
        result.reason = "Road routing provider is not configured"
        return result
    coords = ";".join(f"{lon},{lat}" for lon, lat in (snap.start, snap.end))
    try:
        response = httpx.get(
            f"{base}/route/v1/driving/{coords}",
            params={"overview": "full", "geometries": "geojson",
                    "alternatives": "true", "steps": "false", "radiuses": "1000;1000"},
            timeout=5.0, follow_redirects=False,
        )
        response.raise_for_status()
        payload = response.json()
        if not isinstance(payload, dict) or payload.get("code") != "Ok":
            result.reason = "Provider returned no connected road route"
            return result
        raw = payload.get("routes")
        if not isinstance(raw, list) or not raw:
            result.reason = "Provider returned no connected road route"
            return result
        routes = [ProviderRoute.model_validate(route) for route in raw]
        if not all(route.geometry.valid_coordinates() for route in routes):
            raise ValueError("Invalid route coordinates")
        best = min(routes, key=lambda route: (route.duration, route.distance))
    except (httpx.HTTPError, ValueError, ValidationError, TypeError):
        result.reason = "Road routing provider unavailable or invalid response"
        return result
    # Network IO must not hold the engine lock. Discard results if the
    # assignment or endpoints changed while the provider was responding.
    with engine.lock:
        try:
            current = _snapshot(engine, incident_id, resource_id, mock)
        except HTTPException:
            current = None
        if (not isinstance(current, Snapshot) or current.pool is not snap.pool
                or current.incident is not snap.incident or current.unit is not snap.unit
                or current.start != snap.start or current.end != snap.end):
            result.reason = "Assignment or coordinates changed; refresh the preview"
            return result
    result.status = "ok"
    result.geometry = best.geometry
    result.distance_m = best.distance
    result.duration_s = best.duration
    result.alternatives_considered = len(routes)
    return result
