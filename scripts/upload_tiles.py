"""Upload data/tiles.tar to a private Vercel Blob store.

    BLOB_READ_WRITE_TOKEN=... python scripts/upload_tiles.py

Each build gets its own name. tiles/latest.json, written last, says which one
to use, so a failed upload never breaks the current version.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

from vercel.blob import sync as blob

LATEST = "tiles/latest.json"


def upload(folder: Path) -> dict:
    tar = folder / "tiles.tar"
    meta = json.loads((folder / "tiles.json").read_text())
    if tar.stat().st_size != meta["size_bytes"]:
        raise SystemExit("tiles.tar does not match tiles.json. Run build_tiles.py again.")
    meta["pathname"] = f"tiles/{meta['sha256'][:16]}.tar"
    with tar.open("rb") as body:
        blob.put_blob(
            meta["pathname"], body, access="private", content_length=meta["size_bytes"],
            content_type="application/x-tar", allow_overwrite=True,
        )
    blob.put_blob(
        LATEST, json.dumps(meta, indent=2).encode(), access="private",
        content_type="application/json", allow_overwrite=True, cache_control_max_age=60,
    )
    return meta


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", type=Path, default=Path("data"))
    print(json.dumps(upload(parser.parse_args().data), indent=2))
