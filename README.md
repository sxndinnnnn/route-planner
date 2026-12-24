# Route Planner

A web app that plans truck routes in Sri Lanka around the roads and areas trucks cannot use.

- **Restrictions:** admins draw blocked roads, areas and circles on a map, for all truck types or only some, always or between two dates.
- **Jobs:** planners upload the day's stops as CSV or JSON. The app assigns stops to trucks, orders them, and keeps to time windows, loads, and each truck's height, width, length and weight.
- **Comparison:** every job is planned with and without the restrictions, and each finished route is checked again for crossings.
- **Export:** the plan downloads as CSV or JSON.

There is no Google-style endpoint: other systems can call `POST /api/optimize` as a signed-in user.
[docs/how-it-works.md](docs/how-it-works.md) explains the planning, the blocking and the logs.

## Built with

| Part | Tools |
|---|---|
| Website | React, TypeScript, Vite, MapLibre GL JS, Terra Draw, Motion |
| API | Python 3.12, FastAPI, Shapely |
| Routing | Valhalla (`pyvalhalla`) for truck roads, VROOM (`pyvroom`) for assigning and ordering stops |
| Data and sign-in | Supabase: Postgres, PostGIS, Auth |
| Maps | OpenStreetMap data, OpenFreeMap street map |
| Hosting | Vercel: `web` and `api` as two services of one project |

## Folders

```text
api/                  the API
  app/                sign-in check, database calls, logs
    routers/          one file per group of endpoints
    routing/          travel times, planning, blocking, and the final check
  tests/
web/                  the website
  src/components/     parts shared by pages
  src/lib/            data, times, files, theme
  src/map/            the street map and what is drawn on it
  src/pages/          one file per page
  e2e/                browser tests
scripts/              build, upload and download the road data; measure speed
supabase/migrations/  database tables and access rules, in order
docs/                 how it works
.env.example          every setting, without values
vercel.json           hosting
```

## Run it on your computer

