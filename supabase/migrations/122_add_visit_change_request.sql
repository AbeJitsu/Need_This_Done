-- Keep a customer's pending visit change separate from confirmed schedule,
-- payment consent, owner workflow revision and timeline. No backfill or grants.
-- Apply only after the disposable rehearsal and separate hosted approval.
-- Once applied, corrections are forward-only.
alter table public.projects
  add column visit_change_request jsonb,
  add constraint projects_visit_change_request_shape check (
    visit_change_request is null or (
      service is not distinct from 'visit-request'
      and user_id is not null
      and jsonb_typeof(visit_change_request) = 'object'
      and visit_change_request ?& array['id','kind','requestedAt']
      and visit_change_request - array['id','kind','requestedAt'] = '{}'::jsonb
      and coalesce(visit_change_request ->> 'id', '') ~ '^[0-9a-f-]{36}$'
      and coalesce(visit_change_request ->> 'kind', '') in ('reschedule','cancel')
      and jsonb_typeof(visit_change_request -> 'requestedAt') = 'string'
    )
  );
