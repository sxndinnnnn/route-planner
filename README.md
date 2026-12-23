# Truck-safe routing

Plans truck routes in Sri Lanka that avoid roads and areas your planners block.
Phases 1 to 4 are built: the routing engine, database, login, roles, truck types, drawing
restrictions on a map, and running jobs. Phase 5 has logging and rate limits; its
Google-style endpoint waits for sample requests.

## Develop

Needs [uv](https://docs.astral.sh/uv/), Node 22 and Docker. This starts a local Supabase with the
migrations applied, and prints its URL and keys:

```bash
npx supabase start
```

Copy `.env.example` to `.env.local` and fill in `API_URL` and `PUBLISHABLE_KEY` from that output. Then start the API and the website, each in its own terminal:

```bash
cd api && uv run --env-file ../.env.local uvicorn app.main:app --port 8000
```

```bash
cd web && npm install && npm run dev
```

Local emails, such as invites, land at <http://127.0.0.1:54324>.

Tests build their own small road network. The role tests are skipped unless Supabase is running;
`REQUIRE_SUPABASE=1` makes that a failure instead. Run the two suites one after the other: they
share the local database.

```bash
cd api && REQUIRE_SUPABASE=1 uv run pytest
```

```bash
cd web && npx playwright install chromium && npm run e2e
```

## Set up the hosted Supabase project

1. **Database:** run each file in `supabase/migrations/`, in name order, in the SQL Editor of a new, empty project. The first one turns on PostGIS itself. Every table stays closed until a rule in that file opens it.
2. **Authentication > Sign In / Providers:** turn off "Allow new users to sign up". Set the minimum password length to 10.
3. **Authentication > URL Configuration:** set the Site URL to the website's address. Invites always open the Site URL. Add every other address you use, ending in `/**`, to the redirect list.
4. **Settings > JWT signing keys:** the key in use must be asymmetric (ECC or RSA). The API refuses tokens signed with the legacy shared secret.
5. **Email:** without your own SMTP server, Supabase only emails members of your Supabase team, and only a few an hour. Set one up under Authentication before inviting planners.
6. **First admin:** invite yourself under Authentication > Users, then run this in the SQL Editor:

```sql
update public.profiles set role = 'admin'
where user_id = (select id from auth.users where email = 'you@example.com');
```

Everyone starts as a planner. Admins can change anyone's role except their own, so one admin always
remains. To remove someone, delete them under Authentication > Users.

## Road data

```bash
uv run --project api python scripts/build_tiles.py
```

This downloads the Geofabrik extract and writes `data/tiles.tar` and `data/tiles.json`. Then, with `BLOB_READ_WRITE_TOKEN` set:

```bash
uv run --project api python scripts/upload_tiles.py
```

Redeploy to pick up new tiles: the api service's build command runs `scripts/fetch_tiles.py`.
After new road data, blocked roads are marked "Check road" until an admin opens each one, chooses
Edit and saves. That matches the line to the new roads.

Measure a job on local tiles:

```bash
uv run --project api python scripts/benchmark.py --stops 100
```

## Deploy settings (Vercel)

| Setting | Value | Why |
|---|---|---|
| `BLOB_READ_WRITE_TOKEN` | from a **private** Blob store | the build downloads the tiles |
| `VERCEL_SUPPORT_LARGE_FUNCTIONS` | `1` | libraries alone are about 430 MB of the 500 MB limit |
| `SUPABASE_URL`, `VITE_SUPABASE_URL` | the project URL, twice | the API and the website each read their own |
| `SUPABASE_ANON_KEY`, `VITE_SUPABASE_ANON_KEY` | the **publishable** key, twice | safe in a browser; the database rules do the protecting |

`SUPABASE_SERVICE_ROLE_KEY` is not used: the API acts as the signed-in user, so the database rules
apply to it too.

The API runs in Mumbai (`bom1` in `vercel.json`), next to the database.

## Jobs

- Upload stops as CSV (the New job page has a template) or as JSON in the format of `POST /api/optimize`. Only the stops are read from a JSON file.
- CSV times are Sri Lanka time on the job's date. If the shift ends at or before its start time, it runs into the next day.
- Each job is planned twice, with and without the restrictions, and saved with a copy of the restrictions it used. The CSV export only holds the plan with restrictions.
- A job is `flagged` if its own check finds a route crossing a restriction, and `failed` if no plan could be made.
- Limits are in `api/app/routers/jobs.py`: 200 stops with one or two truck types, fewer with more, because each request has 300 seconds. 100 stops took 22 s and 200 took 93 s, with one truck type.
- Each person can start 10 jobs in 10 minutes. The limit is in the `start_job_run` database function.
- A job is refused while a blocked road it needs is marked "Check road".

## Logs

The API writes one JSON line per request: route, status, time taken, user id, error code, and for jobs
their size and timings. It never logs tokens, emails, stop names or places. If someone reports
"Tell your admin this code", search the Vercel runtime logs for that code to find the full error.

## How blocking works

- Valhalla drops every road segment that touches an exclusion shape. Areas are used whole.
- A line becomes one small square per road segment, so crossing roads stay open. The square sits at the midpoint, or elsewhere on the segment if a bridge or another road is too close.
- A whole segment is blocked, junction to junction. A stop or depot anywhere on a blocked segment is refused, and the reason names the restriction.
- A line that ends where it began is an outline, so it is saved as an area and everything inside is blocked, including crossing roads. For a real loop road, choose "Block only the road along the line".
- A line follows one carriageway of a divided road. Draw a second line to block the other.
- Each finished route is checked again against every restriction in force, separately from the engine.
