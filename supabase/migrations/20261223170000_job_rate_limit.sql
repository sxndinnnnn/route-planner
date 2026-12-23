-- One row per started job, to limit how often one person can start one. Kept in the
-- database because the API runs as several separate instances.
create table public.job_runs (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade
);
create index on public.job_runs (user_id, created_at);

alter table public.job_runs enable row level security;
revoke all on public.job_runs from anon, authenticated;
-- created_at is left out, so nobody can backdate a run.
grant select, delete, insert (user_id) on public.job_runs to authenticated;
create policy "read own" on public.job_runs
  for select to authenticated using (user_id = (select auth.uid()));
create policy "members add own" on public.job_runs
  for insert to authenticated
  with check ((select private.is_member()) and user_id = (select auth.uid()));
create policy "clear own old runs" on public.job_runs
  for delete to authenticated
  using (user_id = (select auth.uid()) and created_at < now() - interval '1 day');

-- Returns 0 and counts the run, or the seconds to wait. The lock makes requests from the
-- same person take turns, so sending many at once does not get around the limit.
create function public.start_job_run() returns integer
language plpgsql set search_path = ''
as $$
declare
  most constant integer := 10;
  period constant interval := '10 minutes';
  me constant uuid := auth.uid();
  oldest timestamptz;
begin
  perform pg_advisory_xact_lock(hashtextextended('job_runs:' || me::text, 0));
  delete from public.job_runs where user_id = me and created_at < now() - interval '1 day';
  -- The run that has to age out before another one fits.
  select created_at into oldest from public.job_runs
    where user_id = me and created_at > now() - period
    order by created_at desc offset most - 1 limit 1;
  if oldest is not null then
    return greatest(1, ceil(extract(epoch from oldest + period - now())));
  end if;
  insert into public.job_runs (user_id) values (me);
  return 0;
end $$;

revoke execute on function public.start_job_run from public, anon;
grant execute on function public.start_job_run to authenticated;
