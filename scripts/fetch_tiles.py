"""Download the current tiles from Vercel Blob into api/data.

Runs as the api service's build command, so the tiles ship inside the function.
"""
from __future__ import annotations

import hashlib
import json
from pathlib import Path

from vercel.blob import sync as blob

LATEST = "tiles/latest.json"
TARGET = Path(__file__).resolve().parents[1] / "api" / "data"


def fetch(target: Path) -> dict:
    meta = json.loads(blob.get_blob(LATEST, access="private").body)
    target.mkdir(parents=True, exist_ok=True)
    part = target / "tiles.tar.part"
    digest = hashlib.sha256()
    with blob.stream_blob(meta["pathname"], access="private") as chunks, part.open("wb") as out:
        for chunk in chunks:
            digest.update(chunk)
            out.write(chunk)
    if digest.hexdigest() != meta["sha256"]:
        part.unlink()
        raise SystemExit("Downloaded tiles are damaged (checksum mismatch).")
    part.replace(target / "tiles.tar")
    (target / "tiles.json").write_text(json.dumps(meta, indent=2) + "\n")
    return meta


if __name__ == "__main__":
    meta = fetch(TARGET)
    print(f"Tiles ready: OSM data {meta['osm_data_date']}, {meta['size_bytes'] / 1e6:.0f} MB")
