-- Store the agreed visit window on the existing private project row.
-- No backfill, new grants, new table or changes to project access policies.
-- Verify a concurrent scheduling conflict and a successful adjacent window
-- on disposable Supabase. Corrections after application are forward-only.
alter table public.projects
  add column visit_scheduled_start timestamptz,
  add column visit_scheduled_end timestamptz,
  add constraint projects_visit_schedule_window check (
    (visit_scheduled_start is null and visit_scheduled_end is null)
    or (
      service is not distinct from 'visit-request'
      and visit_scheduled_start is not null and visit_scheduled_end is not null
      and isfinite(visit_scheduled_start) and isfinite(visit_scheduled_end)
      and visit_scheduled_end - visit_scheduled_start between interval '1 hour' and interval '8 hours'
    )
  ),
  -- A half-open UTC range allows back-to-back slots, not overlapping slots.
  add constraint projects_visit_schedule_no_overlap exclude using gist
    ((tstzrange(visit_scheduled_start, visit_scheduled_end, '[)')) with &&)
    where (visit_scheduled_start is not null);
