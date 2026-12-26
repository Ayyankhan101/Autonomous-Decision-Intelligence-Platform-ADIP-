"""Read-only provider-backed route previews for current assigned units."""
from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

import httpx
from fastapi import HTTPException
from pydantic import BaseModel, Field, ValidationError

from jevcity import routing
from jevcity.decision_engine.engine import JevCityEngine
from jevcity.routing import INCIDENT_SPREAD, UNIT_SPREAD, osrm_url, point

# Previews run outside the engine lock, so they may wait longer than a decision does. The route
# geometry is larger than a table of travel times.
PREVIEW_TIMEOUT_S = 5.0
PREVIEW_MAX_BYTES = 4_000_000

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


def _code(response) -> object:
    payload = response.json()
    return payload.get("code") if isinstance(payload, dict) else None


def _snapshot(engine, incident_id, resource_id, mock):
    sim = engine.simulation
    inc = sim.incidents.get(incident_id)
    if inc is None:
        raise HTTPException(404, "Unknown incident")
    unit = sim.pool.get(resource_id)
    if unit is None:
        raise HTTPException(404, f"Unknown resource {resource_id}")
    if (resource_id not in inc.assigned_resource_ids
            or unit.assigned_incident_id != incident_id
            or unit.status.value not in ("assigned", "busy")
            or inc.lifecycle.value == "resolved"):
        return "Unit is not currently assigned to this active incident"
    start = point(unit, mock, UNIT_SPREAD, resource_id)
    end = point(inc, mock, INCIDENT_SPREAD, incident_id)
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
    base = osrm_url()
    if not base:
        result.reason = "Road routing provider is not configured"
        return result
    # The same back-off as the decisions: a router that has just failed is left alone.
    estimator = getattr(engine, "travel_times", None)
    if estimator is not None and estimator.cooling_down():
        result.reason = "Road routing provider unavailable or invalid response"
        return result
    coords = ";".join(f"{lon},{lat}" for lon, lat in (snap.start, snap.end))
    try:
        response = routing.road_get(
            f"{base}/route/v1/driving/{coords}",
            params={"overview": "full", "geometries": "geojson",
                    "alternatives": "true", "steps": "false", "radiuses": "1000;1000"},
            deadline_s=PREVIEW_TIMEOUT_S, max_bytes=PREVIEW_MAX_BYTES,
        )
        if response.status_code == 400 and _code(response) == "NoSegment":
            # The router is healthy: it cannot place a point on its road map.
            result.reason = "Provider could not match the unit or the incident to a road"
            return result
        response.raise_for_status()
        payload = response.json()
        if not isinstance(payload, dict):
            raise ValueError("unexpected provider reply")
        if payload.get("code") != "Ok":  # for example NoRoute: a real answer, not a failure
            result.reason = "Provider returned no connected road route"
            return result
        raw = payload.get("routes")
        if not isinstance(raw, list) or not raw:
            raise ValueError("provider returned no routes with code Ok")
        routes = [ProviderRoute.model_validate(route) for route in raw]
        if not all(route.geometry.valid_coordinates() for route in routes):
            raise ValueError("Invalid route coordinates")
        best = min(routes, key=lambda route: (route.duration, route.distance))
    except (httpx.HTTPError, ValueError, ValidationError, TypeError):
        if estimator is not None:
            estimator.mark_failed()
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
