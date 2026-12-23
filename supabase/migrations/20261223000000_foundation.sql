-- Tables, roles and row-level security for the truck-safe routing app.
-- Row-level security is the second check: the API checks roles too, but nothing
-- here relies on that, because signed-in users can also reach these tables directly.

begin;

create extension if not exists postgis with schema extensions;

-- New objects in public stay closed until a grant below opens them.
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;

-- Helpers live in a schema that the Supabase Data API does not expose.
create schema private;
revoke all on schema private from public;
grant usage on schema private to authenticated;

-- ---------------------------------------------------------------- profiles

create type public.app_role as enum ('admin', 'planner');

create table public.profiles (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  user_id uuid not null unique references auth.users (id) on delete cascade,
  full_name text not null default '',
  role public.app_role not null default 'planner'
);

-- The caller's role, or null for someone without a profile. Security definer,
-- because the policies on profiles would otherwise call themselves.
create function private.my_role() returns public.app_role
language sql stable security definer set search_path = ''
as $$ select role from public.profiles where user_id = auth.uid() $$;

create function private.is_member() returns boolean
language sql stable set search_path = ''
as $$ select private.my_role() is not null $$;

create function private.is_admin() returns boolean
language sql stable set search_path = ''
as $$ select coalesce(private.my_role() = 'admin', false) $$;

-- Every new user starts as a planner. The role never comes from user metadata,
-- which users can edit themselves.
create function private.create_profile() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.profiles (user_id, full_name)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'full_name', ''));
  return new;
end $$;

create trigger create_profile after insert on auth.users
  for each row execute function private.create_profile();

insert into public.profiles (user_id, full_name)
  select id, coalesce(raw_user_meta_data ->> 'full_name', '') from auth.users;

create function private.set_updated_at() returns trigger
language plpgsql set search_path = ''
as $$ begin new.updated_at = now(); return new; end $$;

revoke execute on all functions in schema private from public;
grant execute on function private.my_role(), private.is_member(), private.is_admin()
  to authenticated;

-- ------------------------------------------- vehicle types and restrictions

create table public.vehicle_types (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  name text not null unique check (btrim(name) <> ''),
  height_m double precision not null check (height_m > 0 and height_m <= 10),
  width_m double precision not null check (width_m > 0 and width_m <= 10),
  length_m double precision not null check (length_m > 0 and length_m <= 50),
  weight_t double precision not null check (weight_t > 0 and weight_t <= 100),
  active boolean not null default true
);

create table public.restrictions (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  name text not null check (btrim(name) <> ''),
  reason text not null default '',
  shape text not null,
  geom extensions.geometry(Geometry, 4326) not null check (extensions.st_isvalid(geom)),
  radius_m double precision,
  blocks_all_types boolean not null default true,
  active boolean not null default true,
  valid_from timestamptz,
  valid_to timestamptz,
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  constraint shape_matches_geometry check (
    case shape
      when 'circle' then extensions.geometrytype(geom) = 'POINT'
        and radius_m is not null and radius_m > 0
      when 'polygon' then extensions.geometrytype(geom) = 'POLYGON' and radius_m is null
      when 'line' then extensions.geometrytype(geom) = 'LINESTRING' and radius_m is null
      else false
    end
  ),
  constraint dates_in_order check (valid_to > valid_from)
);
create index on public.restrictions using gist (geom);
create index on public.restrictions (created_by);

create trigger set_updated_at before update on public.restrictions
  for each row execute function private.set_updated_at();

create table public.restriction_vehicle_types (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  restriction_id uuid not null references public.restrictions (id) on delete cascade,
  -- No cascade: deleting a truck type must not silently lift a restriction.
  vehicle_type_id uuid not null references public.vehicle_types (id),
  unique (restriction_id, vehicle_type_id)
);
create index on public.restriction_vehicle_types (vehicle_type_id);

create table public.restriction_cuts (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  restriction_id uuid not null references public.restrictions (id) on delete cascade,
  geom extensions.geometry(Polygon, 4326) not null check (extensions.st_isvalid(geom))
);
create index on public.restriction_cuts (restriction_id);

-- -------------------------------------------------------------------- jobs

create table public.jobs (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  status text not null check (status in ('done', 'flagged', 'failed')),
  input jsonb not null,
  restrictions_snapshot jsonb not null default '[]',
  tiles_date timestamptz,
  summary jsonb,
  error text,
  created_by uuid default auth.uid() references auth.users (id) on delete set null
);
create index on public.jobs (created_at desc);
create index on public.jobs (created_by);

