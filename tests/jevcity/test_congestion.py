"""Simulated traffic: made up, but the same for the same seed."""

import math
from itertools import pairwise

from jevcity.simulation.congestion import FREE, HEAVY, SLOW, Congestion
from jevcity.simulation.roads import Roads, network


def edges(roads):
    return [(a, b) for a, near in roads.graph.items() for b in near if a < b]


def test_the_same_seed_gives_the_same_traffic():
    roads = network()
    sample = edges(roads)[::7]
    first, again, other = (Congestion(roads, seed) for seed in (42, 42, 43))
    levels = [first.level(a, b) for a, b in sample]
    assert levels == [again.level(a, b) for a, b in sample]
    assert levels == [first.level(b, a) for a, b in sample]
    assert levels != [other.level(a, b) for a, b in sample]


def test_only_main_roads_are_busy_and_most_of_the_city_is_free():
    roads = network()
    traffic = Congestion(roads, 42)
    metres = {FREE: 0.0, SLOW: 0.0, HEAVY: 0.0}
    for a, b in edges(roads):
        level = traffic.level(a, b)
        assert level == FREE or (a, b) in roads.main
        metres[level] += math.dist(a, b)
    assert metres[FREE] > metres[SLOW] > 0 and metres[FREE] > metres[HEAVY] > 0


def test_the_part_of_a_road_that_ends_at_the_roadside_has_the_traffic_of_that_road():
    """A unit stops at the roadside, between two nodes: the road does not become free there."""
    roads = network()
    traffic = Congestion(roads, 42)
    seen = set()
    for a, b in sorted(roads.main):
        if a not in roads.graph or b not in roads.graph.get(a, {}) or math.dist(a, b) < 60:
            continue
        foot = (round(a[0] + (b[0] - a[0]) * 0.3), round(a[1] + (b[1] - a[1]) * 0.3))
        level = traffic.level(a, b)
        seen.add(level)
        assert [traffic.level(*ends) for ends in ((a, foot), (foot, a), (b, foot))] == [level] * 3
    assert seen == {FREE, SLOW, HEAVY}


def test_a_reported_traffic_jam_fills_the_roads_around_it():
    roads = network()
    a, b = edges(roads)[0]
    assert Congestion(Roads([]), 42).level(a, b) == FREE
    jam = Congestion(Roads([]), 42, jams=[a])
    assert jam.level(a, b) == HEAVY
    assert jam.level((a[0] + 1000, a[1]), (b[0] + 1000, b[1])) == FREE


def test_a_busier_road_takes_longer():
    line = [(x, 0) for x in range(0, 1000, 100)]
    traffic = Congestion(Roads([]), 1, jams=[(450, 0)])
    delays = [traffic.delay(a, b) for a, b in pairwise(line)]
    assert delays[0] == 1 and max(delays) > 2
