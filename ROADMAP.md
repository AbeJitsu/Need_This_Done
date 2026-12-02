# CALMER Home Services — Master Roadmap

Updated: 2026-12-02  
Working branch: `feature/calmer-home-services-2026-12-02`  
Status: Outcome-led homepage and quote-request preview implemented; Vercel deployment for application commit 802a1a5 reported success. M3 secure appointment intake and customer portal are next; source discovery begun, cloud restored and privileged metadata access verified; CALMER schema and frontend persistence absent. M1/M2 acceptance and remaining public work stay open.

## 1. Direction and scope

Read [README.md](README.md#active-direction--2026-12-02) for the authoritative business vision, pricing, service model and CALMER philosophy. This roadmap is the sole active execution plan; do not create competing roadmaps. Update this file when scope or priorities change, and record actual progress in [Project status](docs/PROJECT_STATUS.md).

The goal is a real, sustainable local household, personal, lifestyle and technology assistance business, not a software product for its own sake. Dedicated time and dependable help are the product; service categories are illustrative. Align all customer pages with the four outcomes in README.md: easier everyday life, functional homes, useful technology and enjoyable activities. Support collaborative or delegated tasks. Success means customers understand the offer, can request help easily, and the owner can safely manage and complete paid appointments. Build the simplest useful system first; add software only when it solves an actual business need.

### Website strategy and consistency contract

- Lead with four outcomes: make everyday life easier, homes more functional, technology more useful and life more enjoyable. Service details are secondary examples organized under these outcomes, not an exhaustive menu. No requirement to select a category before asking for help.
- Retain NeedThisDone.com as the primary website identity with CALMER Home Services beneath it. Proposed supporting message: Your priorities. Our time. A better everyday life. Retain the current cream/green visual system as a starting point; final tagline, images and visual identity remain subject to owner review.
- Homepage sequence: outcome-led introduction, four outcomes, example combinations of eligible activities, 1–8 hour estimates, owner introduction, CALMER philosophy, service area and scope, request CTA. Show both collaborative and independently performed work.
- Primary journey: understand the benefit, explore eligible examples, estimate time, describe the desired outcome, request a visit, agree on scope and price. Primary action Request a Visit; secondary action Ask a Question. Every customer page has both actions and contextually relevant cross-links. The homepage embeds the full request journey; /booking reuses it rather than creating a separate checkout. Do not represent a preview or an inquiry as a confirmed appointment.
- Single shared presentation source for brand, four outcomes, verified service examples, legal boundary language, rate and duration calculations, service area and invitation. Keep navigation, homepage, all public pages, metadata, booking and estimates consistent. Archive stale portfolio messaging and old offer packaging.
- Use practical, human imagery; label hypothetical examples and never imply stock images depict actual customers or completed projects. Keep pages mobile-first, accessible, clear and welcoming. Avoid implying staff, licensed trades, regulated care or guaranteed availability.

### Release priorities

- First: establish trustworthy service scope, brand, clear pricing, accessible public website and a safe appointment-request workflow.
- Next: owner scheduling, customer history, job tracking and business reporting.
- Next before launch: mobile arrival/timekeeping, reviewed checkout, authorized saved-card payment and receipt workflow. Later, when justified: recurring visits and other automation. No new worker infrastructure or agent/prospecting expansion.

## 2. Milestones and acceptance criteria

### M0 — Establish direction [complete: documentation only]

- [x] Create owner-approved dated feature branch from production.
- [x] Establish business vision, pricing, CALMER philosophy and open-ended service invitation.
- [x] Inventory existing page routes and define dispositions.
- [x] Consolidate the implementation roadmap and align repository guidance.
- Acceptance: documentation reviewed for consistency, no production changes. This does not establish that any website changes have been built or tested.

### M1 — Business readiness and public foundation [foundation implemented; acceptance open]

- [ ] Verify the expanded service pillars against skills, equipment, insurance and local/state requirements; confirm service area and operating policies. Include everyday household chores, laundry, dishes, in-home meal prep, errands, shared activities, maintenance, cleaning, organization, outdoor care, computer hardware/software and website development. Exclude services requiring specialized licenses, certifications, permits or provider registration, including regulated AHCA homemaker/companion care and paid hardwired ceiling fan, fixture and switch work. Verify food, recreation, transportation and insurance boundaries before publication.
- [ ] Approve NeedThisDone.com as prominent website identity with CALMER Home Services underneath, plus final typography, accessible palette and reusable components.
- [x] Implement public header/footer, navigation and central brand copy; rebuild homepage, About and dedicated Philosophy page. Source implementation complete for this slice. Navigation links to supporting pages and Request a Visit points to the non-submitting homepage quote preview; /booking reuses it. Vercel reported deployment success for 802a1a5; rendered/browser, owner and full test acceptance remain open.
- [x] Implement the open-ended invitation and practical CALMER examples in the public foundation. Service eligibility, accurate credentials and all-page claims still require launch review.
- [ ] Review and update affected legacy portfolio tests, public metadata and links; preserve private auth and worker boundaries.
- Acceptance: focused tests, public-copy audit, mobile/keyboard review and owner review. No production promotion.

### M2 — Complete public website and request UI [core preview implemented; remaining pages and acceptance open]

- [x] Implement outcome-led homepage and shared service data; rebuild Services, Pricing, How It Works and FAQ; replace legacy Contact UI with a clearly non-submitting preview page. Add shared Request a Visit / Ask a Question CTAs and links. Source implementation only; final consistency, accessibility, scope and content review pending.
- [x] Implement the reusable quote-request preview on the homepage and /booking: optional categories, free-text goals, collaborative/delegated preference, minute-adjustable 1–8 hour estimate, preferred date/time, ZIP, fictional contact details and editable review. No submissions, saved requests, email or charges.
- [x] Implement shared deterministic pricing calculation and estimate UI. $100 minimum includes 60 minutes; $1 per additional completed minute; discard leftover seconds. Whole-hour estimates $100/$160/$220/$280/$340/$400/$460/$520. Focused assertions exist; execution of the actual test suite remains pending.
- [ ] Finish About/Philosophy consistency review, Work and genuine project evidence, accessible general-inquiry UI, Privacy and Terms. Confirm photography and final wording; do not invent completed projects or imply unverified services.
- [ ] Review legacy redirects, metadata, sitemap, robots, canonical domain, structured data and exposed legacy APIs; resolve affected tests and complete mobile/keyboard/quote-flow review. Keep preview noindex and non-submitting until approved intake.
- Acceptance: a coherent end-to-end customer journey in a non-live preview, no false confirmations, no charges and no live data writes until M3 is approved and implemented.

### M3 — Secure appointment intake and customer access [next; source discovery started, implementation not started]

- [ ] M3.1 — Inspect existing Supabase schema, RLS, session/auth, server validation, rate-limit/idempotency and notification patterns. Design minimal appointment/customer records, requested and agreed scope/time, immutable pricing snapshot, unique non-sensitive reference, status-event history and notification state. Confirm data retention, customer-owned read access and distinct operator permissions. Inspect legacy retired appointment/payment tables without reopening their grants. Use brand-neutral domain names. Inspect existing customer_accounts, projects, auth/roles, provider operations, transactional messages and calendar references first. Record reuse/extend/new decisions with evidence and preserve private boundaries. Create an additive object only if a necessary capability cannot be safely represented by an existing one; no brand-prefixed tables or redundant generic notification/provider ledgers. Prepare additive migration and local tests only; no hosted changes. Never reuse legacy offer/agent/checkout submission paths for household requests.
- [ ] M3.2 — Implement a dedicated server-side request endpoint with schema validation, authoritative price recalculation, submission idempotency, service-area and abuse controls, and durable persistence before returning a reference. Connect the shared UI in an isolated test environment; preserve draft on failure and distinguish receipt from confirmation.
- [ ] M3.3 — Implement minimum authenticated owner inbox, request detail and status history; manual review, rejection, changes, customer agreement, cancellation and rescheduling. Confirm atomically against overlap, eight-hour daily capacity, two-visit maximum and agreed travel/break buffers. Never accept regulated tasks.
- [ ] M3.4 — Implement transactional email with test transport: customer acknowledgment and owner alert only after durable receipt; confirmation/change/cancellation messages only after valid state changes. Track delivery and retries separately; failed delivery must not erase a request. Inventory existing provider before selecting or activating anything.
- [ ] M3.5 — Build customer sign-in and appointment portal. Existing /login, Google NextAuth flow and Supabase session bridge are present in source; verify the actual provider configuration, callback allowlist, session creation/refresh/logout and failure handling in an isolated test environment. Make customer Sign In / My Appointments visible in navigation; use proposed /my-visits route, separate from existing /dashboard and /admin/operations. Guests may submit without an account. Provide a short-lived, single-use, securely generated claim link after verified identity/email ownership; bind atomically to authenticated Supabase user UUID, reject reuse and wrong identity, never grant access based only on reference number or client email. Show only linked appointments, current status and history, agreed scope/schedule, estimated and paid amounts, safe card setup/payment links and receipts. Include empty/loading/error states and another-visit CTA. No customer access to internal notes, other users, private tools, role assignment, or raw provider credentials. Reuse existing auth rather than adding another identity store. Payment displays/links become operational only with tested M4 billing.
- [ ] M3.6 — Validate request persistence, duplicate clicks and concurrent confirmation, invalid inputs, RLS/customer and operator authorization, guest claim expiry/replay, cross-account isolation, Google sign-in/session and logout, failure/retry, state transitions and notification behavior in a disposable local/test environment. Review privacy, contact and service-area policies before enabling intake. No public route may invoke legacy agents, reports or checkout.
- Acceptance: a fictional guest can submit once, receive a durable reference, and an authorized owner can review and update the request. A customer can sign in, securely claim their own request and see the current status, while another customer and unauthenticated visitors cannot access it. Tested server estimates and notification events agree with persisted records; unauthorized reads/writes fail. No public/live intake until M1/M2 launch blockers are resolved, verification passes, and hosted migration, email/provider activation and publication are separately approved.

### M4 — Owner operations [planned]

- [ ] Adapt authenticated owner dashboard for appointments, customer records, job history and agreed scope. Include new-request inbox, filters by status/date, schedule, customer contact, estimate/actual costs, audit history, notification delivery state and authorized actions. Provide the minimum owner request inbox in M3 so intake cannot go live without an owner review path.
- [ ] Implement mobile Arrived and Check Out actions, durable server timekeeping, approved pauses/expenses and final invoice review; record actual work, completion and payment separately. Implement and test secure card-setup links following confirmation, $100 arrival payment, final balance settlement, payment failure/authentication recovery, duplicate-charge prevention and verified receipts before launch. See checkout specification below. Provide gross collected revenue and capacity summaries without inventing transactions.
- [ ] Preserve authorized access and test role/ownership boundaries.
- Acceptance: owner can manage a test appointment from request through completion with a clear audit trail.

### M5 — Validate and launch [planned; explicit approval required]

- [ ] Resolve launch-blocking business, licensing, insurance, pricing, privacy and policy decisions. Check every page, catalog example, booking form and intake decision for consistency with the strict no-regulated-services rule.
- [ ] Run focused checks and full `npm run verify:code` (lint, type-check, unit, accessibility, production build); run relevant database/RLS and browser/mobile tests.
- [ ] Review legacy redirects and exposed endpoints, booking scope, accessibility, security, metadata and public claims. Document blocked checks and rollback.
- [ ] Verify exact commit in an authorized Vercel preview; obtain owner review. Replace legacy OG imagery and remaining metadata/structured data, and remove preview noindex only at approved launch.
- [ ] Separately approve hosted migrations if needed, domain registration/configuration, production promotion and public launch. Keep NeedThisDone.com under owner control.
- Acceptance: evidence recorded in [Release evidence](docs/RELEASE_EVIDENCE.md); owner expressly approves launch. A branch commit alone is not deployment proof.

### M6 — Business-driven improvements [later]

- [ ] Consider recurring services, repeat-customer conveniences and reminders only after need, cost and operational policy are confirmed. Initial visit checkout, payment and receipt functionality belong to M4, with separate activation approval.
- [ ] Evaluate improvements against real customer feedback, utilization and revenue; require separate approval for provider activation, external messaging and spending.
- Acceptance: each improvement solves a demonstrated business problem and is tested; no speculative infrastructure expansion.

### Current implementation snapshot — 2026-12-02

- Application checkpoint: [802a1a5](https://github.com/AbeJitsu/Need_This_Done/commit/802a1a5e865cc93ea95c4a0f68d8e96790a5650b). GitHub Vercel status reported success at 2026-12-02 21:51:02 UTC (4:51 PM EST); [deployment dashboard](https://vercel.com/vision2virtual/app/7jewieHXhGtGWFk7VnPChmxC9zPA). This confirms deployment status, not rendered browser behavior, test suite completion or launch readiness.
- Implemented source: shared brand/navigation/CTAs, homepage, Services, Pricing, About, Philosophy, How It Works, FAQ, dedicated Booking route and shared quote preview. Contact is a placeholder preview, not functional inquiry intake. Quote review is local-only and does not create a reference, database row, email or charge.
- Remaining public work: Work, Privacy, Terms, real inquiry UI/intake, About/Philosophy final alignment, legacy routes/APIs, metadata, service eligibility and cross-page verification. No claim that M1 or M2 acceptance is complete.
- Verification blocker carried from prior implementation: local clone/dependencies, installed Next.js docs and full tests were unavailable; browser checks and owner review of this exact preview are pending. Owner: site maintainer; resolve before M1/M2 acceptance and live intake. Production ref verified unchanged at f21e02987dba116a357534cf766d3e10d67e8543.
- Next authorized implementation slice when coding resumes: M3.1, then M3.2/M3.3 in a non-live environment. Do not activate hosted writes or providers based on this documentation checkpoint.

### Cloud schema discovery checkpoint — 2026-12-02

Supabase Cloud project oxhjtmozsdstbokwtnwa is ACTIVE_HEALTHY. Read-only SQL probes succeeded as postgres; schema USAGE and CREATE privileges are true, transaction_read_only is off and role bypasses RLS. This establishes administrative capability, not application-role safety or tested writes. Catalog search across schemas for CALMER/appointment/booking/visit/quote/payment_attempt/notification_log relations returned zero ordinary/partitioned tables. Existing public customer_accounts, customer_memberships, projects, user_roles and provider tables exist with RLS enabled; customer accounts and retired memberships have operator-only SELECT policies, projects operator-only policies, roles own/admin SELECT policies. Table grants alone do not prove accessible rows. Legacy commerce relations remain locked down in inspected grants; do not reopen them. Migration history count 110, max version 20260919021901; reconcile actual migration names and schema with repository before any additive change. No customer row data queried. Current CalmerQuoteRequest is local-only, preventDefault on submit, no fetch; no new secure intake or customer portal backend verified. Google configuration previously established per owner; prioritize schema and persistence, retain end-to-end auth/ownership test at integration gate rather than reconfigure OAuth. M3.1 discovery partially complete; design, migration reconciliation, non-live migration, RLS tests, server endpoint, and integration remain pending. Hosted writes require reviewed backup/dry run and separate approval. No schema or row changes made.

### Reuse-first database design (M3.1)

Confirmed in live catalog and migration source: customer_accounts, projects, user_roles, provider_operations, provider_webhook_receipts, resend_transactional_messages/events and calendar_operation_references. Reuse Auth and role checks; assess customer_accounts and projects as canonical records, adding only missing fields or constrained relationships. Existing customer_memberships is explicitly retired and projects are operator-only; customer access must be explicitly linked and narrowly scoped, never enabled by restoring old policies. Provider operation and webhook ledgers already handle idempotency and event deduplication. Extend transactional Resend and calendar references if needed, preserving their existing callers and server-only grants. The fixed legacy website invoice reference is not a general payment ledger. Determine whether appointment scheduling, time entries, consent and billing/expense records require new brand-neutral relations or safe extensions; do not create tables speculatively. Keep authoritative pricing, status transitions and audit records relational and constrained. Before schema implementation reconcile exact hosted/repository migration history and verify dependency and security boundaries.

### Git-based database development and promotion

Reuse the existing .github/workflows/test-variants.yml, supabase/config.toml, migration directory, seed and test fixtures, npm run verify:database, npm run verify:code, hosted-like rehearsal, migration-stage review scripts and docs/launch/LAUNCH_CHECKLIST.md. The existing workflow pins CLI 2.65.5 and runs on dev pushes or production-targeted PRs. Extend its non-live coverage to this feature branch; verify a real workflow run, not only a Vercel build. Do not assume an upgrade to CLI v3; inspect pinned CLI help and current docs before executing commands.

1. Freeze the exact feature commit; reconcile live catalog and full applied migration history against repo (current hosted migration count 110, max version 20260919021901; old stage manifest requires review). Never blindly push or repair migration history.
2. Generate an additive migration with the pinned compatible CLI and keep it in Git alongside backend/API, frontend and tests. Include verification and forward rollback notes. Run on disposable local Supabase or an explicitly approved isolated cloud test project; use synthetic data and disabled/test providers. Never reset a linked hosted database.
3. Run existing schema/RLS and code gates, plus new appointment persistence, owner/customer isolation, invalid/duplicate requests, concurrency, pricing, arrival/checkout, receipt and failure/retry contracts as appropriate. Verify actual GitHub Actions results and preview integration; no production secrets in CI, no live payments or emails.
4. Before production changes, record recoverable protected backup, target project and exact reviewed commit; reconcile history and dry-run only the intended migration stage. Obtain separate approval. Supabase CLI v3 supports db push --dry-run --remote; use the pinned version's verified equivalent and existing stage tooling, not an unreviewed blanket push. Apply approved migrations once, verify migration history/schema/RLS and bounded application smoke tests, then separately approve application promotion. Rollback via reviewed forward migration, never hosted reset.
5. Cloud branching is optional; confirm availability, cost and scoped permissions before creating or merging branches. Existing Free plan and disposable CI database are the starting point. No new paid resource or automatic hosted migration.

Reference: https://supabase.com/docs/guides/local-development/database-migrations ; https://supabase.com/docs/guides/deployment/managing-environments ; https://supabase.com/docs/guides/local-development/local-and-hosted-projects . Supabase CLI v3 changed target selection and confirmation behavior; current repo pins v2.65.5.

### Frontend-to-backend acceptance gate

Every operational feature must map to server-validated inputs/actions, a durable record or explicitly read-only source, authoritative pricing/state, access policy and integration tests. Public inputs go through bounded, rate-limited, idempotent server endpoints; customer views use authenticated ownership and least-privilege RLS; operator actions use database-authoritative role checks. Test valid writes/reads, duplicate/retry, errors, anonymous access, cross-customer isolation and privilege escalation. Customer-facing success and receipts only follow verified persistence/provider success. Do not mark a UI preview operational. Use existing Supabase Auth and provider patterns, preserve legacy isolation, and never store raw card details or expose service role. Review migrations, backup and dry run before any separately approved hosted schema changes.

Backend mapping: booking -> appointment and status-event records; customer sign-in -> existing auth user UUID and verified appointment ownership binding; owner review/schedule -> authorized state transition and scheduling transaction; arrival/checkout -> durable timestamps, price snapshot, approved expenses and payment attempts; email/receipts -> durable notification/payment records. Existing legacy appointment/order schema was retired or locked down by later migrations in source, so it is not a verified reusable backend. Inspect actual hosted catalog, migrations and grants first.

## 3. Website inventory and disposition

The original application contained 31 page-route definitions (including private and legacy routes); /philosophy and /booking have since been added in source.

### Route-by-route plan

| Route | Proposed disposition |
|---|---|
| / | Rebuild: value proposition, household, personal, lifestyle and digital service categories, pricing, service area, booking CTA, philosophy introduction. |
| /services | Rebuild: everyday household assistance including laundry, dishes and in-home meal preparation; home upkeep, cleaning, organization, outdoor care, personal/lifestyle assistance, computer/tech and website/software development. Advertise only verified eligible services. |
| /pricing | Rebuild: 1–8 hour duration calculator and full-day option; clear expense and overage policy. |
| /about | Rebuild: accurate owner background, experience, values and link to /philosophy. |
| /philosophy | New: standalone CALMER framework and practical examples. |
| /contact | Rebuild: general inquiry; no legacy offer IDs. |
| /booking | New: duration, preferred date/block, address or service-area check, task list and contact details; request only. |
| /how-it-works | Rebuild: prioritize, request, confirm, complete, review and pay. |
| /faq | Rebuild: scope, supplies, cancellations, pricing, pets and access. |
| /work | Repurpose: verified technical examples and genuine completed projects, clearly distinguished; honest empty states where evidence is unavailable. |
| /blog | Preserve for later; hide old developer content from new navigation. |
| /blog/[slug] | Preserve/archive old articles; review individual redirects. |
| /privacy | Update for actual collection, retention and providers before launch. |
| /terms | Update with confirmed service terms, policies and customer approval. |
| /login | Reuse existing login/Google sign-in for customer access; verify role-aware safe redirects and preserve separate authorized operator access. |
| /my-visits | Proposed: customer-only appointments and request status, estimates, payment summaries, secure setup links and receipts; protected by session and record ownership. |
| /examples | Review existing developer demonstrations; retain relevant, verified examples as optional proof of website/software capabilities, not as the primary customer journey. |
| /resume | Archive resume; review existing redirect. |
| /system | Archive paused assistant explanation. |
| /website-fix | Repurpose or redirect to the website development and maintenance offering; retire outdated packaging, not the capability. |
| /managed-automation | Retire old offer; review redirect. |
| /ada-compliance | Review for website accessibility help; retire outdated packaging or redirect to relevant tech services. Do not promise legal compliance. |
| /report/[id] | Review and secure/retire legacy report access; do not expose customer data. |
| /build | Update legacy redirect to /booking once available. |
| /build/success | Update legacy redirect; never imply a confirmed booking. |
| /guide | Retain redirect to /faq. |
| /dashboard | Preserve existing authenticated workspace and assess owner routing; CALMER customer portal stays separate. |
| /account | Preserve secure account settings. |
| /admin/operations | Future authorized appointment operations. |
| /admin/reports | Future revenue reporting. |
| /admin/settings | Future business settings. |
| /admin/users | Preserve secure user management. |
| /employee | Archive from active navigation until staffing is needed. |
| /prospecting | Archive paused prospecting functionality; no new outreach. |

Existing redirects in next.config.mjs need an explicit review; removing navigation alone is not access control. Keep old code recoverable in Git. Preserve private authorization boundaries and existing data. No new public route may reach legacy agent execution, prospecting, reports or checkout paths. Review API exposure separately before release.

### Page-level implementation checklist

These are target requirements; milestone checkboxes and the implementation snapshot below distinguish completed source slices from verified acceptance. Follow README.md for business rules and brand hierarchy. Implement the shared foundation and customer pages before owner operations. Use existing components wherever practical.

| Area or route | Content and implementation | Acceptance |
|---|---|---|
| Shared public foundation (M1) | Prominent NeedThisDone.com wordmark with CALMER Home Services beneath; current preview supporting line "Your priorities. Our time. A better everyday life." (final approval pending); existing domain retained; accessible visual system, responsive navigation/footer, shared service and pricing data, metadata and internal links. Primary action: Request a Visit. | Owner reviews brand design; consistent identity and rates; mobile and keyboard navigation; no broken links to unreleased routes; no unverified claims. |
| / (M1) | Outcome-led hero; four customer outcomes; examples of mixed-task visits; 1–8 hour estimates; owner and CALMER introduction; service area, legal scope, visit CTA and unlisted-task invitation. | Visitors understand the quality-of-life benefit, what dedicated time means, location, starting price and next step; all four outcomes and technical capabilities are represented. |
| /about (M1) | Accurate owner background, approved photograph and relevant homeownership, technology, development and military experience if approved for publication; values and link to /philosophy. | No invented credentials, testimonials, staff or insurance claims. |
| /philosophy (M1) | New page explaining Cooperate First, Assert Boundaries, Let It Go, Make It Clear, Exit Respectfully, Return & Repair; practical examples of listening, boundaries, accountability, pricing and addressing concerns. | All six principles explained; framework governs our conduct, not rules imposed on customers; repeated harm is not excused. |
| /services (M2) | Organize verified examples under four outcomes: everyday help (chores, laundry, meal prep, errands), functional homes (maintenance, assembly, organization, cleaning, outdoor care), useful technology (hardware, software, devices, websites), enjoyable life (shared projects and eligible activities). Keep all examples conditional on legal/safety/insurance review; include limitations and free-text invitation. | All four outcomes receive meaningful placement; technical capability is preserved; no unverified skills or regulated services advertised or accepted; homeowner DIY exemptions do not authorize paid work. |
| /pricing (M2) | Shared 1–8 hour estimator, quick/half/full-day examples, first-hour charge, additional hours, mixed-task examples and agreed expenses; larger/remote software work individually scoped until policies confirmed. | $100/$160/$220/$280/$340/$400/$460/$520 for 1–8 hours; test valid and invalid durations; no hidden charges; explain $100 minimum and per-minute additional billing. Whole-hour booking options are estimates, not mandatory billing increments. |
| /how-it-works (M2) | List tasks, request visit, confirm scope/estimate/time, complete work, review results, settle payment. | Requests and confirmed appointments are clearly distinguished. |
| /booking (M2 UI; M3 intake) | Reusable homepage and dedicated route flow; optional multi-select categories, free-text desired outcome, 1–8 hour duration, preferred date/block, service location, name/email/phone as necessary, participation preference and editable review. | Mobile/keyboard usability; authoritative server estimate; no passwords or unnecessary sensitive data; durable reference and acknowledgment only after successful persistence; no automatic approval, charges or false confirmation. |
| /work (M2) | Verified software demonstrations, personal home projects and real completed customer projects with permission; labels distinguish evidence types. | No invented projects or testimonials; honest empty state where evidence unavailable. |
| /faq (M2) | Rates, agreed expenses, scope exclusions, combining tasks, collaborative or delegated work, technology and eligible lifestyle assistance, appointments, access, pets and cancellation policies once confirmed; unlisted-task invitation. | Consistent with approved policies, clear next action, no invented answers. |
| /contact (M2 UI; M3 intake) | General inquiry independent of booking, verified contact details, accessible form and free-text questions. | No obsolete offer identifiers or automatic external delivery before authorized intake. |
| /privacy and /terms (M2/M5) | Rewrite for actual service policies, data collection, retention, providers, pricing and agreed scope. | Owner reviews actual practices; unresolved policies block launch rather than being represented as established. |
| /login and /my-visits (M3) | Reuse existing Google sign-in/Supabase Auth; visible customer navigation and private appointment portal. Guest requests claimed through verified single-use flow. | Authenticated users see only linked records; cross-account, anonymous and operator-role escalation tests fail closed; provider and callback tested. |
| /account (M4) | Retain existing operator-only account settings; review branding and links. | Existing access and ownership tests pass; no public or customer access to owner data. |
| /dashboard and /admin/operations (M4) | Owner scheduling, task scope, customer records, manual approvals, capacity, time and materials. | Authorized owner can manage a test request through completion without double booking. |
| /admin/reports, /admin/settings, /admin/users (M4) | Owner-only revenue reporting, approved business settings and existing user management. | Accurate recorded totals; role and ownership checks; no unsupported financial claims. |
| Legacy routes (M2/M5) | Apply individual dispositions in route inventory; review old redirects, blog content, reports, examples and private paused tools. Retain relevant technical evidence. | No stale portfolio navigation or misleading offer; no exposed private data or obsolete public execution paths; old code recoverable via Git. |

Recommended implementation order from current checkpoint: (1) M3.1 schema/security discovery and design, then M3.2 durable test intake and M3.3 owner inbox; (2) M3.4 notifications, M3.5 customer portal and M3.6 integration verification; (3) finish outstanding M1/M2 public-page, legal, scope, metadata and accessibility work before enabling live intake; (4) M4 arrival timer, checkout, authorized payment and receipts; (5) M5 full validation and separate launch approval. Keep all work on the dated branch and non-live until approved. Review each coherent slice and update factual ledgers.

## 4. Customer experience and operational boundaries

Discover services and prices → describe the customer's task list or proposed activity → request a preferred visit → owner reviews scope, location, skills, legal limits, materials and availability → mutually confirm → complete agreed work → review results and record payment.

A request is not a confirmed appointment. Unlisted tasks are welcome but never automatically accepted. Decline regulated services and defer uncertain requests until eligibility is verified. The business is owner-operated; do not imply employees, unlimited availability, completed projects, reviews, credentials or insurance that have not been substantiated. Never expose paused private functionality through a public route.

### Appointment checkout and tracking specification

The initial checkout is a request workflow, not a sale or guaranteed calendar reservation. The same component appears on the homepage and /booking; services, pricing, About, Philosophy, How It Works, FAQ, Work and Contact link into it, preserving non-sensitive preselected category or duration when useful. Every customer-facing page has a visible Request a Visit action and Ask a Question action, and relevant supporting links. General inquiries remain separate from appointment records. Never place customer details in URLs.

Customer journey:

1. Choose optional categories from the verified catalog, with a free-text goal/task list that supports unlisted work and multiple categories. Collaborative or delegated preference is optional.
2. Select 1–8 hours of estimated appointment duration; show $100 minimum including first 60 minutes, additional completed minutes billed at $1 each, estimated labor and separate agreed expenses. Larger or remote projects require individual scoping. Do not confuse whole-hour scheduling choices with billing increments.
3. Choose preferred date/time in the business timezone. Do not claim availability until authoritative scheduling is implemented; label preferences as requests. Enforce up to two appointments and eight service hours per day, travel and breaks at confirmation; full-day blocks preclude other appointments.
4. Enter only necessary service location, name, email and phone/contact method. No customer account required. Do not request passwords, health information, financial credentials or unnecessary sensitive data.
5. Show editable review of the request, duration, estimate, expenses, location, contact, preferred date/time and legal/safety boundaries. Explain review, cancellation policy once agreed and no upfront charge. No submission in preview.
6. Server validates, recalculates estimate, limits input and abuse, and persists a uniquely identified request once using an idempotency key. Return a non-sensitive reference number only after durable success. Show received/not confirmed, next step and reference. On failure, retain form state, allow safe retry and do not show success. A notification failure does not invalidate a persisted request.
7. Owner reviews legality, competence, insurance, scope, estimate, travel and schedule. Propose revisions as necessary; record customer agreement before confirming. Confirm atomically against capacity and overlap. Customer gets separate confirmation with agreed date/time, scope and price. Record cancellation, decline and reschedule transitions; changes do not silently overwrite agreed terms.

Proposed appointment state: received, under_review, changes_proposed, confirmed, in_progress, completed, declined, canceled. Rescheduling is a recorded change proposal and reconfirmation, not an unconditional overwrite. Card setup readiness and payment state are separate from appointment state. Track card setup, arrival payment and final balance independently; completing work does not imply full payment. Persist requested and agreed values, actual time and expenses, reference, timestamps and status-event history. Keep minimal owner access and notification records; use existing Supabase authorization/RLS, server-side validation and existing provider abstraction. No public read by reference alone. Customer self-service tracking is part of M3: authenticated access only to records explicitly bound to the Supabase user UUID, with verified, expiring, single-use guest-claim links. Send email updates and reference numbers for guest communication; reference alone grants no access.

Transactional emails: receipt to customer and new-request alert to owner after successful persistence; confirmed appointment, proposed changes, cancellation/decline after authorized changes; completion summary and payment receipt only after verified recorded events. Reminders optional after scheduling policy and provider approval. Use idempotent durable notification records or the existing suitable outbox mechanism; track queued/sent/failed, retry without duplicate bookings or repeat emails where possible, redact logs, and show failures to the owner. Do not expose addresses or private customer details in email links. Reuse existing email infrastructure if suitable after inventory; no provider selected or activated by this plan.

Owner inbox and schedule: received requests, eligibility review, proposal/confirmation/decline, customer contact, upcoming schedule and conflicts, actual work/time/expense records, payment status, event and notification history. Later reporting: gross collected revenue distinct from estimated or unpaid work. M3 must include an authorized minimum review inbox before enabling customer intake; full reporting and operations follow in M4. Review privacy, consent, retention, cancellation, exact hours/buffers, contact fields, payment method and notification wording before launch.

Acceptance tests: optional-category and unlisted-task flow; 1–8 hour server estimates; mobile and keyboard review/edit; invalid/out-of-area requests; duplicate clicks and retries; failed database writes and failed emails; restricted scope declined; no unauthorized record access; concurrent confirmation conflict; full-day capacity; proposed reschedule and cancellation; correct email content and no false confirmation; no live charges or sends until separately authorized. Do not enable live intake before the owner review path, privacy policy and notification delivery are tested.

### Mobile visit execution and card checkout (M4, required before launch)

Owner-approved direction: Confirm → Arrive → Check Out. Make the owner visit screen simple enough to use on a phone at the customer's home. Keep a visible elapsed-time display and current estimated labor, but derive billable time and charges from durable server records. The timer continues across refreshes, device sleep and interrupted connections; no continuous browser process is required.

- Confirmation: after agreement, email a secure, expiring, appointment-bound provider-hosted card-setup link. Record scope, schedule, rate version, maximum authorized total, consent timestamp/version and payment provider identifiers. Explicitly authorize a $100 arrival payment and a second charge for the remaining balance at checkout, not a charge at card setup. Record setup pending/ready/failed separately from scope confirmation. Verify successful setup server-side; never store card numbers/CVC. Allow replacement card or customer-present authentication when required.
- Arrival: authenticated owner presses Arrived at the agreed start of the visit. Atomically record arrival timestamp once and create a stable arrival payment attempt for $100 (credited toward first-hour labor). Confirm card setup and consent; verify provider payment success before starting billable work. Record billable start separately if payment is delayed. If declined/processing/authentication required, do not claim paid or start billable work; resolve via secure payment link or agreed fallback. Duplicate taps must not reset timestamps or create duplicate charges. Track approved pauses, extra scope and expenses; require additional consent beyond the agreed authorization.
- Checkout: freeze end timestamp once; calculate billableMinutes = floor(total billable elapsed seconds / 60) and laborCents = 10000 + max(0, billableMinutes - 60) * 100. Add approved expenses and applicable taxes under agreed policy. Calculate remaining balance = total invoice less verified arrival payment and other valid credits. Show itemized review with arrival payment applied; deliberately confirm checkout and charge only a positive authorized remaining balance, not the full invoice again. A zero balance needs no second charge. Do not charge every minute separately. Work completion and payment remain distinct; a failed final payment never restarts or extends the timer.
- Settlement: use distinct stable idempotency keys and provider references for card setup, arrival charge and final balance. Prevent duplicate/parallel attempts; reconcile ambiguous results before retry. Verify signed events and expected amount, currency, customer, appointment, charge purpose and environment. Never mark paid solely from redirect. Track processing, action_required, failed, succeeded and refunded per payment; reconcile partial payment and outstanding balance. Send arrival acknowledgment/receipt when verified, then final itemized receipt showing both payments and total after full settlement. A declined final charge leaves a completed visit and outstanding balance, with customer-present payment/authentication fallback. Record notification delivery and safe retry.
- Safety and infrastructure: the existing Stripe Payment Link route handles legacy offerings, and its current webhook rejects live events and is limited to a fixed test invoice. Reuse suitable provider and idempotency patterns only after review; do not expose or repurpose the legacy fixed-price webhook as live appointment billing. Use the existing Supabase durable records and owner-only access, separate appointment payment references, test mode and verified webhook handling. Stripe saved-card setup and off-session use are candidate mechanisms (https://docs.stripe.com/api/setup_intents/object); confirm current provider terms, consent, authentication and exact configuration before implementation. Do not enable real payments, deploy hosted migrations, or send external messages without separate approvals.
- Acceptance: secure setup link expiration and replay, verified card readiness, consent for both charges, $100 arrival charge success/decline/authentication, no start until successful arrival payment, zero-balance checkout, $100 credit and final balance, arrival double-click, timer reload/recovery, pause/restart, invalid state, owner-only actions, time rounding and minimum charge, approved overage and expense, end-time freeze, duplicate checkout, concurrent requests, network timeout, authentication/decline, webhook replay and mismatched amount, verified receipt and refunds. Test all in a non-live environment. Test 45 minutes = $100.00, 61 = $101.00, 75 = $115.00, 130 = $170.00, 225 = $265.00, 240 = $280.00, 480 = $520.00, and partial-minute boundary cases. Test 60m59s = $100.00 and 61m00s = $101.00. Owner must approve nonbillable breaks, cancellation, taxes, receipts and authorized amount rules before real billing.

## 5. Decisions to resolve before launch

Final service list and licensing checks, including exclusion of services requiring AHCA homemaker/companion registration, in-home food preparation and allergy practices, transportation/recreation limits and insurance coverage; full-day scheduling, breaks and agreed expenses; scope/pricing of remote assistance and larger website/software projects; customer data and device-access procedures; insurance; business registration; geographic boundary; materials reimbursement; cancellation/late arrival policy; appointment time increments and travel buffers; payment methods; privacy and retention; launch date; brand visuals; final CALMER language. Avoid publishing unfinished policies as facts.

The proposed time blocks, supporting tagline and final wordmark/visual identity remain subject to owner review; do not turn provisional decisions into published policies.

## 6. Development and rollback

- Work only on the dated feature branch for CALMER. Before changing application code, inspect the current worktree, read applicable AGENTS.md and installed Next.js documentation, and preserve other work.
- Keep changes small, testable and reversible; update status and evidence ledgers when implementation or validation changes. Use Git history rather than duplicating historical specifications.
- Keep production unchanged until explicitly approved. If needed, use a reviewed forward revert; never force-push, destructively reset hosted data or bypass authorization.
- Existing stack and private system boundaries are preserved. No new database, worker host, provider or paid service without a demonstrated need and owner approval.

## 7. Historical reference

The prior portfolio and paused assistant roadmap remains available at [the immutable pre-consolidation revision](https://github.com/AbeJitsu/Need_This_Done/blob/6677d76b581a9ca66db4b93e9f9656b1cb614bd5/ROADMAP.md). It is historical reference, not an active CALMER work queue. Retain existing private security and release requirements in AGENTS.md, test strategy, launch checklist and factual ledgers.
