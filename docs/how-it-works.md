# How it works

How jobs are planned, how roads are blocked, and what the API logs. For setup, see the
[README](../README.md).

## Jobs

- Upload stops as CSV (the New job page has a template) or as JSON in the format of `POST /api/optimize`. Only the stops are read from a JSON file.
- CSV times are Sri Lanka time on the job's date. If the shift ends at or before its start time, it runs into the next day.
- Each job is planned twice, with and without the restrictions, and saved with a copy of the restrictions it used. The CSV export only holds the plan with restrictions.
- A job is `flagged` if its own check finds a route crossing a restriction, and `failed` if no plan could be made.
- Limits are in `api/app/routers/jobs.py`: 200 stops with one or two truck types, fewer with more, because each request has 300 seconds. 100 stops took 22 s and 200 took 93 s, with one truck type.
- Each person can start 10 jobs in 10 minutes. The limit is in the `start_job_run` database function.
- A job is refused while a blocked road it needs is marked "Check road".

## How blocking works

- Valhalla drops every road segment that touches an exclusion shape. Areas are used whole.
- A line becomes one small square per road segment, so crossing roads stay open. The square sits at the midpoint, or elsewhere on the segment if a bridge or another road is too close.
- A whole segment is blocked, junction to junction. A stop or depot anywhere on a blocked segment is refused, and the reason names the restriction.
- A line that ends where it began is an outline, so it is saved as an area and everything inside is blocked, including crossing roads. For a real loop road, choose "Block only the road along the line".
- A line follows one carriageway of a divided road. Draw a second line to block the other.
- Each finished route is checked again against every restriction in force, separately from the engine.

## Logs

The API writes one JSON line per request: route, status, time taken, user id, error code, and for jobs
their size and timings. It never logs tokens, emails, stop names or places. If someone reports
"Tell your admin this code", search the Vercel runtime logs for that code to find the full error.
