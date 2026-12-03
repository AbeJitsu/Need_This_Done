-- Protect drive time plus a separate 30-minute break from concurrent edits.
-- The test owner supplies map minutes. Store only the checked adjacent visit
-- and its window, never a lookup response or a customer location in this plan.
-- Rehearse on disposable Supabase; after application correct forward only.
alter table public.projects add column visit_route_check jsonb;
create index projects_visit_schedule_by_start on public.projects (visit_scheduled_start) where visit_scheduled_start is not null;

create function visit_internal.guard_visit_travel_gap() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  day_start timestamptz;
  day_end timestamptz;
  target_day date;
  neighbor record;
  drive_text text;
  gap_seconds numeric;
begin
  if new.visit_scheduled_start is null then
    return null;
  end if;
  target_day := (new.visit_scheduled_start at time zone 'America/New_York')::date;
  day_start := target_day::timestamp at time zone 'America/New_York';
  day_end := (target_day + 1)::timestamp at time zone 'America/New_York';

  -- The daily-capacity trigger runs first and creates the row. Fence same-day
  -- reschedules too, even when their duration/count delta was zero.
  update visit_internal.daily_capacity d set booked_seconds = d.booked_seconds
  where d.service_day = target_day;
  select p.id, p.visit_scheduled_start as starts, p.visit_scheduled_end as ends
  into neighbor from public.projects p
  where p.id <> new.id and p.visit_scheduled_start >= day_start and p.visit_scheduled_start < day_end
  limit 1;
  if not found then
    return null;
  end if;

  if new.visit_route_check ->> 'neighborId' is distinct from neighbor.id::text
    or (new.visit_route_check ->> 'start')::timestamptz is distinct from neighbor.starts
    or (new.visit_route_check ->> 'end')::timestamptz is distinct from neighbor.ends then
    raise exception using errcode = 'P0001', message = 'visit_route_check_stale';
  end if;
  drive_text := new.visit_route_check ->> 'driveMinutes';
  if drive_text is null or drive_text !~ '^[0-9]{1,3}$' or drive_text::integer > 180 then
    raise exception using errcode = 'P0001', message = 'visit_route_check_stale';
  end if;
  gap_seconds := extract(epoch from greatest(
    new.visit_scheduled_start - neighbor.ends, neighbor.starts - new.visit_scheduled_end
  ));
  if gap_seconds < (drive_text::integer + 30) * 60 then
    raise exception using errcode = 'P0001', message = 'visit_travel_gap_too_short';
  end if;
  return null;
end;
$$;
revoke execute on function visit_internal.guard_visit_travel_gap() from public, anon, authenticated;

create trigger projects_guard_visit_travel_gap
after insert or update of visit_scheduled_start, visit_scheduled_end, visit_route_check on public.projects
for each row execute function visit_internal.guard_visit_travel_gap();
