-- Save a restriction with its truck types and road cuts in one step, so a failure
-- can never leave a line without cuts or a truck type missing.

begin;

-- Which road data the cuts were made from. Older cuts must be made again.
alter table public.restrictions add column cuts_tiles_date timestamptz;

-- Security invoker (the default): the caller's row-level security applies.
create function public.save_restriction(
  restriction jsonb, vehicle_type_ids uuid[], cuts jsonb, restriction_id uuid default null
) returns uuid
language plpgsql set search_path = ''
as $$
declare
  saved uuid;
  r public.restrictions := jsonb_populate_record(null::public.restrictions, restriction);
begin
  if restriction_id is null then
    insert into public.restrictions (name, reason, shape, geom, radius_m, blocks_all_types,
      active, valid_from, valid_to, cuts_tiles_date)
    values (r.name, r.reason, r.shape, r.geom, r.radius_m, r.blocks_all_types,
      r.active, r.valid_from, r.valid_to, r.cuts_tiles_date)
    returning id into saved;
  else
    update public.restrictions t set
      name = r.name, reason = r.reason, shape = r.shape, geom = r.geom, radius_m = r.radius_m,
      blocks_all_types = r.blocks_all_types, active = r.active, valid_from = r.valid_from,
      valid_to = r.valid_to, cuts_tiles_date = r.cuts_tiles_date
    where t.id = restriction_id
    returning t.id into saved;
    if saved is null then
      return null;
    end if;
    delete from public.restriction_vehicle_types t where t.restriction_id = saved;
    delete from public.restriction_cuts t where t.restriction_id = saved;
  end if;

  insert into public.restriction_vehicle_types (restriction_id, vehicle_type_id)
    select saved, v from unnest(vehicle_type_ids) v;
  insert into public.restriction_cuts (restriction_id, geom)
    select saved, extensions.st_geomfromgeojson(c) from jsonb_array_elements(cuts) c;
  return saved;
end $$;

revoke execute on function public.save_restriction from public, anon;
grant execute on function public.save_restriction to authenticated;

commit;
