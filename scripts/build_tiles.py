"""Build Valhalla routing tiles for Sri Lanka and pack them into one tar file.

    python scripts/build_tiles.py                     # download from Geofabrik
    python scripts/build_tiles.py --pbf my.osm.pbf    # use a local extract

Writes <out>/tiles.tar and <out>/tiles.json (OSM data date, size, checksum).
"""
from __future__ import annotations

import argparse
import hashlib
import json
import shutil
import subprocess
import sys
import time
import urllib.request
from datetime import UTC, datetime
from pathlib import Path

import osmium
import valhalla

DEFAULT_PBF_URL = "https://download.geofabrik.de/asia/sri-lanka-latest.osm.pbf"
BIN_DIR = Path(valhalla.__file__).parent / "bin"


def download(url: str, dest: Path) -> None:
    print(f"Downloading {url}", flush=True)
    part = dest.with_suffix(".part")
    with urllib.request.urlopen(url, timeout=120) as response, part.open("wb") as out:
        shutil.copyfileobj(response, out, 1 << 20)
    part.replace(dest)


def osm_data_date(pbf: Path) -> str | None:
    """The extract's replication timestamp, or None if the file has none."""
    with osmium.io.Reader(str(pbf), osmium.osm.osm_entity_bits.NOTHING) as reader:
        header = reader.header()
        value = header.get("osmosis_replication_timestamp") or header.get("timestamp")
    return value or None


def run(tool: str, config: Path, *args: str) -> None:
    print(f"Running {tool}", flush=True)
    subprocess.run([str(BIN_DIR / tool), "-c", str(config), *args], check=True)


def build(pbf: Path, out: Path, source: str) -> dict:
    out.mkdir(parents=True, exist_ok=True)
    work = out / "work"
    shutil.rmtree(work, ignore_errors=True)
    tile_dir = work / "tiles"
    tile_dir.mkdir(parents=True)
    tar = out / "tiles.tar"
    tar.unlink(missing_ok=True)

    config = valhalla.get_config(tile_extract="", tile_dir=tile_dir, verbose=True)
    config["mjolnir"]["tile_extract"] = str(tar.resolve())
    # The admin database gives tiles the country's driving side (left, in Sri Lanka).
    config["mjolnir"]["admin"] = str((work / "admin.sqlite").resolve())
    for unused in ("timezone", "landmarks", "traffic_extract", "transit_dir", "transit_feeds_dir"):
        config["mjolnir"][unused] = ""
    config_path = work / "valhalla.json"
    config_path.write_text(json.dumps(config))

    started = time.monotonic()
    run("valhalla_build_admins", config_path, str(pbf))
    run("valhalla_build_tiles", config_path, str(pbf))
    subprocess.run(
        [sys.executable, "-m", "valhalla.valhalla_build_extract", "-c", str(config_path), "-O"],
        check=True,
    )
    with tar.open("rb") as f:
        digest = hashlib.file_digest(f, "sha256").hexdigest()
    meta = {
        "osm_data_date": osm_data_date(pbf),
        "built_at": datetime.now(UTC).isoformat(timespec="seconds"),
        "source": source,
        "valhalla_version": valhalla.__version__,
        "size_bytes": tar.stat().st_size,
        "sha256": digest,
        "build_seconds": round(time.monotonic() - started, 1),
    }
    (out / "tiles.json").write_text(json.dumps(meta, indent=2) + "\n")
    shutil.rmtree(work)
    return meta


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pbf", type=Path, help="local .osm.pbf instead of downloading")
    parser.add_argument("--url", default=DEFAULT_PBF_URL)
    parser.add_argument("--out", type=Path, default=Path("data"))
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    pbf = args.pbf
    if pbf is None:
        pbf = args.out / args.url.rsplit("/", 1)[-1]
        download(args.url, pbf)
    print(json.dumps(build(pbf, args.out, args.pbf.name if args.pbf else args.url), indent=2))


if __name__ == "__main__":
    main()
