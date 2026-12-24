from datetime import timedelta

import pytest
from shapely.geometry import LineString, Point

from app.routing.engine import location, truck_costing
from app.routing.errors import RoutingError
from app.routing.exclusions import (
    applies,
    build_exclusion,
    circle_area,
    match_line,
    near_job,
    polygon_area,
    to_exclude_polygons,
    to_metres,
)
from app.routing.models import Restriction
from helpers import DAY, SHIFT, SMALL, line, rectangle
from synthetic import OVERPASS_COL, at


def km(engine, a, b, restrictions=(), vehicle_type=SMALL):
    rings = to_exclude_polygons([build_exclusion(r) for r in restrictions])
    request = {"exclude_polygons": rings, **truck_costing(vehicle_type)}
    a, b = location(at(*a)), location(at(*b))
    route = engine.call("route", {"locations": [a, b], **request})["trip"]["summary"]["length"]
    cells = engine.call("matrix", {"sources": [a], "targets": [b], "verbose": False, **request})
    matrix = cells["sources_to_targets"]["distances"][0][0]
    assert matrix == pytest.approx(route, abs=0.02)  # matrix and route must agree
    return route


# Known road pairs: (from, to, open km, km once the line is blocked)
BLOCKED_LINE = [(4, 5.1), (4, 5.9)]
PAIRS = [
    ((4, 4.5), (4, 7.5), 1.5, 2.5),  # along the blocked road: detour
    ((3.5, 5), (4.5, 5), 0.5, 0.5),  # crossing at one end: stays open
    ((3.5, 6), (4.5, 6), 0.5, 0.5),  # crossing at the other end: stays open
    ((3, 4.5), (3, 7.5), 1.5, 1.5),  # parallel road: stays open
]


@pytest.mark.parametrize(("a", "b", "before", "after"), PAIRS)
def test_line_blocks_the_road_but_not_crossing_roads(engine, a, b, before, after):
    assert km(engine, a, b) == pytest.approx(before, abs=0.03)
    assert km(engine, a, b, [line(engine, *BLOCKED_LINE)]) == pytest.approx(after, abs=0.03)


def test_one_cut_per_segment_and_crossings_stay_open(engine):
    blocked = line(engine, (4, 2.05), (4, 6.95))
    assert len(blocked.cuts) == 5
    for row in (3, 4, 5, 6):
        assert km(engine, (3.5, row), (4.5, row), [blocked]) == pytest.approx(0.5, abs=0.03)


def test_drawing_past_a_junction_does_not_block_the_next_segment(engine):
    match = match_line(engine, {"type": "LineString",
                                "coordinates": [at(4, 4.98), at(4, 6.02)]})
    assert len(match.cuts) == 1


def test_line_round_a_corner(engine):
    match = match_line(engine, {"type": "LineString",
                                "coordinates": [at(4, 5.1), at(4, 6), at(4.9, 6)]})
    assert len(match.cuts) == 2


def test_hand_drawn_line_away_from_the_road_centre(engine):
    # About 15 m off the road all the way.
    match = match_line(engine, {"type": "LineString",
                                "coordinates": [at(4.03, 5.1), at(4.03, 5.9)]})
    assert len(match.cuts) == 1


def test_line_on_a_road_closed_to_trucks_still_matches(engine):
    match = match_line(engine, {"type": "LineString", "coordinates": [at(8, 2.1), at(8, 2.9)]})
    assert len(match.cuts) == 1


def test_cut_avoids_an_overpass_at_the_midpoint(engine):
    blocked = line(engine, (2.1, 2), (2.9, 2))
    assert len(blocked.cuts) == 1
    cut = to_metres(build_exclusion(blocked).shapes[0])
    overpass = to_metres(LineString([at(OVERPASS_COL, 1), at(OVERPASS_COL, 3)]))
    assert cut.distance(overpass) > 0
    up = ((OVERPASS_COL, 1.2), (OVERPASS_COL, 2.8))
    assert km(engine, *up, [blocked]) == pytest.approx(km(engine, *up), abs=0.01)
    assert km(engine, (1.5, 2), (3.5, 2), [blocked]) > km(engine, (1.5, 2), (3.5, 2)) + 0.5


def test_line_far_from_any_road_is_refused(engine):
    with pytest.raises(RoutingError) as error:
        match_line(engine, {"type": "LineString", "coordinates": [at(4.3, 5.4), at(4.6, 5.5)]})
    assert error.value.code == "LINE_NOT_ON_ROAD"


def test_polygon_blocks_roads_wholly_inside_it(engine):
    # Rows 5 to 8 of columns 3 to 6 lie strictly inside, away from the border.
    area = rectangle((2.5, 4.5), (6.5, 8.5))
    assert km(engine, (1, 6), (8, 6), [area]) > km(engine, (1, 6), (8, 6)) + 1


def test_circle_covers_its_full_radius():
    centre = {"type": "Point", "coordinates": at(4, 5)}
    area = to_metres(circle_area(centre, 200))
    middle = to_metres(Point(at(4, 5)))
    assert min(middle.distance(Point(c)) for c in area.exterior.coords) > 200
    assert area.boundary.distance(middle) == pytest.approx(200, abs=0.5)


def test_circle_blocks_a_road(engine):
    circle = Restriction(id="c", name="c", shape="circle", radius_m=100,
                         geometry={"type": "Point", "coordinates": at(4, 5.5)})
    assert km(engine, (4, 4.5), (4, 7.5), [circle]) == pytest.approx(2.5, abs=0.03)


@pytest.mark.parametrize(
    "geometry",
    [
        {"type": "Polygon", "coordinates": [[at(0, 0), at(1, 1), at(1, 0), at(0, 1), at(0, 0)]]},
        {"type": "Point", "coordinates": at(0, 0)},
        {"type": "Polygon", "coordinates": []},
        {"type": "Polygon", "coordinates": [[[200, 0], [201, 0], [201, 1], [200, 0]]]},
        {"nonsense": 1},
    ],
)
def test_bad_polygons_are_refused(geometry):
    with pytest.raises(RoutingError) as error:
        polygon_area(geometry)
    assert error.value.code == "INVALID_GEOMETRY"


def test_line_without_cuts_is_an_error_not_silently_ignored(engine):
    unready = line(engine, *BLOCKED_LINE).model_copy(update={"cuts": []})
    with pytest.raises(RoutingError) as error:
        build_exclusion(unready)
    assert error.value.code == "RESTRICTION_NOT_READY"


def test_which_restrictions_apply():
    area = rectangle((0, 0), (1, 1))
    assert applies(area, "small", SHIFT)
    assert not applies(area.model_copy(update={"active": False}), "small", SHIFT)
    only_tall = area.model_copy(update={"blocks_all_types": False, "vehicle_type_ids": ["tall"]})
    assert applies(only_tall, "tall", SHIFT) and not applies(only_tall, "small", SHIFT)
    day = timedelta(days=1)
    assert not applies(area.model_copy(update={"valid_to": DAY - day}), "small", SHIFT)
    assert not applies(area.model_copy(update={"valid_from": DAY + day}), "small", SHIFT)
    # In force for only part of the shift still counts.
    assert applies(area.model_copy(update={"valid_from": DAY + timedelta(hours=9)}), "small", SHIFT)


def test_restrictions_far_from_the_job_are_skipped():
    here = build_exclusion(rectangle((0, 0), (1, 1), id="here"))
    far = build_exclusion(rectangle((300, 0), (301, 1), id="far"))
    assert near_job([here, far], [at(2, 2)]) == [here]
