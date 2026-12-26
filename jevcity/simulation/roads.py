"""Offline educational road graph shared with City Ops. OSM contributors, ODbL.
Coordinates are integer map metres in the dashboard's local projection.
"""

from __future__ import annotations

import heapq
import json
import math
from collections import Counter
from collections.abc import Callable
from functools import lru_cache
from itertools import pairwise
from pathlib import Path

Point = tuple[int, int]
Way = tuple[Point, ...]

# Another way to the same place is worth showing when it takes at most this much longer than the
# fastest one (the shortest way may take longer), and when it does not share more than this part of
# its length with a better one.
MOST_LONGER = 1.7
MOST_SHARED = 0.7
AGAIN = 1.8  # a road that a found way uses costs this much more in the next search


def project(lat: float, lon: float) -> Point:
    return round((lon - 71.578) * 95000), round((34.008 - lat) * 95000)


def coordinates(point: tuple[float, float]) -> tuple[float, float]:
    return round(34.008 - point[1] / 95000, 7), round(71.578 + point[0] / 95000, 7)


class Roads:
    def __init__(self, ways, main=()):
        """`main`: those of the ways that are main roads."""
        self.main = {(min(a, b), max(a, b)) for way in main for a, b in pairwise(way)}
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
        self.longest = max((max(near.values()) for near in self.graph.values()), default=0.0)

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
    def route(self, start: Point, place: Point, limit: int = 350) -> Way:
        """The shortest way from a road node to the roadside point nearest to a place. That point can
        lie between two nodes, so a unit stops at the place and not at the next junction. Empty when no
        road of the same component is within the limit."""
        end = self._roadside(start, place, limit)
        return self._search(start, end, math.dist, ahead=False) if end else ()

    def options(
        self, start: Point, place: Point, delay: Callable[[Point, Point], float],
        limit: int = 350, most: int = 3,
    ) -> list[Way]:
        """Up to `most` clearly different ways to a place, the fastest first. `delay(a, b)` says how
        many times longer the road from a to b takes than a free one."""
        end = self._roadside(start, place, limit)
        if end is None:
            return []

        def cost(a: Point, b: Point) -> float:
            return math.dist(a, b) * delay(a, b)

        used: Counter[tuple[Point, Point]] = Counter()

        def new_roads(a: Point, b: Point) -> float:
            return cost(a, b) * AGAIN ** used[min(a, b), max(a, b)]

        def parts(way: Way) -> dict[tuple[Point, Point], float]:
            return {(min(a, b), max(a, b)): math.dist(a, b) for a, b in pairwise(way)}

        def time(way: Way) -> float:
            return sum(cost(a, b) for a, b in pairwise(way))

        # The fastest way and the shortest way come first: a jam on the short way is the reason to
        # take another one, so it has to be in the picture. Then ways over other roads.
        found: list[Way] = []
        for weight in (cost, math.dist, new_roads, new_roads, new_roads):
            way = self._search(start, end, weight)
            mine = parts(way)
            used.update(mine.keys())
            if weight is new_roads and time(way) > MOST_LONGER * time(found[0]):
                continue
            shared = (
                sum(mine[part] for part in mine.keys() & theirs.keys())
                / max(1.0, min(sum(mine.values()), sum(theirs.values())))
                for theirs in map(parts, found)
            )
            if all(share <= MOST_SHARED for share in shared) and way not in found:
                found.append(way)
            if len(found) == most:
                break
        return sorted(found, key=time)

    def part(self, a: Point, b: Point) -> tuple[Point, Point]:
        """The road between two nodes that a piece of a way lies on. A way ends at the roadside, so its
        last piece goes from a node to a point that is not a node."""
        if b in self.graph.get(a, ()):
            return a, b
        for node, foot in ((a, b), (b, a)):
            if near := self.graph.get(node):
                return node, min(near, key=lambda n: math.dist(node, foot) + math.dist(foot, n) - near[n])
        return a, b

    def _roadside(self, start: Point, place: Point, limit: int) -> tuple[Point, Point, Point] | None:
        """The roadside point nearest to a place, and the two ends of its road."""
        best = None
        reach = limit + self.longest  # a road that starts farther away cannot come near the place
        for a, neighbors in self.graph.items():
            if abs(a[0] - place[0]) > reach or self.components[a] != self.components.get(start):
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
        return best and best[1:]

    def _search(
        self, start: Point, end: tuple[Point, Point, Point],
        weight: Callable[[Point, Point], float], *, ahead: bool = True,
    ) -> Way:
        """The way with the least total weight from a road node to a roadside point. A weight is never
        less than the length, so the straight line to the end tells where to look first. That is
        faster, but it can choose another one of equally good ways than a search without `ahead`."""
        foot, *ends = end

        def left(node: Point) -> float:
            return math.dist(node, foot) if ahead else 0.0

        queue = [(left(start), 0.0, start)]
        cost = {start: 0.0}
        previous: dict[Point, Point] = {}
        while queue:
            _, d, node = heapq.heappop(queue)
            if node == foot:
                way = [node]
                while node != start:
                    node = previous[node]
                    way.append(node)
                return tuple(reversed(way))
            if d > cost[node]:
                continue
            nexts = self.graph.get(node, {})
            for neighbor in (*nexts, foot) if node in ends else nexts:
                total = d + weight(node, neighbor)
                if total < cost.get(neighbor, math.inf):
                    cost[neighbor] = total
                    previous[neighbor] = node
                    heapq.heappush(queue, (total + left(neighbor), total, neighbor))
        return ()


@lru_cache(maxsize=1)
def network() -> Roads:
    data = Path(__file__).resolve().parents[2] / "dashboard/src/data"
    try:
        src = (data / "peshawarRoads.ts").read_text(encoding="utf8")
        major = json.loads(src.split("PESHAWAR_ROADS: RoadWay[] = ", 1)[1].strip().rstrip(";"))
        local = json.loads((data / "peshawarLocal.json").read_text())
        ways = [[(round(x * 1000), round(z * 1000)) for x, z in road["pts"]] for road in major]
        streets = [list(zip(row[1::2], row[2::2], strict=True)) for row in local]
        return Roads([*ways, *streets], main=ways)
    except (OSError, ValueError, IndexError, KeyError, TypeError):
        return Roads([])