You need [uv](https://docs.astral.sh/uv/) (it installs Python 3.12 itself), Node 22.22 or newer, and
Docker, running. Linux needs glibc 2.34 or newer, such as Ubuntu 22.04. Run each block from the
repository's main folder.

**1. Install the website's packages**

```bash
npm --prefix web install
```

**2. Start the database.** This runs Supabase in Docker with the migrations applied, and prints its URL and keys. They only work on your computer.

```bash
npx supabase start
```

**3. Fill in the settings**

```bash
cp .env.example .env.local
```

| Setting in `.env.local` | Local value |
|---|---|
| `SUPABASE_URL`, `VITE_SUPABASE_URL` | `API_URL` from step 2 |
| `SUPABASE_ANON_KEY`, `VITE_SUPABASE_ANON_KEY` | `PUBLISHABLE_KEY` from step 2 |
| `VALHALLA_TILE_PATH` | leave as it is |
| `BLOB_READ_WRITE_TOKEN` | leave empty |

To see the values from step 2 again:

```bash
npx supabase status -o env
```

**4. Build the road data.** This downloads Sri Lanka from Geofabrik and writes `data/tiles.tar`. Do it once.

```bash
uv run --project api python scripts/build_tiles.py
```

**5. Start the API**

```bash
cd api && uv run --env-file ../.env.local uvicorn app.main:app --port 8000
```

**6. Start the website**, in a second terminal, then open <http://127.0.0.1:5173>

```bash
npm --prefix web run dev
```

**7. Create your login.** Nobody can sign themselves up, so invite yourself. Put `SECRET_KEY` from step 2 in place of `YOUR_LOCAL_SECRET_KEY`:

```bash
curl http://127.0.0.1:54321/auth/v1/invite -H "apikey: YOUR_LOCAL_SECRET_KEY" -H "Content-Type: application/json" -d '{"email":"admin@example.com"}'
```

Local emails never leave your computer. Open the invite at <http://127.0.0.1:54324>, follow its link
and choose a password. Then make yourself an admin:

```bash
docker exec supabase_db_route-planner psql -U postgres -c "update profiles set role = 'admin' where user_id = (select id from auth.users where email = 'admin@example.com')"
```

**8. Try a job.** Reload the website, add a truck type, then open **Jobs** and start a new one. The page has a CSV template.

To stop the database and keep its data:

```bash
npx supabase stop
```

## Tests

Tests build their own small road network, so they do not need step 4. They need the local Supabase
running. Stop the API and website first, and run the two suites one after the other: they share the
database.

```bash
cd api && REQUIRE_SUPABASE=1 uv run pytest
```

```bash
cd web && npx playwright install chromium && npm run e2e
```

Without `REQUIRE_SUPABASE=1`, the tests that need the database are skipped when it is not running.
To check the Python code style:

```bash
cd api && uvx ruff check . ../scripts
```

## Put it online

### 1. Supabase

Create a new project, then:

1. **Database:** run each file in `supabase/migrations/`, in name order, in the SQL Editor. The first one turns on PostGIS itself. Every table stays closed until a rule in that file opens it.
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

### 2. Vercel

1. Import the GitHub repository as a new project and keep the root directory as it is. `vercel.json` sets up both services.
2. Under **Storage**, create a **private** Blob store and connect it to the project. That adds `BLOB_READ_WRITE_TOKEN`.
3. Under **Settings > Environment Variables**, add these for Production and Preview:

| Setting | Value | Why |
|---|---|---|
| `SUPABASE_URL`, `VITE_SUPABASE_URL` | the project URL, twice | the API and the website each read their own |
| `SUPABASE_ANON_KEY`, `VITE_SUPABASE_ANON_KEY` | the **publishable** key, twice | safe in a browser; the database rules do the protecting |
| `VERCEL_SUPPORT_LARGE_FUNCTIONS` | `1` | libraries alone are about 430 MB of the 500 MB limit |

Leave `VALHALLA_TILE_PATH` out: online, the API uses the road data its build downloads. The API runs
in Mumbai (`bom1` in `vercel.json`); keep the database near it.

### 3. Road data

Build it as in step 4 of the local setup. Put the Blob store's token in `BLOB_READ_WRITE_TOKEN` in
`.env.local`, then upload:

```bash
uv run --project api --env-file .env.local python scripts/upload_tiles.py
```

Deploy again, because each build downloads the newest upload. From then on, every push to `main`
updates the live site. To check it, open `/api/health` on your address: it shows the date of the road data.

To update the road data later, build, upload and deploy again. Blocked roads are then marked "Check
road", and jobs that need them are refused, until an admin opens each one, chooses Edit and saves.
That matches the line to the new roads.

To measure how long a job takes on your computer:

```bash
uv run --project api python scripts/benchmark.py --stops 100
```

## Secrets

- Real values belong in `.env.local`, which git ignores, and in Vercel's environment variables. Only `.env.example`, without values, is committed.
- The app never needs Supabase's **secret** (or `service_role`) key. It skips every access rule, so do not add it to Vercel. The API acts as the signed-in user, so the database rules apply to it too.
- `BLOB_READ_WRITE_TOKEN` is secret. The publishable key is not.
- If a secret is ever committed, replace it at the provider. Deleting the file is not enough, because git keeps the old version.

## Common problems

| What you see | What to do |
|---|---|
| "Road data is not installed on the server" | Build the road data (step 4) and check `VALHALLA_TILE_PATH` |
| "The server is missing its ... setting" | Fill it in in `.env.local`, or in Vercel, then restart or deploy again |
| "Your account has no access" | The login has no profile. Delete the user in Supabase and invite them again |
| "Your session is not valid" right after signing in | Use an asymmetric signing key in Supabase (step 4 of its setup) |
| Port 8000 or 5173 is already in use | Stop the other copy of the API or website |
| An invite email never arrives | Online: set up your own SMTP server. Locally: look at <http://127.0.0.1:54324> |
