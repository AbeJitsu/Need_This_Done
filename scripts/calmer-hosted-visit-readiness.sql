-- Read-only: checks schema metadata, never customer rows or provider state.
-- A pass does not authorize migrations, prove the app can write, or open intake.
WITH claim AS (
  SELECT to_regprocedure('public.claim_operational_visit_request(uuid,uuid,text,text)')::oid AS oid
), requirements(step, migration, table_schema, table_name, column_name) AS (
  VALUES
    (1, 'base', 'public', 'projects', 'intake_context'),
    (2, '118', 'public', 'projects', 'visit_scheduled_start'),
    (2, '118', 'public', 'projects', 'visit_scheduled_end'),
    (3, '119', 'visit_internal', 'daily_capacity', 'service_day'),
    (4, '120', 'public', 'projects', 'visit_route_check'),
    (5, '121', 'public', 'projects', 'visit_claim_digest'),
    (5, '121', 'public', 'projects', 'visit_claim_expires_at'),
    (6, '122', 'public', 'projects', 'visit_change_request')
), checks AS (
SELECT step, migration, table_schema, table_name, column_name,
  EXISTS (
    SELECT 1 FROM information_schema.columns c
    WHERE c.table_schema = r.table_schema AND c.table_name = r.table_name
      AND c.column_name = r.column_name
  ) AS present
FROM requirements r
UNION ALL
SELECT 7, '123', 'public', 'claim_operational_visit_request', 'service_execute_only',
  COALESCE(has_function_privilege('service_role', oid, 'EXECUTE')
    AND NOT has_function_privilege('anon', oid, 'EXECUTE')
    AND NOT has_function_privilege('authenticated', oid, 'EXECUTE')
    AND EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid = claim.oid AND NOT p.prosecdef)
    AND NOT EXISTS (
      SELECT 1
      FROM pg_proc p
      CROSS JOIN LATERAL aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
      WHERE p.oid = claim.oid AND a.grantee = 0 AND a.privilege_type = 'EXECUTE'
    ), false)
FROM claim
UNION ALL
SELECT 8, '20261210031759', 'public', 'projects', 'ordinary_visit_browser_denial',
  EXISTS (
    SELECT 1
    FROM pg_policy policy
    JOIN pg_class relation ON relation.oid = policy.polrelid
    JOIN pg_namespace namespace ON namespace.oid = relation.relnamespace
    WHERE namespace.nspname = 'public' AND relation.relname = 'projects'
      AND relation.relrowsecurity
      AND policy.polname = 'ordinary visit rows are server only'
      AND NOT policy.polpermissive AND policy.polcmd = '*'
      AND policy.polroles = ARRAY[0::oid]
      AND pg_get_expr(policy.polqual, policy.polrelid) LIKE '%operational_visit_v1%'
      AND pg_get_expr(policy.polwithcheck, policy.polrelid) = pg_get_expr(policy.polqual, policy.polrelid)
  )
)
SELECT * FROM checks ORDER BY step, column_name;
