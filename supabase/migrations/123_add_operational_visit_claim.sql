-- Default-off ordinary appointment claim. No backfill, invitation issuance,
-- provider changes, or browser grants. Keep the local helper unchanged.
create function public.claim_operational_visit_request(
  p_reference uuid, p_user uuid, p_verified_email text, p_digest text
) returns boolean
language sql volatile security invoker
set search_path = ''
as $$
  with claimed as (
    update public.projects p
    set user_id = p_user, visit_claim_digest = null, visit_claim_expires_at = null,
        updated_at = clock_timestamp()
    where p.id = p_reference
      and p.service = 'visit-request'
      and p.intake_context ->> 'kind' = 'visit_request'
      and p.intake_context ->> 'requestMode' = 'operational_visit_v1'
      and p_user is not null and p.user_id is null
      and p.email = p_verified_email
      and p.visit_claim_digest = p_digest
      and p.visit_claim_expires_at > clock_timestamp()
    returning p.id
  )
  select exists (select 1 from claimed);
$$;

revoke execute on function public.claim_operational_visit_request(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.claim_operational_visit_request(uuid, uuid, text, text) to service_role;
