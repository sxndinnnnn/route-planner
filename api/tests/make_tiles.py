"""Build the made-up road network into a folder:  python tests/make_tiles.py FOLDER"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))

import build_tiles  # noqa: E402
import synthetic  # noqa: E402

folder = Path(sys.argv[1])
folder.mkdir(parents=True, exist_ok=True)
synthetic.write_pbf(folder / "grid.osm.pbf")
build_tiles.build(folder / "grid.osm.pbf", folder / "out", "synthetic")
