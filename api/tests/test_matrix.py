import numpy as np

from app.routing import matrix
from app.routing.matrix import UNREACHABLE, build_matrix, road_problems
from helpers import SMALL, TALL
from synthetic import ISLAND_COL, at


def test_low_bridge_and_truck_ban_are_respected(engine):
    points = [tuple(at(5, 4.5)), tuple(at(5, 6.5)), tuple(at(8, 1.5)), tuple(at(8, 3.5))]
    _, small = build_matrix(engine, points, SMALL, [], [True] * 4)
    _, tall = build_matrix(engine, points, TALL, [], [True] * 4)
    assert small[0, 1] < 1100 < 1900 < tall[0, 1]  # only the tall truck detours
    assert small[2, 3] > 1900 and tall[2, 3] > 1900  # hgv=no closes it to both


def test_unreachable_pairs_are_marked(engine):
    points = [tuple(at(1, 1.5)), tuple(at(2, 1.5)), tuple(at(ISLAND_COL + 2, 1.5))]
    seconds, metres = build_matrix(engine, points, SMALL, [], [True] * 3)
    assert seconds[0, 2] == seconds[2, 0] == metres[1, 2] == UNREACHABLE
    assert seconds[0, 1] < UNREACHABLE and (np.diag(seconds) == 0).all()


def test_splitting_into_blocks_gives_the_same_answer(engine, monkeypatch):
    points = [tuple(at(c + 0.3, r)) for c in range(5) for r in range(3)]
    whole = build_matrix(engine, points, SMALL, [], [True] * len(points))
    monkeypatch.setattr(matrix, "BLOCK", 4)
    split = build_matrix(engine, points, SMALL, [], [True] * len(points))
    assert np.array_equal(whole[1], split[1])
    assert np.abs(whole[0].astype(int) - split[0].astype(int)).max() <= 1


def test_point_far_from_any_road(engine):
    # Valhalla alone would quietly use a road 2.5 km away.
    points = [tuple(at(1, 1.5)), tuple(at(16, 5))]
    ok, far = road_problems(engine, points, SMALL)
    assert ok is None and far[0] == "NO_TRUCK_ROAD"


def test_point_on_a_road_too_low_for_the_truck(engine):
    points = [tuple(at(5, 5.4))]
    assert road_problems(engine, points, SMALL) == [None]
    [(code, reason)] = road_problems(engine, points, TALL)
    assert code == "ROAD_LIMIT" and "height limit of 3 m" in reason
