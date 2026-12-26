"""Simulated traffic on the road graph. There is no real traffic data in this project: the busy
places are made up from the seed of the session, so the same seed always gives the same traffic.
"""

from __future__ import annotations

import math
import zlib
from collections.abc import Iterable
from functools import lru_cache
from itertools import pairwise

from .roads import Point, Roads

FREE, SLOW, HEAVY = 0, 1, 2
# How many times longer a road part takes at each level.
DELAY = (1.0, 1 / 0.6, 1 / 0.3)

CELL_M = 350  # the traffic is the same everywhere in a square of this size
SHARE_HEAVY, SHARE_BUSY = 0.22, 0.5  # of the squares; "busy" is slow or heavy
JAM_M = 200  # a reported traffic jam fills every road this near


@lru_cache(maxsize=4096)
def _square(seed: int, column: int, row: int) -> int:
    """The level of the main roads in one square of the city."""
    draw = zlib.crc32(f"{seed}:{column}:{row}".encode()) / 2**32
    return HEAVY if draw < SHARE_HEAVY else SLOW if draw < SHARE_BUSY else FREE


class Congestion:
    """Where the traffic is slow or heavy. Only main roads are busy, and every road at a jam."""

    def __init__(self, roads: Roads, seed: int, jams: Iterable[Point] = ()):
        self.roads = roads
        self.seed = seed
        self.jams = tuple(jams)
        self.known: dict[tuple[Point, Point], int] = {}  # a search asks for the same parts often

    def level(self, a: Point, b: Point) -> int:
        ends = (min(a, b), max(a, b))
        if ends not in self.known:
            self.known[ends] = self._level(*ends)
        return self.known[ends]

    def _level(self, a: Point, b: Point) -> int:
        middle = ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
        if any(math.dist(middle, jam) <= JAM_M for jam in self.jams):
            return HEAVY
        a, b = self.roads.part(a, b)
        if (min(a, b), max(a, b)) not in self.roads.main:
            return FREE
        return _square(self.seed, (a[0] + b[0]) // 2 // CELL_M, (a[1] + b[1]) // 2 // CELL_M)

    def levels(self, path: Iterable[Point]) -> tuple[int, ...]:
        return tuple(self.level(a, b) for a, b in pairwise(path))

    def delay(self, a: Point, b: Point) -> float:
        return DELAY[self.level(a, b)]
