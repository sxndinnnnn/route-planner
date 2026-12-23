-- Store a finished job with its stops and routes in one step, so a job can never be
-- saved without the routes it claims. Security invoker (the default): the caller's
-- row-level security applies, and created_by is always the caller.
create function public.save_job(job jsonb, stops jsonb, routes jsonb) returns uuid
language plpgsql set search_path = ''
as $$
declare
  saved uuid;
  j public.jobs := jsonb_populate_record(null::public.jobs, job);
begin
  insert into public.jobs (status, input, restrictions_snapshot, tiles_date, summary, error)
    values (j.status, j.input, j.restrictions_snapshot, j.tiles_date, j.summary, j.error)
    returning id into saved;
  insert into public.job_stops (job_id, ref, lat, lon, demand, service_s, window_start,
      window_end, status, unassigned_reason)
    select saved, s.ref, s.lat, s.lon, s.demand, s.service_s, s.window_start,
      s.window_end, s.status, s.unassigned_reason
    from jsonb_populate_recordset(null::public.job_stops, stops) s;
  insert into public.job_routes (job_id, variant, vehicle_ref, stop_order, geom, distance_m,
      duration_s, violations)
    select saved, r.variant, r.vehicle_ref, r.stop_order, r.geom, r.distance_m,
      r.duration_s, r.violations
    from jsonb_populate_recordset(null::public.job_routes, routes) r;
  return saved;
end $$;

revoke execute on function public.save_job from public, anon;
grant execute on function public.save_job to authenticated;
