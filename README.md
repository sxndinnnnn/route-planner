# Truck-safe routing

Plans truck routes in Sri Lanka that avoid roads and areas your planners block.
Phase 1 (routing proof) is built: there is no login, database or website yet.

## Develop

Needs [uv](https://docs.astral.sh/uv/). Tests build their own small road network, so no download is needed.

```bash
cd api && uv sync && uv run pytest
```

## Road data

```bash
uv run --project api python scripts/build_tiles.py
```

This downloads the Geofabrik extract and writes `data/tiles.tar` and `data/tiles.json`. Then, with `BLOB_READ_WRITE_TOKEN` set:

```bash
uv run --project api python scripts/upload_tiles.py
```

Redeploy to pick up new tiles: the api service's build command runs `scripts/fetch_tiles.py`.
After changing road data, line restrictions need their cuts made again (phase 3).

Measure a job on local tiles:

```bash
uv run --project api python scripts/benchmark.py --stops 100
```

## Deploy settings (Vercel)

| Setting | Value | Why |
|---|---|---|
| `BLOB_READ_WRITE_TOKEN` | from a **private** Blob store | the build downloads the tiles |
| `VERCEL_SUPPORT_LARGE_FUNCTIONS` | `1` | libraries alone are about 430 MB of the 500 MB limit |
| `ENABLE_BENCHMARK` | `1`, previews only | turns on `GET /api/benchmark`, which has no login; remove after phase 1 |

## How blocking works

- Valhalla drops every road segment that touches an exclusion shape. Areas are used whole.
- A line becomes one small square per road segment, so crossing roads stay open. The square sits at the midpoint, or elsewhere on the segment if a bridge or another road is too close.
- A whole segment is blocked, junction to junction. A stop or depot anywhere on a blocked segment is refused, and the reason names the restriction.
- A line follows one carriageway of a divided road. Draw a second line to block the other.
- Each finished route is checked again against every restriction in force, separately from the engine.