create table public.job_stops (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  job_id uuid not null references public.jobs (id) on delete cascade,
  ref text not null,
  lat double precision not null check (lat between -90 and 90),
  lon double precision not null check (lon between -180 and 180),
  demand integer not null default 0 check (demand >= 0),
  service_s integer not null default 0 check (service_s >= 0),
  window_start timestamptz,
  window_end timestamptz,
  status text not null check (status in ('assigned', 'unassigned')),
  unassigned_reason text,
  unique (job_id, ref)
);

create table public.job_routes (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  job_id uuid not null references public.jobs (id) on delete cascade,
  variant text not null check (variant in ('restricted', 'baseline')),
  vehicle_ref text not null,
  stop_order jsonb not null,
  geom extensions.geometry(LineString, 4326) not null,
  distance_m double precision not null check (distance_m >= 0),
  duration_s double precision not null check (duration_s >= 0),
  violations jsonb not null default '[]',
  unique (job_id, variant, vehicle_ref)
);

-- ------------------------------------------------- grants and row security

revoke all on all tables in schema public from anon, authenticated;

alter table public.profiles enable row level security;
alter table public.vehicle_types enable row level security;
alter table public.restrictions enable row level security;
alter table public.restriction_vehicle_types enable row level security;
alter table public.restriction_cuts enable row level security;
alter table public.jobs enable row level security;
alter table public.job_stops enable row level security;
alter table public.job_routes enable row level security;

-- Profiles: people see their own, admins see all and set name and role.
-- Admins cannot change their own, so there is always an admin left.
grant select on public.profiles to authenticated;
grant update (full_name, role) on public.profiles to authenticated;
create policy "read own profile, admins read all" on public.profiles
  for select to authenticated
  using (user_id = (select auth.uid()) or (select private.is_admin()));
create policy "admins change other profiles" on public.profiles
  for update to authenticated
  using ((select private.is_admin()) and user_id <> (select auth.uid()))
  with check ((select private.is_admin()) and user_id <> (select auth.uid()));

-- Vehicle types and restrictions: every member reads, only admins write.
-- Truck types are switched off with "active", not deleted.
grant select, insert, update on public.vehicle_types to authenticated;
grant select, insert, update, delete on public.restrictions, public.restriction_vehicle_types,
  public.restriction_cuts to authenticated;

create policy "members read" on public.vehicle_types
  for select to authenticated using ((select private.is_member()));
create policy "admins insert" on public.vehicle_types
  for insert to authenticated with check ((select private.is_admin()));
create policy "admins update" on public.vehicle_types
  for update to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));

create policy "members read" on public.restrictions
  for select to authenticated using ((select private.is_member()));
create policy "admins insert" on public.restrictions
  for insert to authenticated
  with check ((select private.is_admin()) and created_by = (select auth.uid()));
create policy "admins update" on public.restrictions
  for update to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));
create policy "admins delete" on public.restrictions
  for delete to authenticated using ((select private.is_admin()));

create policy "members read" on public.restriction_vehicle_types
  for select to authenticated using ((select private.is_member()));
create policy "admins write" on public.restriction_vehicle_types
  for all to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));

create policy "members read" on public.restriction_cuts
  for select to authenticated using ((select private.is_member()));
create policy "admins write" on public.restriction_cuts
  for all to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));

-- Jobs: every member reads and creates, nobody edits or deletes a saved job.
grant select, insert on public.jobs, public.job_stops, public.job_routes to authenticated;

create policy "members read" on public.jobs
  for select to authenticated using ((select private.is_member()));
create policy "members create their own" on public.jobs
  for insert to authenticated
  with check ((select private.is_member()) and created_by = (select auth.uid()));

create policy "members read" on public.job_stops
  for select to authenticated using ((select private.is_member()));
create policy "members add to their own jobs" on public.job_stops
  for insert to authenticated
  with check ((select private.is_member()) and exists (
    select 1 from public.jobs j where j.id = job_id and j.created_by = (select auth.uid())));

create policy "members read" on public.job_routes
  for select to authenticated using ((select private.is_member()));
create policy "members add to their own jobs" on public.job_routes
  for insert to authenticated
  with check ((select private.is_member()) and exists (
    select 1 from public.jobs j where j.id = job_id and j.created_by = (select auth.uid())));

commit;
