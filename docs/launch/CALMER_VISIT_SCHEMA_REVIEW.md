# CALMER private visit rehearsal: database change review

This is the review scope for the existing NeedThisDone.com Supabase project. It is not an apply manifest or permission to change hosted resources. No second project is part of this walkthrough.

## Exact candidate scope

The database preflight found the base request field but none of the visit-specific fields or capacity table. The owner route selects schedule, claim, and change-request fields together, so even a request that saves cannot advance through the existing owner screen yet. Preserve the existing migration files and use only the five pinned byte-for-byte files below.

| Version | Existing migration | SHA-256 |
| --- | --- | --- |
| 118 | [Agreed visit window](../../supabase/migrations/118_add_visit_schedule_window.sql) | `2f2fe390d1610f71fdc3dd936cccae6a071d5a88a5b4e322b655a863330e5bb9` |
| 119 | [Daily capacity and private schedule guard](../../supabase/migrations/119_enforce_visit_daily_capacity.sql) | `e02eb5e5b1a1a743f34a1331aeafbb0534a954470443c6bee58a928418cd46e1` |
| 120 | [Travel time and break constraints](../../supabase/migrations/120_guard_visit_travel_gap.sql) | `dea7a96549d219704bdf4ba054d9852fc4cfcddc5bba14ddaed38327279715c6` |
| 121 | [Server-only customer claim boundary](../../supabase/migrations/121_add_visit_claim_boundary.sql) | `e943ef0c879361a95ba1be8bfd93a0d3cf10ccd54551d59abad3c0be42fa3052` |
| 122 | [Visit change-request field](../../supabase/migrations/122_add_visit_change_request.sql) | `d93a5f2f91e87bd3377293144756786ce7c1146d4a098d6e92c6393d1588f0c2` |

119 derives capacity rows only from existing scheduled visits. Adding the schedule fields in 118 leaves older project rows unscheduled. Preserve all existing project data, access rules, and migration history; no rollout of unrelated migrations or changes to payments, emails, or the public app.

## Gate before a write

1. Verify a current recoverable backup for the intended project. Confirm the exact hosted migration history and match the staged files and checksums above. Hosted history already contains later timestamped migrations; the historical 073–095 runner does not cover this baseline. Do not bulk-push migrations or rewrite migration history.
2. Rehearse this exact group in the documented disposable database workflow. Review the exact hosted dry-run selection and any locking or grant effects. The [read-only metadata query](../../scripts/calmer-hosted-visit-readiness.sql) is a preflight, not the hosted dry run.
3. Ask for explicit approval to apply the reviewed group. After application, verify schema, grant boundaries, and privacy. Corrections are forward-only. Do not activate the old separately hosted rehearsal switch against the existing database.
4. After the private preview and its fixed test record are appropriately scoped, walk one fictional request through save, owner approval, timer, simulated checkout, rating, and optional tip. Stop at the first failing step; no public intake, real payment, email, calendar, or production deployment.
