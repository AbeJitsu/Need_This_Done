-- Do not let a broad browser role expose an ordinary visit's private contact,
-- claim, or billing context. The scoped app routes use the server-only service
-- role. Legacy projects and request-only/rehearsal visits retain existing RLS.
-- Policy only: no row reads for backfill, rewrites, deletes, or new grants.
create policy "ordinary visit rows are server only" on public.projects
as restrictive
for all
to public
using (
  service is distinct from 'visit-request'
  or (intake_context ->> 'requestMode') is distinct from 'operational_visit_v1'
)
with check (
  service is distinct from 'visit-request'
  or (intake_context ->> 'requestMode') is distinct from 'operational_visit_v1'
);
