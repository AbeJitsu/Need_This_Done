-- Keep one atomic daily count/duration for the single-operator calendar.
-- This schema is not exposed through the Data API. No customer grants.
-- Backfill confirmed windows without changing their records. Verify invalid
-- states and concurrent confirmations on disposable Supabase. Roll forward
-- if a correction is needed after applying this reviewed migration.
create schema visit_internal;
revoke all on schema visit_internal from public, anon, authenticated;
grant usage on schema visit_internal to service_role;

create table visit_internal.daily_capacity (
  service_day date primary key,
  visit_count integer not null check (visit_count between 0 and 2),
  booked_seconds integer not null check (booked_seconds between 0 and 28800)
);
alter table visit_internal.daily_capacity enable row level security;
revoke all on visit_internal.daily_capacity from public, anon, authenticated;
grant select, insert, update on visit_internal.daily_capacity to service_role;

alter table public.projects add constraint projects_visit_schedule_eastern_day check (
  visit_scheduled_start is null or (
    (visit_scheduled_start at time zone 'America/New_York')::date =
    ((visit_scheduled_end - interval '1 microsecond') at time zone 'America/New_York')::date
    and extract(epoch from visit_scheduled_end - visit_scheduled_start) =
        trunc(extract(epoch from visit_scheduled_end - visit_scheduled_start))
  )
);

insert into visit_internal.daily_capacity (service_day, visit_count, booked_seconds)
select (visit_scheduled_start at time zone 'America/New_York')::date,
       count(*)::integer, sum(extract(epoch from visit_scheduled_end - visit_scheduled_start))::integer
from public.projects
where visit_scheduled_start is not null
group by 1;

create function visit_internal.apply_daily_capacity() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  before_day date;
  after_day date;
  before_seconds integer := 0;
  after_seconds integer := 0;
  delta record;
begin
  if tg_op <> 'INSERT' then
    if old.visit_scheduled_start is not null then
      before_day := (old.visit_scheduled_start at time zone 'America/New_York')::date;
      before_seconds := extract(epoch from old.visit_scheduled_end - old.visit_scheduled_start)::integer;
    end if;
  end if;
  if tg_op <> 'DELETE' then
    if new.visit_scheduled_start is not null then
      after_day := (new.visit_scheduled_start at time zone 'America/New_York')::date;
      after_seconds := extract(epoch from new.visit_scheduled_end - new.visit_scheduled_start)::integer;
    end if;
  end if;

  -- Update days in order to avoid reverse-order locks on moves. The guarded
  -- UPDATE rechecks latest totals after waiting on another owner's write.
  for delta in
    select changes.service_day, sum(changes.visits)::integer as visits,
           sum(changes.seconds)::integer as seconds
    from (values (before_day, -1, -before_seconds), (after_day, 1, after_seconds))
      as changes(service_day, visits, seconds)
    where changes.service_day is not null
    group by changes.service_day
    having sum(changes.visits) <> 0 or sum(changes.seconds) <> 0
    order by changes.service_day
  loop
    insert into visit_internal.daily_capacity (service_day, visit_count, booked_seconds)
    values (delta.service_day, 0, 0)
    on conflict (service_day) do nothing;

    update visit_internal.daily_capacity as capacity
    set visit_count = capacity.visit_count + delta.visits,
        booked_seconds = capacity.booked_seconds + delta.seconds
    where capacity.service_day = delta.service_day
      and capacity.visit_count + delta.visits between 0 and 2
      and capacity.booked_seconds + delta.seconds between 0 and 28800;
    if not found then
      raise exception using errcode = 'P0001', message = 'visit_daily_capacity_exceeded';
    end if;
  end loop;

  return null; -- AFTER trigger; the project's original operation is retained.
end;
$$;
revoke execute on function visit_internal.apply_daily_capacity() from public, anon, authenticated;

create trigger projects_guard_visit_daily_capacity
after insert or delete or update of visit_scheduled_start, visit_scheduled_end on public.projects
for each row execute function visit_internal.apply_daily_capacity();
