"""Offline educational road graph shared with City Ops. OSM contributors, ODbL.
Coordinates are integer map metres in the dashboard's local projection.
"""

from __future__ import annotations

import heapq
import json
import math
from functools import lru_cache
from itertools import pairwise
from pathlib import Path

Point = tuple[int, int]


def project(lat: float, lon: float) -> Point:
    return round((lon - 71.578) * 95000), round((34.008 - lat) * 95000)


def coordinates(point: tuple[float, float]) -> tuple[float, float]:
    return round(34.008 - point[1] / 95000, 7), round(71.578 + point[0] / 95000, 7)


class Roads:
    def __init__(self, ways):
        graph: dict[Point, dict[Point, float]] = {}
        for way in ways:
            for a, b in zip(way, way[1:], strict=False):
                if a != b:
                    graph.setdefault(a, {})[b] = graph.setdefault(b, {})[a] = math.dist(a, b)
        # A station can only serve access nodes on its own component.
        remaining = set(graph)
        self.components = {}
        while remaining:
            start = remaining.pop()
            component = {start}
            stack = [start]
            while stack:
                for node in graph[stack.pop()]:
                    if node in remaining:
                        remaining.remove(node)
                        component.add(node)
                        stack.append(node)
            if len(component) >= 10:
                key = min(component)
                for n in component:
                    self.components[n] = key
        self.graph = {p: graph[p] for p in sorted(self.components)}

    @lru_cache(maxsize=512)
    def nearest(self, point: Point, limit: int = 900, origin: Point | None = None) -> Point | None:
        nodes = (
            self.graph
            if origin is None
            else (p for p in self.graph if self.components[p] == self.components[origin])
        )
        node = min(nodes, key=lambda p: math.dist(p, point), default=None)
        return node if node and math.dist(node, point) <= limit else None

    @lru_cache(maxsize=512)
    def route(self, start: Point, place: Point, limit: int = 350) -> tuple[Point, ...]:
        """The way from a road node to the roadside point nearest to a place. That point can lie between
        two nodes, so a unit stops at the place and not at the next junction. Empty when no road of the
        same component is within the limit."""
        best = None
        for a, neighbors in self.graph.items():
            if self.components[a] != self.components.get(start):
                continue
            for b, length in neighbors.items():
                if a > b:
                    continue
                dx, dz = b[0] - a[0], b[1] - a[1]
                t = ((place[0] - a[0]) * dx + (place[1] - a[1]) * dz) / length**2
                t = min(1.0, max(0.0, t))
                foot = (round(a[0] + dx * t), round(a[1] + dz * t))
                gap = math.dist(foot, place)
                if gap <= limit and (best is None or gap < best[0]):
                    best = (gap, foot, a, b)
        if best is None:
            return ()
        _, foot, a, b = best
        ways = []
        for node in (a, b):
            path = self.path(start, node)
            if path:
                way = path if node == foot else (*path, foot)
                ways.append((sum(math.dist(p, q) for p, q in pairwise(way)), way))
        return min(ways, default=(0.0, ()))[1]

    @lru_cache(maxsize=256)
    def path(self, start: Point, end: Point) -> tuple[Point, ...]:
        queue = [(0.0, start)]
        cost = {start: 0.0}
        previous = {}
        while queue:
            d, node = heapq.heappop(queue)
            if node == end:
                route = [node]
                while node != start:
                    node = previous[node]
                    route.append(node)
                return tuple(reversed(route))
            if d > cost[node]:
                continue
            for neighbor, weight in self.graph.get(node, {}).items():
                if d + weight < cost.get(neighbor, math.inf):
                    cost[neighbor] = d + weight
                    previous[neighbor] = node
                    heapq.heappush(queue, (d + weight, neighbor))
        return ()


@lru_cache(maxsize=1)
def network() -> Roads:
    data = Path(__file__).resolve().parents[2] / "dashboard/src/data"
    try:
        src = (data / "peshawarRoads.ts").read_text(encoding="utf8")
        major = json.loads(src.split("PESHAWAR_ROADS: RoadWay[] = ", 1)[1].strip().rstrip(";"))
        local = json.loads((data / "peshawarLocal.json").read_text())
        ways = [[(round(x * 1000), round(z * 1000)) for x, z in road["pts"]] for road in major]
        ways.extend(list(zip(row[1::2], row[2::2], strict=True)) for row in local)
        return Roads(ways)
    except (OSError, ValueError, IndexError, KeyError, TypeError):
        return Roads([])
