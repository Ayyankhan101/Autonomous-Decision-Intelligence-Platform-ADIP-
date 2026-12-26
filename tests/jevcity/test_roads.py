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
