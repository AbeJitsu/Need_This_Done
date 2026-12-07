# NeedThisDone hosted-promotion checklist

Use this only after a separate owner approval for the specific promotion. No
item authorizes a later item.

1. Freeze and review the exact approved release commit and local evidence (the dated CALMER feature branch for CALMER work).
2. Create and verify a recoverable hosted backup.
3. Review the intended forward migrations and run a dry run using
   `scripts/hosted-migration-stages.json`.
4. Obtain separate approval, then apply the reviewed migrations; rollback is
   forward-only.
5. Deploy the reviewed application commit.
6. Provision or rotate only the secrets needed for the approved scope.
7. Run the explicitly approved bounded provider or worker canary.
8. Record result, monitoring, rollback owner, and a go/no-go decision before
   any broader activation.

Never reset hosted Supabase, expose the Mac mini publicly, or treat local tests
as hosted, provider, or customer proof.

## CALMER release gate

The [build checklist](../../ROADMAP.md#build-checklist) is the active work queue. This section is the go/no-go checkpoint for the exact CALMER release candidate, not permission to publish.

- [ ] Record the Git commit and preview URL, rollout scope, decision date, owner approval and rollback owner.
- [ ] Confirm required checks passed at that commit: full code/build, desktop and mobile browser, migration and row-level access rehearsal, production dependency audit, and a disposable booking journey appropriate to the release scope.
- [ ] For paid operational booking, prove the [version 2 walkthrough](../../ROADMAP.md#the-one-release-walkthrough): one itemized checkout charge within frozen rates and caps; no departure or arrival charge, no billed buffer. Prior version 1 sandbox or test-double results do not satisfy this gate.
- [ ] Verify on a physical iPhone. If the approved scope is informational only, keep booking, customer claims, notifications and payments inaccessible; use honest public copy and an approved contact path. If operational, require real test-account ownership and the sandbox booking-to-receipt evidence from the roadmap.
- [ ] Verify service scope, privacy, terms, access controls, and recovery plan. Capture the prior known-good deployment. No production access shortcuts or check bypasses.
- [ ] For any database change, record the reviewed migration stage, protected backup and dry-run evidence, and obtain approval before application. Confirm afterward with bounded checks; hosted database rollback is forward-only.
- [ ] Obtain separate approval for production promotion and each provider activation. After promotion, verify the expected build, public routes and scoped smoke checks; stop and follow the approved rollback plan if results differ.

### CALMER private visit rehearsal: database change review

This is the review scope for the existing NeedThisDone.com Supabase project. It is not an apply manifest or permission to change hosted resources. No second project is part of this walkthrough.

#### Offline preparation while backup is blocked

Run `node scripts/verify-calmer-existing-visit-rehearsal.mjs` against proposed settings only. It checks the existing project, exact feature commit and immutable preview URL, distinct owner, fictional customer and fictional visit IDs, and disabled providers and alternate test lanes. A pass does not prove deployment protection, authorize a write, or contact the database.

The receipt and write adapters for this rehearsal all pin the marked fictional row and verified accounts. The private GET returns scoped booking, terms and timer information; only the owner sees timer controls. The separate owner and customer POSTs are revision-bound. Keep both `CALMER_EXISTING_REHEARSAL_READ_ENABLED` and `CALMER_EXISTING_REHEARSAL_WRITE_ENABLED` unset on hosted infrastructure until the backup, reviewed migrations, narrow authorization and deployment protection are verified. Do not reuse the separately hosted request-only staging profile.

#### What the walkthrough must prove

Follow the [iPhone click-by-click guide](PRIVATE_PHONE_WALKTHROUGH.md) only after the approval and database gates below.

| Step | Pass condition |
| --- | --- |
| Fictional request | Save one fixed fictional request through the pinned customer’s private intake, confirm retries don’t duplicate or overwrite a row, and verify it persists and a third account cannot see it. Candidate only; hosted fixture creation is not verified. |
| Review and quote | Abe enters an Eastern time and estimated travel; separate travel and work prices are visible to the customer. No time is reserved. |
| Book or decline | A decline leaves the calendar open. An accepted replacement is checked and recorded once. Both accounts see the new status after reload. |
| Agreed limits | Abe sets test limits; the linked customer separately agrees to that version. The timer is unavailable until agreement is saved. |
| Visit and checkout | Departure, arrival, contact, pause and resume persist. Checkout excludes pauses and itemizes travel and work. A no-answer checkout caps waiting at 20 minutes and has no rating or tip controls. |
| Rating and tip | A completed visit allows one optional customer rating and local-only 0/5/10/20% tip previews based on labor. No card, money, or notification is sent. |

Collect only the step, expected and observed result, and exact candidate reference. Stop at the first failed step. Use the disposable workflow for both terminal cases; one separately approved hosted fixture must not be reset to try a second outcome without fresh authorization.

#### Exact candidate scope

The database preflight found the base request field but none of the visit-specific fields or capacity table. The owner route selects schedule, claim, and change-request fields together, so even a request that saves cannot advance through the existing owner screen yet. Preserve the existing migration files and use only the five pinned byte-for-byte files below. Before reviewing or rehearsing this set, run `node scripts/verify-hosted-migration-stages.mjs` from the repository root. It compares the ordered table below with the files and their SHA-256 checksums without connecting to Supabase. It does not run or approve a migration.

| Version | Existing migration | SHA-256 |
| --- | --- | --- |
| 118 | [Agreed visit window](../../supabase/migrations/118_add_visit_schedule_window.sql) | `2f2fe390d1610f71fdc3dd936cccae6a071d5a88a5b4e322b655a863330e5bb9` |
| 119 | [Daily capacity and private schedule guard](../../supabase/migrations/119_enforce_visit_daily_capacity.sql) | `e02eb5e5b1a1a743f34a1331aeafbb0534a954470443c6bee58a928418cd46e1` |
| 120 | [Travel time and break constraints](../../supabase/migrations/120_guard_visit_travel_gap.sql) | `dea7a96549d219704bdf4ba054d9852fc4cfcddc5bba14ddaed38327279715c6` |
| 121 | [Server-only customer claim boundary](../../supabase/migrations/121_add_visit_claim_boundary.sql) | `e943ef0c879361a95ba1be8bfd93a0d3cf10ccd54551d59abad3c0be42fa3052` |
| 122 | [Visit change-request field](../../supabase/migrations/122_add_visit_change_request.sql) | `d93a5f2f91e87bd3377293144756786ce7c1146d4a098d6e92c6393d1588f0c2` |

119 derives capacity rows only from existing scheduled visits. Adding the schedule fields in 118 leaves older project rows unscheduled. Preserve all existing project data, access rules, and migration history; no rollout of unrelated migrations or changes to payments, emails, or the public app.

#### Gate before a write

1. Verify a current recoverable backup for the intended project. Confirm the exact hosted migration history and match the staged files and checksums above. Hosted history already contains later timestamped migrations; the historical 073–095 runner does not cover this baseline. Do not bulk-push migrations or rewrite migration history.
2. Rehearse this exact group in the documented disposable database workflow. Review the exact hosted dry-run selection and any locking or grant effects. The [read-only metadata query](../../scripts/calmer-hosted-visit-readiness.sql) is a preflight, not the hosted dry run.
3. Ask for explicit approval to apply the reviewed group. After application, verify schema, grant boundaries, and privacy. Corrections are forward-only. Do not activate the old separately hosted rehearsal switch against the existing database. Run the [project preservation check](../../scripts/calmer-verify-project-preservation.sql) immediately before and after the exact changes and before creating the fictional request. Compare the record count, timezone and fingerprint; do not proceed if they differ. The fingerprint is not a backup.
4. After the private preview and its fixed test record are appropriately scoped, walk one fictional request through save, owner approval, timer, simulated checkout, rating, and optional tip. Stop at the first failing step; no public intake, real payment, email, calendar, or production deployment.

### Request-only pilot (first launch)

A request is not a reservation, confirmed visit, or obligation to pay. Abe checks incoming requests privately and agrees on scope, travel and a time manually. Do not reuse the fictional-only gate to open hosted intake.

- [ ] Verify the branch implementation of the existing form and validation with the default-off request-only route. The switch is `CALMER_REQUEST_PILOT_ENABLED`; `CALMER_REQUEST_PILOT_OWNER_ID` scopes the operator inbox to the existing verified operator, who retains read access if intake closes. Use the established canonical site URL and existing Supabase cloud target; a shared rate limit must work before opening. The endpoint cannot schedule, send mail, issue tokens or take payments. In the private inbox, use **Mark as replied** only after replying manually; it saves one timestamp and does not send mail. No deployed setting has been enabled.
- [x] Add a no-network staging preflight with separate project pins and disabled providers. Run `node scripts/verify-calmer-request-only-staging.mjs` in the prepared environment before any smoke request. A pass reports only configuration consistency, not credentials, preview protection, or a successful hosted read/write. The app keeps this preview-only route off by default. It is not customer intake.
- [x] Prepare the owner-only staging rehearsal at `/api/visit-requests/staging-rehearsal`. It requires `ENV_TARGET=staging`, `CALMER_REQUEST_ONLY_STAGING=true`, distinct UUID v4 values for `CALMER_STAGING_OWNER_ID` and `CALMER_STAGING_REQUEST_ID`, an exact Vercel branch preview origin, a matching approved Git ref and full commit SHA, and the pinned signed-in administrator. POST accepts no request data and saves only one fixed fictional request. GET returns only the receipt for that same record and no contact details. Configure or invoke it only after separate approval and verified Vercel deployment protection.
- [ ] On the existing Supabase project, complete the separately approved protected fictional walkthrough first; do not provision a second project. Prove the request-only route separately using disposable data before any bounded hosted smoke request. Verify duplicate retries, authenticated owner readback, denial of anonymous or unrelated reads, and that the intake shutoff still lets the owner see previously saved requests.
- [ ] Have Abe approve the service area, work offered, contact/reply path and published privacy and fee wording. Verify real iPhone Safari and Android Chrome for the form and the owner’s view. Confirm the public receipt only says “Request received” and explains the next step.
- [ ] Review the exact candidate and current sitemap/links; obtain approval to open request-only intake. Confirm the previous deployment and rollback steps. After any approved release, verify approved public URLs and one approved bounded smoke request. Keep payment and email activation separate.

### First request: manual handoff

This is the initial customer flow to build and prove after the private rehearsal. It must not depend on receiving an automated email.

1. The customer shares only their name, reply email, ZIP code, what they need and a preferred time. The receipt gives a reference and says **Request received. You’re not booked yet. Abe will follow up by email. No payment was taken.**
2. Abe opens the private request queue, reviews the scope and picks a time only if the schedule has room for the estimated drive and a separate 30-minute break after the previous visit. The break is never charged. Do not disclose a previous customer’s location.
3. Abe uses the approved reply channel to propose one time and a plain estimate. Each proposal names the work and travel separately and says nothing is booked until both sides agree. If the preferred time won’t work, propose a different one. Don’t auto-send, reserve a slot, or collect payment from this intake.

Draft reply for Abe to review, not an approved or automated send:

> Hi [first name], I can help with [task]. Would [day and time] work? I estimate [travel minutes] minutes of driving ($[travel]) and [work minutes] minutes on site ($[work]), for about $[total]. There’s no charge for the break I leave between appointments. Reply if that works for you, and I’ll confirm the visit. Thanks, Abe

**One phone walkthrough:** Submit a fictional request and retry once; verify the same reference and no duplicate. Check the matching request after an owner reload, verify a signed-out or unrelated account cannot see it, prepare one manual proposal without sending it, then verify the owner can record a fictional reply once and see it under Replied after reload. Confirm the selected slot leaves the full drive-plus-break gap. Finish by checking that no visit, email, link token or payment was created.

### Next decision for CALMER

| Decision | What is included | What stays off |
| --- | --- | --- |
| Review the preview | Homepage, service examples, quote estimator, Help and draft policies. Check iPhone and Android and approve the service area, listed tasks and how customers can contact Abe. | Live booking, checkout, real email and search indexing. No promotion is part of preview review. |
| Approve a no-charge Stripe sandbox test | One named sandbox and one fictional account on a disposable loopback instance. Create and retrieve a setup-only Checkout Session and verify the matching setup, with no funds involved. | The arrival and checkout switches, all real card details, real email, hosted writes and promotion. |
| Plan the operational release | Approve a separate sandbox settlement run, a one-inbox email test when ready, and a reviewed hosted booking configuration that does not reuse the local test switch. Verify the rendered sitemap on the approved release before requesting indexing. | Production stays unchanged until each step has evidence and the exact commit and explicit rollout approval are recorded. |

The current milestone is a proven fictional visit, not a live-ready booking and payment service. For the next Stripe step, record the sandbox name and scope; do not place credentials in chat or Git.

Current promotion record (2026-09-04): the disposable-local `106 → 110 → 111`
rehearsal and database gate passed, with `107`–`109` absent. Hosted has not
changed. For each of `110_harden_hermes_frozen_plan_claims.sql` and
`111_split_hermes_planner_and_openclaw_executor_models.sql`, record a distinct
fresh protected backup, exact reviewed-commit dry run, named hosted-write
approval, one-time application, migration-history and narrow contract check,
and forward-only rollback owner before proceeding to the next migration.

Current account-authentication record (2026-09-10): migration
`113_mcp_access_tokens.sql` and the site-account MCP boundary are implemented
on `codex/mcp-account-auth-rebuild`, but hosted migration 113, hosted secrets,
deployment, and remote MCP reachability remain pending. The owner signs in to
NeedThisDone, creates an owner-scoped credential in Account Settings, and uses
its bearer value for `/api/mcp`; Hermes/OpenClaw credentials remain separate on
the worker host. Raw values are shown once and only hashes are stored. Before
any hosted action, run the disposable local Supabase/RLS proof, review a
recoverable backup and dry run, obtain separate approval for migration 113 and
secrets/deployment, and record a reviewed forward-revert owner. Do not mark
hosted migration 113, deployment, worker activation, vector runtime, durable
Hermes dispatch, or any hosted checklist control complete from local tests.


### Bounded email inbox proof (requires separate approval)

- [ ] Before sending anything, approve one diagnostic inbox, the sender/reply-to, exact message scope, and the isolated test origin. Keep production intake, billing and other recipients disabled. Use fictional visit data only.
- [ ] Follow the private status and separate claim links from the actual inbox on a phone. Check that an email preview alone does not consume the claim, sign-in never sees the invitation token, and only the matching account can link.
- [ ] Record provider acceptance and actual receipt as separate observations. Save only timestamps, message/event IDs and pass/fail evidence; omit private links, inbox contents and credentials. Close the test gate and clean up fictional records afterward.

### Isolated Stripe setup and settlement proof (requires separate approval)

- [ ] Name the Stripe sandbox and the disposable app/database environment. Approve the exact test operations before creating any objects. Use a new fictional customer fixture and card details from [Stripe's testing documentation](https://docs.stripe.com/testing); never use a real card or customer account.
- [ ] A server-side operator provisions a dedicated sandbox key through the approved secret store, never in chat, Git or browser code. Prefer a restricted test key scoped to the required operations. The current adapter accepts only an explicitly enabled loopback test environment and a distinct test key; it cannot run during offline CI or alongside legacy billing or real email. Prepare the fictional accepted visit and consent in the disposable offline run first. After separate approval, pin that exact visit, agreement and Stripe sandbox customer in the server environment, keep Redis disabled (`SKIP_CACHE=true`), and switch that same disposable environment to the separately guarded sandbox run. Do not re-pin a different agreement without review.
- [ ] In the prepared disposable server environment, run `node scripts/verify-calmer-setup-only.mjs` from the repository root before starting the setup-only run. Keep transactional email, cache, settlement and both payment actions off. The check prints names only; it does not approve the run, identify the Stripe account behind a key, verify the pinned records, or make provider requests.
- [ ] From My Appointments, prepare the test setup and explicitly open [Stripe-hosted Checkout in setup mode](https://docs.stripe.com/payments/checkout/save-and-reuse?payment-ui=stripe-hosted) for the approved agreement. On return, use Check test card setup; the return is not proof. Prove there is no payment intent or amount at setup, and that sign-in and ownership are still required. Verify completion via authenticated server retrieval of the stored session and matched successful test SetupIntent. A redirect is not proof.
- [ ] **Version 1 regression only, not a version 2 release step:** Do not enable the old arrival-charge path as part of the new pricing rollout. For a separately approved legacy sandbox regression only, enable the independent settlement gate (`VISIT_STRIPE_SANDBOX_SETTLEMENT_MODE=approved-test`) for the same pinned fixture. Keep it off during the standalone no-charge setup canary. Arrival and checkout require separate action gates (`VISIT_STRIPE_SANDBOX_ARRIVAL_EXECUTION=approved-test` and `VISIT_STRIPE_SANDBOX_CHECKOUT_EXECUTION=approved-test`). Leave both disabled until the exact operations are separately approved and the operator claim and frozen timer are verified. The sandbox owner flow suppresses notifications; the offline walkthrough still uses the fake email provider. The read-only arrival planner is not permission to execute a payment. The private ledger wiring passed with a Stripe SDK double; provider settlement is a separate unproven step. Prove a declined or authentication-required arrival does not start the clock; a successful test $100 arrival starts it once. Freeze time before checkout, prove one authorized positive remainder and a separate zero-balance case, and verify the itemized private receipt. Repeating a request must not create a second payment. Treat an existing pending reservation as uncertain; reconcile against the exact approved Stripe intent instead of retrying a create or deleting the reservation, including after any idempotency-key expiry. Keep the existing Website Fix invoice endpoint and webhooks out of this test.
- [ ] Record only redacted test object references, outcomes and times. Disable the sandbox gate after the agreed run; remove disposable fixtures as approved. No production settings, live credentials, real email or live charges. Passing this check is not permission to deploy.

### Prepare the private request rehearsal (not approval to deploy)

1. Identify an isolated Supabase staging project with fictional data only. Do not reuse the production or existing shared cloud project. Confirm access and the intended schema/migration plan separately; do not copy customer data. Identify the staged administrator and reserve one fixture UUID.
2. Review the exact feature SHA that passed Build Verification. In Vercel, scope configuration to the intended preview branch; keep the rehearsal switch off. Use the stable branch URL from [Vercel's generated URLs](https://vercel.com/docs/deployments/generated-urls), not the rotating deployment URL. Confirm access protection on that alias and verify signed-out visitors cannot reach the app before allowing any run.
3. Match `NEXT_PUBLIC_SITE_URL` to `https://${VERCEL_BRANCH_URL}`. Set `CALMER_STAGING_GIT_REF` and `CALMER_STAGING_GIT_SHA` to the reviewed feature ref and full SHA, and confirm they match Vercel's build metadata. Set `SKIP_CACHE=true` without a Redis URL for this private rehearsal and leave payments, emails and calendar disabled. Run the offline preflight; it does not prove actual deployment protection, credentials or schema.
4. After a separate approval for one fictional test, enable the rehearsal on that exact preview and tap Save, reload, and Check. Verify the same reference and no booking. Turn the rehearsal switch back off once the test is complete. New commits will not inherit the previous approval pin. Public intake, email and payments are separate decisions.
