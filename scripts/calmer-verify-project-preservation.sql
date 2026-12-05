-- Run before a reviewed migration and again before creating any test fixture.
-- Reads only public.projects and returns a compact proof, never the rows.
-- Matching counts, digest, and query timezone indicate old values are unchanged.
-- This is a preservation check, not an export or recoverable backup.
WITH existing_projects AS (
  SELECT id, to_jsonb(projects) - ARRAY[
    'visit_scheduled_start', 'visit_scheduled_end', 'visit_route_check',
    'visit_claim_digest', 'visit_claim_expires_at', 'visit_change_request'
  ] AS preexisting_values
  FROM public.projects
)
SELECT count(*) AS project_count,
  current_setting('TimeZone') AS query_timezone,
  encode(sha256(convert_to(
    coalesce(jsonb_agg(preexisting_values ORDER BY id), '[]'::jsonb)::text, 'UTF8'
  )), 'hex') AS row_fingerprint
FROM existing_projects;
