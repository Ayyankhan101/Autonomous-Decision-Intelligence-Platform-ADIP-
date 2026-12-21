"""Geography shared by the simulator, the live feeds and the service-area guardrail rule."""
from __future__ import annotations

import math

from jevcity.schemas import Zone

# Zone centroids (mirror frontend peshawarZones.ts / resource_pool fleet zones).
# Mock incidents jitter around these; live-mode feeds pass real lat/lon override.
ZONE_CENTROIDS: dict[Zone, tuple[float, float]] = {
    Zone.CENTRAL: (34.007, 71.575),
    Zone.NORTH: (34.036, 71.565),
    Zone.SOUTH: (33.979, 71.565),
    Zone.EAST: (34.010, 71.640),
    Zone.WEST: (34.015, 71.495),
}

# Peshawar service centre and the default radius a report may lie from it (km).
SERVICE_CENTRE: tuple[float, float] = (34.0151, 71.5249)
DEFAULT_SERVICE_RADIUS_KM = 50.0
# A report may lie this far (km) from the centroid of the zone it names.
MAX_ZONE_OFFSET_KM = 15.0


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Great-circle distance in km, shared by the geo-filtering feeds."""
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = p2 - p1
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))
