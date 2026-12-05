-- Read-only: checks schema metadata, never customer rows or provider state.
-- A pass does not authorize migrations, prove the app can write, or open intake.
WITH requirements(step, migration, table_schema, table_name, column_name) AS (
  VALUES
    (1, 'base', 'public', 'projects', 'intake_context'),
    (2, '118', 'public', 'projects', 'visit_scheduled_start'),
    (2, '118', 'public', 'projects', 'visit_scheduled_end'),
    (3, '119', 'visit_internal', 'daily_capacity', 'service_day'),
    (4, '120', 'public', 'projects', 'visit_route_check'),
    (5, '121', 'public', 'projects', 'visit_claim_digest'),
    (5, '121', 'public', 'projects', 'visit_claim_expires_at'),
    (6, '122', 'public', 'projects', 'visit_change_request')
)
SELECT step, migration, table_schema, table_name, column_name,
  EXISTS (
    SELECT 1 FROM information_schema.columns c
    WHERE c.table_schema = r.table_schema AND c.table_name = r.table_name
      AND c.column_name = r.column_name
  ) AS present
FROM requirements r
ORDER BY step, column_name;
