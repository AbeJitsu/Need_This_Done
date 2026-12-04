-- The routine returns a column named schedule_id. Use the existing unique
-- constraint by name so PostgreSQL cannot confuse that output variable with
-- the table column in ON CONFLICT. Preserve scheduler scope, grants and state.
-- Verify in disposable CI via SQL lint and the draft-only replay regression.
-- Any correction after application must be a forward migration.

create or replace function public.materialize_due_hermes_schedule_runs(
  target_owner_id uuid,
  target_limit integer default 20
)
returns table (schedule_run_id uuid, schedule_id uuid, scheduled_for timestamptz)
language plpgsql security definer set search_path = public as $$
declare schedule_row public.hermes_schedules;
declare due_at timestamptz;
declare next_at timestamptz;
declare local_now timestamp;
declare local_target timestamp;
declare inserted_id uuid;
begin
  if not public.private_worker_access() or target_owner_id is null or target_limit not between 1 and 50 then
    raise exception 'private_scheduler_required' using errcode = '42501';
  end if;

  for schedule_row in
    select * from public.hermes_schedules
    where owner_id = target_owner_id and status = 'active' and next_run_at <= now()
    order by next_run_at for update skip locked limit target_limit
  loop
    local_now := now() at time zone schedule_row.timezone;
    local_target := local_now::date + schedule_row.local_time;
    if local_target > local_now then
      due_at := ((local_now::date - 1) + schedule_row.local_time) at time zone schedule_row.timezone;
      next_at := local_target at time zone schedule_row.timezone;
    else
      due_at := local_target at time zone schedule_row.timezone;
      next_at := ((local_now::date + 1) + schedule_row.local_time) at time zone schedule_row.timezone;
    end if;

    insert into public.hermes_schedule_runs (schedule_id, owner_id, scheduled_for, request_snapshot)
    values (schedule_row.id, schedule_row.owner_id, due_at, schedule_row.request_template)
    on conflict on constraint hermes_schedule_runs_schedule_id_scheduled_for_key do nothing
    returning id into inserted_id;

    update public.hermes_schedules
      set next_run_at = next_at, last_materialized_at = now(), updated_at = now()
      where id = schedule_row.id;

    if inserted_id is not null then
      schedule_run_id := inserted_id;
      schedule_id := schedule_row.id;
      scheduled_for := due_at;
      return next;
    end if;
  end loop;
end;
$$;

revoke all on function public.materialize_due_hermes_schedule_runs(uuid,integer) from public, anon, authenticated;
grant execute on function public.materialize_due_hermes_schedule_runs(uuid,integer) to service_role;
