# Truck-safe routing app

Working rules, goal and stack, copied from sections 0-2 of the build spec.

## 0. How to work (read first)

- Read this whole file before writing code. Then create `CLAUDE.md` containing sections 0, 1 and 2.
- Build **one phase at a time** (section 9). At the end of each phase, run its checks, report the results, and **stop until I approve**.
- Library and platform details below may have changed. Check current official docs before using Vercel Services, pyvalhalla, pyvroom, Supabase keys, MapLibre or Terra Draw. If a doc contradicts this spec, tell me before changing the design.
- If a phase 1 assumption fails, stop and report it with options. Do not silently switch engines or hosts.
- Never commit secrets. Keep them in `.env.local` (git-ignored) and Vercel environment variables. I enter the values myself. Commit only `.env.example`.
- Ask before deploying to production, creating paid resources, or running migrations against a database that holds data.
- Use made-up test data. Do not invent the client payload format; ask me for a sample.

## 1. Goal

Clients' trucks are being routed down roads that only cars can use, and truck routing is not available for Sri Lanka in our current optimizer (Google Route Optimization).

Build a web app where planners **blacklist roads and areas** (circle, polygon, polyline), then run route optimization that avoids them for the affected truck types.

Success: a job run with restrictions produces routes that cross none of them, and the user can compare it with the unrestricted result.

Do **not** call Google Maps APIs or show a Google map.

## 2. Stack and constraints

| Area | Choice |
|---|---|
| Frontend | React, TypeScript, Vite |
| Map | MapLibre GL JS, OpenFreeMap style |
| Drawing | Terra Draw with its MapLibre adapter |
| Backend | Python 3.12, FastAPI |
| Geometry | Shapely, pyproj (metric work in EPSG:32644) |
| Road routing | Valhalla in-process through `pyvalhalla`, costing `truck` |
| Optimizer | VROOM through `pyvroom` |
| Login and data | Supabase Auth, Postgres, PostGIS |
| Hosting | Vercel Services: `web` and `api` in one project |

Constraints:

- No separate routing server. Valhalla runs inside the Python function.
- Python function: 500 MB standard bundle (5 GB large functions beta, `VERCEL_SUPPORT_LARGE_FUNCTIONS=1`), 4.5 MB request body, 300 s default duration.
- `pyvroom` Linux wheels need glibc 2.34+. Confirm the Vercel runtime satisfies this.
- The function filesystem is read-only except `/tmp`.
- Coordinates are WGS84. GeoJSON and Valhalla polygons use `[lon, lat]`.

