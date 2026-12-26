"""The road network that simulated units drive on, and that the dashboard draws."""

import math

import pytest

from jevcity.geo import ZONE_CENTROIDS
from jevcity.simulation.roads import Roads, network, project


def test_route_ends_at_the_roadside_nearest_to_the_place():
    roads = Roads([[(x, 0) for x in range(0, 2000, 200)]])
    assert roads.route((0, 0), (510, 40)) == ((0, 0), (200, 0), (400, 0), (510, 0))
    assert roads.route((1800, 0), (510, 40))[-2:] == ((600, 0), (510, 0))
    # a place at a road point adds no part without length
    assert roads.route((0, 0), (400, 30)) == ((0, 0), (200, 0), (400, 0))
    assert roads.route((0, 0), (510, 351)) == ()


def test_route_stays_on_the_network_of_the_station():
    near = [(x, 100) for x in range(0, 2000, 200)]
    roads = Roads([[(x, 0) for x in range(0, 2000, 200)], near])
    assert roads.route((0, 0), (510, 90))[-1] == (510, 0)


def test_city_roads_are_one_network():
    """The road file once lost the ends of its roads, so routes took detours or did not exist."""
    roads = network()
    main = max(set(roads.components.values()), key=list(roads.components.values()).count)
    assert sum(key == main for key in roads.components.values()) > 0.98 * len(roads.graph)


@pytest.mark.parametrize("zone", ZONE_CENTROIDS)
def test_simulated_reports_of_a_zone_are_near_a_road_of_its_station(zone):
    roads = network()
    lat, lon = ZONE_CENTROIDS[zone]
    centre = project(lat, lon)
    station = roads.nearest((centre[0] - 330, centre[1] + 100), 650)
    assert station and math.dist(station, centre) < 700
    places = [(lat + a, lon + b) for a in (-0.006, 0, 0.006) for b in (-0.006, 0, 0.006)]
    assert sum(bool(roads.route(station, project(*place))) for place in places) >= 8


def grid():
    """Three east-west streets, 100 m apart, joined at every 200 m."""
    rows = [[(x, z) for x in range(0, 1201, 200)] for z in (0, 100, 200)]
    return Roads([*rows, *([(x, 0), (x, 100), (x, 200)] for x in range(0, 1201, 200))])


def test_of_equally_short_ways_the_route_is_the_one_it_always_was():
    """Runs without traffic must stay as they were before the search for other ways was added."""
    assert grid().route((0, 0), (600, 150)) == (
        (0, 0), (0, 100), (200, 100), (400, 100), (600, 100), (600, 150),
    )
    assert grid().route((0, 0), (900, 100)) == (
        (0, 0), (0, 100), (200, 100), (400, 100), (600, 100), (800, 100), (900, 100),
    )


def free(a, b):
    return 1.0


def test_options_are_different_ways_with_the_fastest_first():
    ways = grid().options((0, 0), (1200, 0), free)
    assert ways[0] == grid().route((0, 0), (1200, 0))
    assert 2 <= len(ways) <= 3 and len(set(ways)) == len(ways)
    assert all(way[0] == (0, 0) and way[-1] == (1200, 0) for way in ways)
    lengths = [sum(map(math.dist, way, way[1:])) for way in ways]
    assert lengths == sorted(lengths)


def test_a_jam_makes_another_way_the_fastest_and_the_short_way_stays_an_option():
    def jam(a, b):
        return 5.0 if a[1] == b[1] == 0 and 400 <= min(a[0], b[0]) < 800 else 1.0

    ways = grid().options((0, 0), (1200, 0), jam)
    straight = tuple((x, 0) for x in range(0, 1201, 200))
    assert not {(400, 0), (600, 0), (800, 0)} <= set(ways[0])
    assert straight in ways[1:]


def test_one_road_has_one_option_and_no_road_has_none():
    line = Roads([[(x, 0) for x in range(0, 2000, 200)]])
    assert line.options((0, 0), (510, 40), free) == [((0, 0), (200, 0), (400, 0), (510, 0))]
    assert line.options((0, 0), (510, 351), free) == []


@pytest.mark.parametrize("zone", ZONE_CENTROIDS)
def test_the_city_offers_a_choice(zone):
    roads = network()
    centre = project(*ZONE_CENTROIDS[zone])
    station = roads.nearest((centre[0] - 330, centre[1] + 100), 650)
    counts = [
        len(roads.options(station, (centre[0] + x, centre[1] + z), free))
        for x in (-500, 500) for z in (-500, 500)
    ]
    assert max(counts) >= 2
