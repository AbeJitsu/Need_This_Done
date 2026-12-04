-- Prepare one-use appointment account invitations on the existing project.
-- No backfill, raw links, new browser grants or changes to project policies.
-- Verify against disposable Supabase before any separate hosted review.
-- Once applied, corrections are forward-only.
alter table public.projects
  add column visit_claim_digest text,
  add column visit_claim_expires_at timestamptz,
  add constraint projects_visit_claim_shape check (
    (visit_claim_digest is null and visit_claim_expires_at is null)
    or (
      service is not distinct from 'visit-request'
      and user_id is null
      and visit_claim_digest is not null and visit_claim_digest ~ '^[0-9a-f]{64}$'
      and visit_claim_expires_at is not null and isfinite(visit_claim_expires_at)
    )
  );

-- The server verifies the Supabase session and its confirmed email. Use one
-- conditional UPDATE so two requests cannot both bind or consume the same
-- invitation. An expired invitation cannot be accepted by a delayed request.
create function public.claim_visit_request(
  p_reference uuid, p_user uuid, p_verified_email text, p_digest text
) returns boolean
language sql volatile security invoker
set search_path = ''
as $$
  with claimed as (
    update public.projects p
    set user_id = p_user, visit_claim_digest = null, visit_claim_expires_at = null
    where p.id = p_reference
      and p.service = 'visit-request'
      and p.intake_context ->> 'kind' = 'visit_request'
      and p_user is not null and p.user_id is null
      and p.email = p_verified_email
      and p.visit_claim_digest = p_digest
      and p.visit_claim_expires_at > clock_timestamp()
    returning p.id
  )
  select exists (select 1 from claimed);
$$;

revoke execute on function public.claim_visit_request(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.claim_visit_request(uuid, uuid, text, text) to service_role;
