"""A small made-up road network, so routing tests need no download.

An 11 x 11 street grid with 500 m blocks near Colombo. Node (col, row) is at
`at(col, row)`. Special features, all inside or beside the grid:

* column 5 between rows 5 and 6 is a low bridge (maxheight 3.0 m)
* column 8 between rows 2 and 3 is closed to trucks (hgv=no)
* an overpass crosses the middle of row 2, columns 2-3, without a junction
* an island of streets about 6 km to the east has no link to the grid
"""
from __future__ import annotations

from pathlib import Path

import osmium
from osmium.osm.mutable import Node, Way

LON0, LAT0 = 79.90, 6.90
STEP_LON, STEP_LAT = 0.004526, 0.004521  # about 500 m each at this latitude
SIZE = 11
ISLAND_COL = 23

LOW_BRIDGE = ((5, 5), (5, 6))
NO_TRUCKS = ((8, 2), (8, 3))
OVERPASS_COL = 2.5
OSM_DATE = "2027-01-01T00:00:00Z"


def at(col: float, row: float) -> list[float]:
    """[lon, lat] of a grid position; fractions are allowed."""
    return [round(LON0 + col * STEP_LON, 7), round(LAT0 + row * STEP_LAT, 7)]


def write_pbf(path: Path) -> None:
    nodes: dict[tuple[float, float], int] = {}
    ways: list[tuple[list[int], dict[str, str]]] = []

    def node(col: float, row: float) -> int:
        return nodes.setdefault((col, row), len(nodes) + 1)

    def road(points, **tags) -> None:
        ways.append(([node(*p) for p in points], {"highway": "secondary", **tags}))

    for offset in (0, ISLAND_COL):
        for i in range(SIZE):
            for j in range(SIZE - 1):
                a, b = (offset + i, j), (offset + i, j + 1)
                if (a, b) == LOW_BRIDGE:
                    road([a, b], name=f"Col {i}", maxheight="3.0")
                elif (a, b) == NO_TRUCKS:
                    road([a, b], name=f"Col {i}", hgv="no")
                else:
                    road([a, b], name=f"Col {i}")
                road([(offset + j, i), (offset + j + 1, i)], name=f"Row {i}")
    # Crosses row 2 above ground: the ways share no node there.
    road([(OVERPASS_COL, 1), (OVERPASS_COL, 3)], name="Overpass", bridge="yes", layer="1")
    # Split rows 1 and 3 so the overpass joins them at real junctions.
    for row in (1, 3):
        for idx, (refs, tags) in enumerate(ways):
            if refs == [node(2, row), node(3, row)]:
                ways[idx] = ([node(2, row), node(OVERPASS_COL, row), node(3, row)], tags)

    header = osmium.io.Header()
    header.set("osmosis_replication_timestamp", OSM_DATE)
    path.unlink(missing_ok=True)
    with osmium.SimpleWriter(str(path), header=header) as writer:
        for (col, row), ident in nodes.items():
            writer.add_node(Node(id=ident, version=1, location=tuple(at(col, row)), tags={}))
        for ident, (refs, tags) in enumerate(ways, start=1):
            writer.add_way(Way(id=ident, version=1, nodes=refs, tags=tags))
