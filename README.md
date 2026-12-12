# CALMER Home Services (NeedThisDone)

This repository evolved from the NeedThisDone portfolio into CALMER Home Services. The informational website is live; operational booking and payments remain closed. Build and prove changes on the dated development branch before asking for production approval.

## Active direction — 2026-12-02

**Mission:** Make everyday life easier, homes more functional and life more fulfilling by providing dependable, flexible and respectful assistance.

**Vision:** Be the trusted person customers call when they need an extra pair of hands, practical or technical expertise, assistance with an everyday task or project, or help participating in an activity. Sell dependable time, availability and capabilities rather than a rigid menu of tasks. Help people improve how they use their homes, technology and everyday time, whether we work alongside them or independently on an agreed task. Preserve physical and digital skills while making ordinary household chores equally welcome. Keep the business simple, transparent and sustainable for one independent operator. The website exists to support this business.

**Customer promise:** One dependable person. Your priorities. One transparent per-minute visit model. Every appointment and activity is mutually agreed, subject to legal scope, safety, skill, insurance and availability.

## Four customer outcomes

Public tile labels: **Everyday Help**, **Home & Organization**, **Tech Help**, and **Fun & Recreation**. Customers can mix categories. Ask what is most important or time-sensitive and agree on what to do first; this does not jump the booking queue. Fun & Recreation covers agreed help with hobbies and activities, not advertised passenger transportation. Any passenger ride as part of paid work stays outside offered scope until coverage and applicable requirements are verified. Agree on materials, admission, and other expenses with the customer before spending.

- Make life easier: ordinary household chores, laundry, meal preparation and errands.
- Make homes more functional: organization, assembly and practical nonregulated improvements.
- Make technology more useful: hardware, software, websites and technology coaching.
- Make life more enjoyable: mutually agreed shared projects, hobbies and recreational activities.

These examples are candidates subject to legal scope, safety, skill, insurance and availability. Proposed supporting message: Your priorities. Our time. A better everyday life.

## Website positioning

Lead with the quality of everyday life, not a trade or a list of chores. Organize public service discovery around the four customer outcomes above; retain detailed service pillars as examples beneath those outcomes. Customers can delegate an agreed task or work alongside the specialist. The service is dedicated time and flexible assistance, not unlimited availability, a care agency or a promise to perform every requested activity.

Proposed homepage hierarchy: NeedThisDone.com / CALMER Home Services; outcome-led headline about making everyday life easier; four customer outcomes; illustrative mixed-task visits; transparent hourly estimates; the person and CALMER philosophy; service area and scope boundaries; Request a Visit and a free-text invitation. Use the existing cream/green design as a starting point, with warm, practical imagery of functional spaces, everyday tasks and technology. Illustrative imagery must not be presented as completed customer work. Only publish service examples cleared for legal scope, safety, capability and insurance. The proposed supporting line and final visuals remain subject to owner review.

## Product and operating model

- Working brand hierarchy: NeedThisDone.com is the prominent website identity and existing domain; CALMER Home Services (C-A-L-M-E-R, reflecting the framework) is the service identity immediately underneath. Current preview supporting line: "Your priorities. Our time. A better everyday life." Use "Need something done that isn't listed? Just ask." as an invitation. Final wordmark, tagline and visual design remain subject to owner review.
- Role: Home Services Specialist, serving Citrus County, Florida. Exact service radius and launch date remain to be confirmed.
- Offer: Dedicated time for multiple eligible household, personal, lifestyle and digital tasks. The examples below are illustrative, not an exhaustive menu or a claim that every activity is currently available. Verify local/state requirements, insurance and readiness before advertising or accepting each category. Exclude all services requiring specialized licenses, certifications, permits or provider registration.
- Pricing direction approved December 4: $1 per completed minute of travel and $1 per completed minute of on-site work, with no $100 minimum. Show each estimate separately before agreement, and cap travel at the amount agreed; a shorter drive costs less. The separate 30-minute scheduling buffer, personal stops and breaks are not billable. Short local visits are welcome. Use an approximately 25-mile service radius as a planning input, not a published guarantee; exact center and boundary remain private and need confirmation. Materials and other approved costs are separate. Remote and larger software work remain individually scoped. The public calculator illustrates this direction and never submits a request. The isolated regression tests still use the old rate; they cannot authorize live booking or payment.
- Domains: retain NeedThisDone.com as the primary website address. CalmerHomeServices.com may be considered as an optional secondary domain, subject to verification and owner approval. No domain switch is required. Domain purchase, DNS, canonical URL and redirects require separate approval.
- Booking: Allow an end-to-end appointment request directly from the homepage and reuse the same flow on /booking. Every public customer page offers Request a Visit and Ask a Question, with useful links to supporting pages. Use optional service selections, free-text goals, minute-based work estimates for short or long visits, preferred date/time, service location, contact details and review. Request first, persist a durable record and reference number, acknowledge receipt, and manually confirm scope, availability, location and agreed estimate. Do not require a customer account for the initial request, imply instant confirmation or collect payment at initial request. After durable request receipt, use Resend to email an acknowledgment and expiring private tracking link to the requested email address. Email is the launch channel; SMS and mobile-number collection are deferred. Automatically create the tracking record, not a full authentication account or privileged identity. A guest can see only the current customer-safe appointment status and a general next step through the private link without sign-in. After the owner taps I’m on my way, send a status update without a precise location. Use an expiring timer link for the customer-safe elapsed time allowed by its purpose, without billing details or sign-in; keep the original request link status-only. Provide a prominent Sign in to see details action that returns the customer to the authorized appointment after Google sign-in. Require authenticated, verified record ownership for detailed scope, schedule, estimates, rescheduling/cancellation requests, payment history and receipts. Card setup after acceptance remains a separate purpose-bound secure provider-hosted flow with verified identity and consent; a status link alone cannot authorize payments or changes. Offer optional Google sign-in through the existing authentication system and a private customer appointment portal with status, agreed scope, estimates, secure card setup, payment summaries, receipts and repeat requests. Link a guest request to an account only through verified ownership and a short-lived single-use claim flow; a reference number or unverified email match does not grant access. Customer identity never grants operator access. Transactional notifications and customer tracking require tested intake and separate hosted/provider approval. Avoid unsubstantiated claims.

## Architecture: reuse first, brand independent

Brand names belong in presentation and configuration, not durable domain objects, database tables, schemas, functions or API routes. Use stable business vocabulary. Reuse compatible existing records, interfaces, auth, validation, provider operations, transactional email and scheduling; extend narrowly when necessary. Create objects only for demonstrated missing behavior or isolation. Do not rename working legacy objects solely for consistency; do not revive retired commerce or broaden historical customer access to private tools. Prefer a small coherent model with tests over duplicate stores or generic abstraction frameworks.

### Future option: reusable setup for other single-owner businesses

After CALMER proves the workflow, consider a template with one separately owned repository, Supabase project and deployment per business. Put copy, contact details, hours, service area and compatible settings in a small validated configuration; keep secrets and customer records outside Git. Owners could request changes in ordinary language, review a branch preview and approve publication without needing to use Git directly. Validate with one second business before investing in tenant management or automated provisioning. This is a future option, not part of the CALMER launch.

## After the visit

Invite optional private feedback after checkout, from the existing receipt email and signed-in appointment. Use three labeled choices: Happy, Meh, and Unhappy. Feedback is independent of tipping. Offer No tip, 7%, 15%, and 25%, with 7% suggested and no tip added without confirmation. Use settled labor only, not travel, expenses, or tax. Show the exact dollar amount, require a separate customer-confirmed payment, and never apply a tip to the existing card authorization. Use: “Tips are never required, but always appreciated.” Real delivery and tip payments require separate approval.

## Secure frontend and backend contract

Supabase Cloud is the durable source of truth for customer identity, appointment records, lifecycle events, billing and notification state. Every functional customer or owner workflow must include a matching server validation and authorization boundary, versioned schema/migration if needed, persistent records, safe failure handling, and tests proving the expected data is saved and unauthorized access is denied. A UI-only preview is labeled explicitly and never treated as a working operational feature. Reuse the existing Supabase Auth session, owner role checks, validation and provider infrastructure where suitable. Keep guest requests server-mediated; account reads restricted to explicitly linked authenticated user IDs; guest tracking reads limited to one appointment's minimal status through a verified expiring scoped token; detailed information and changes require verified authenticated ownership. Account claims and separate purpose-bound payment setup require verification and consent. Operator actions are separately authorized and raw card data remains with the payment provider. No browser service-role secrets, untrusted role metadata, or permissive policies. Keep private legacy tables and workflows isolated; inspect hosted migration history and grants before proposing an additive migration. Local/test verification, backup, dry run, hosted migration and production activation are separate gates.

## Appointment timekeeping and payment

The owner uses **Confirm → On my way → Arrived → With customer → Check out**. Show estimated travel, estimated visit time and agreed caps before acceptance. Use one billable clock starting when Abe actually departs and ending at checkout. Travel, waiting at the door and time with the customer count unless Abe taps Pause. Neither the 30-minute scheduling buffer nor a pause is billed. Arrived marks the start of a separate 20-minute contact window, not a second meter. With customer clears that deadline. If nobody answers, Abe can end the visit at the deadline; elapsed time stops accruing at that point even if he taps No answer later. Agree and disclose the no-show charge and rounding rules before enabling billing. Reuse verified account, consent and card-setup readiness; a saved card is not a charge. Freeze the time at checkout and use the agreed rates and limits for one private itemized settlement, not a charge at departure or arrival. Retries never restart the clock or duplicate a charge.

A future opt-in availability hint may display **Abe is nearby** for a broad service area, with about five miles as a private eligibility threshold. Do not return an exact distance, a moving circle or pin, a current or previous customer address, or a precise timestamp for a location update. Do not let arbitrary repeated address queries reveal a moving origin. Keep the customer’s own estimate separate from the public hint. Use manual drive minutes until private routing is separately approved; no change to the 24-hour booking rule.

Rates come from one validated, versioned pricing policy for new quotes. On agreement, save a server-validated copy of the applicable rates, caps and pricing version with the existing consent so defaults can change without altering an agreed visit or receipt. Retain the older `visit-labor-v1` test artifacts for regression, not for new launch quotes. See [pricing migration](ROADMAP.md#d-finish-timekeeping-and-payments-maintainer--abe) for build and proof steps. No provider activation or hosted changes without separate approval.

## Service pillars and launch boundaries

- Everyday household assistance: laundry, dishes, changing linens, routine household chores and helping with everyday projects.
- In-home meal preparation: prepare ordinary meals using the customer's kitchen, with agreed ingredients, food-safety practices and allergy precautions; no medical diets, commercial food production or catering. Offer ordinary in-home meal preparation only when the specific arrangement requires no specialized authorization.
- Home maintenance and assembly: eligible minor repairs, painting, furniture assembly and similar nonregulated work.
- Cleaning and organization: household cleaning, decluttering, closets, garages and storage.
- Outdoor assistance: eligible outdoor chores, basic property upkeep and routine pool care, subject to demonstrated readiness.
- Computer and technology: hardware, software, networking and devices.
- Digital services: websites, development and scoped software/automation projects.
- Personal assistance: shopping, errands and everyday projects, within authorization and insurance limits.
- Lifestyle assistance: mutually agreed nonmedical shared activities, fishing and outings; exclude regulated guiding, paid passenger transportation, compensated vessel operation and recreational services requiring specialized authorization. Shared activities must be lawful without such authorization and covered by insurance.

### Non-negotiable legal scope

Do not advertise, quote, accept or perform any service that requires specialized occupational or service-specific licensing, certification, permits or provider registration. If uncertain, decline or defer until verified. Customer consent, disclaimers, hourly billing and a homeowner's ability to perform DIY work do not authorize compensated regulated work.

Exclude hardwired ceiling fan and light fixture installation, switch/outlet replacement, electrical wiring, regulated plumbing, HVAC, roofing, structural or permit-required contracting and regulated pool-equipment work. Florida DBPR lists paid ceiling fan installation among electrical services requiring licensure. Verify exact scope and local requirements for ordinary tasks. See [Florida DBPR](https://www2.myfloridalicense.com/).

Exclude regulated homemaker/companion services, hands-on personal care, nursing, medication administration, commercial food production, paid passenger transportation and regulated recreational services. Florida section 400.509 requires registration for covered homemaker/companion services. Verify ordinary household assistance, meal preparation, errands and shared activities for their specific circumstances, applicable rules and insurance before offering them. Do not market as a care provider. See [Florida Statutes 400.509](https://www.leg.state.fl.us/statutes/index.cfm?App_mode=Display_Statute&URL=0400-0499/0400/Sections/0400.509.html).

General business registration, tax receipts and insurance obligations remain separate requirements. Customer-facing scope message: We help with everyday tasks that do not require a licensed professional or other specialized authorization. If a request falls outside our legal scope or capabilities, we will let you know.

## Computer, technology and website services

Technology is a core service category, not a discontinued offering. The owner's existing technical support and software development experience complements physical home services.

- Hardware and devices: computer and peripheral setup, diagnostics, compatible upgrades, printers, phones, tablets, TVs, home Wi-Fi and plug-in smart devices, within demonstrated capabilities.
- Software: application setup and troubleshooting, operating system updates, file organization, backup assistance, email and account setup, and everyday technology coaching.
- Websites and development: building websites, maintaining existing websites, troubleshooting, accessibility and usability improvements, and scoped software development requests.
- Assess each request before accepting work. Obtain authorization before accessing systems or data; protect customer privacy and credentials, agree on backups and potentially destructive changes, and avoid promises of data recovery or security outcomes.
- The standard hourly visit model remains unchanged. Confirm separately how remote work, larger website/software projects, hosting costs and any ongoing maintenance will be scoped and priced before publishing those policies.

## Open-ended service requests

Customer-facing invitation: **Need something done that isn't listed? Just ask.**

The service catalog is illustrative, not exhaustive. Invite customers to describe unlisted tasks on the homepage, services, FAQ and booking pages. Allow free-text task requests without forcing an existing category. Review each request for skill, safety, legal scope, time, equipment and materials before accepting; decline or suggest an appropriate licensed professional when necessary. Do not imply that all requests can be fulfilled.

## CALMER philosophy

CALMER is our operating philosophy, not simply a name or a set of rules imposed on customers. Explain it in everyday language on a dedicated /philosophy page, with a short introduction on /about and a link from the homepage and footer.

| Principle | Customer-facing spirit |
|---|---|
| Cooperate First | Listen, ask rather than assume, and seek a workable solution together. |
| Assert Boundaries | Respect limits, safety, scope and each person's right to decline. |
| Let It Go | Forgive honest mistakes without ignoring harmful or repeated patterns. |
| Make It Clear | Make expectations, prices, priorities and commitments understandable. |
| Exit Respectfully | If a disagreement cannot be resolved, step away professionally and safely. |
| Return & Repair | Reconnect when appropriate, take accountability and correct what can be corrected. |

Illustrate with examples: agree on the task list before work; explain when a licensed trade is needed; discuss any materials or changes before spending; resolve concerns respectfully. No promises of unlimited rework or compulsory customer participation. The owner will review final public wording.

## Project execution

[ROADMAP.md](ROADMAP.md) is the single active implementation roadmap: page inventory, milestones, acceptance criteria, open decisions and release gates. [Project status](docs/PROJECT_STATUS.md) records actual progress; [Release evidence](docs/RELEASE_EVIDENCE.md) records verified results. Existing portfolio and private assistant code are preserved until reviewed. No worker expansion, hosted migration, provider activation, domain change or production promotion is authorized by this vision alone.

## Historical portfolio direction — 2026-10-02

The dated `feature/hiring-portfolio-2026-10-02` branch realigns the public site around demonstrable development work. `/examples` contains a React task board with browser persistence, a bounded Next.js contact-validation API, and a reproducible duplicate-detection example. The API returns a preview and stores no records. The site identifies AI-assisted development openly and claims no client projects or business results.

The earlier private assistant experiment is paused. Do not add worker hosts, agent chains, recurring execution, or local-machine infrastructure until a specific useful outcome justifies that work. Any future execution design should be evaluated against managed cloud options and the owner's current workflow. No new cloud runtime is provisioned by this portfolio change.

## Preserved assistant design

The repository also contains a private assistant and control-system experiment for turning a person's plain-language request into controlled, reviewable work. The following design and proof requirements remain the reference if that experiment is resumed.

In simple terms:

1. You explain the outcome you want.
2. The system records the request and prepares a bounded plan.
3. You review and approve what may happen.
4. A configured worker can perform only that approved work.
5. The result, evidence, cost, and any unfinished work come back for review.

The goal is not an uncontrolled autonomous agent. The goal is a durable record of what was requested, what was approved, what actually happened, and what should happen next.

## Assistant implementation status (paused)

The repository contains a substantial local implementation, but the complete live workflow remains unproven and active assistant expansion is paused. The table below is the authoritative high-level status as of September 18, 2026.

| Proof gate | Status | What that means |
|---|---|---|
| Contract | Built locally | The MCP/API shapes, owner-scoped credentials, authentication seam, safety rules, and focused tests exist. |
| Local control plane | Next proof | Disposable local Supabase must pass migration 113/RLS checks, followed by a local MCP workflow diagnostic. |
| Hosted control plane | Pending | Vercel, hosted Supabase, Redis, and secure remote LLM-client access have not been proven together. |
| Worker execution | Pending | A configured local computer, private server, or cloud machine has not yet completed a real NeedThisDone workflow end to end. |

A green-looking contract or passing local test does not mean that a hosted service, live worker, provider, or customer workflow is active.

## What is actually built

The codebase currently includes:

- A Next.js application with authenticated account, planning, approval, status, and private-asset surfaces.
- An authenticated `/dashboard` owner workspace for request status, updates, checks, references, and results; the operator cockpit remains at `/admin/operations`.
- An authenticated `/api/mcp` endpoint using the Model Context Protocol transport.
- A deliberately small MCP contract with three tools:
  - `start_workflow`
  - `get_workflow_status`
  - `list_workflows`
- Owner-scoped `ntd_mcp_` credentials that can be created and revoked from Account Settings. Only a SHA-256 hash and redacted metadata are stored; the raw token is shown once.
- Supabase migrations, Postgres/RLS rules, and durable records for authentication, plans, approvals, tasks, costs, results, and private assets.
- A Redis client for temporary coordination such as locks, leases, heartbeats, caching, and deduplication.
- An Upstash Vector adapter for optional, provenance-bearing semantic retrieval.
- Signed worker-bridge contracts and OpenClaw safety rules for frozen plans, isolated worktrees, tests, commits, and evidence.
- Unit, contract, database/RLS, route, accessibility, and browser diagnostic tests.

## What is not yet proven

These capabilities are designed and partially implemented, but should not be described as live:

- A remote LLM client completing a secure hosted connection to NeedThisDone MCP.
- The default MCP dispatcher creating durable Hermes workflows; it currently fails closed until the durable Hermes persistence adapter is connected.
- Durable recurring schedules, schedule-specific MCP tools, missed-run handling, or a ChatGPT Work OAuth connection to NeedThisDone MCP.
- Hosted Supabase migration 113, hosted secrets, hosted Redis, or remote MCP reachability.
- A live Upstash Vector index and memory projection.
- A NeedThisDone-controlled worker run on the MacBook Pro, Mac mini, private server, or cloud host.
- A real worker-generated GitHub change completed through the full NeedThisDone workflow.
- Automatic merging, deployment, external messaging, spending, or customer actions.

Local tests and deterministic provider doubles prove code behavior and safety boundaries. They do not prove hosted connectivity, live provider use, worker execution, or customer outcomes.

## How the intended system works

```text
You describe an outcome
        |
        v
NeedThisDone records the request and creates a bounded plan
        |
        v
You review and approve the plan
        |
        v
A configured private worker performs only the frozen approval
        |
        v
The system stores the result, cost, evidence, and next decision
        |
        v
You review everything through the authenticated browser or LLM client
```

The LLM client is the conversation and reasoning layer. It may be ChatGPT, Claude, another compatible LLM, or a custom application. The client does not become the worker, database, queue, or merge authority.

Hermes is the planned workflow coordinator. It validates requests, tracks workflow state, assigns approved work, and returns reviewable results. OpenClaw is the replaceable coding worker that runs through its configured Codex runtime on a correctly configured private host.

## Stack in plain English

| Component | Purpose |
|---|---|
| Next.js and Vercel | The web application and internet-facing control-plane boundary. |
| Supabase/Postgres/Storage | Durable product truth: users, plans, approvals, tasks, results, costs, and private assets. |
| Redis | Temporary coordination only; it is not the permanent database. |
| Upstash Vector | Optional semantic retrieval of selected, provenance-bearing findings. |
| Hermes | Workflow planning, approval, coordination, and result tracking. Durable dispatch is still pending. |
| OpenClaw and Codex runtime | The private coding worker on a configured local or cloud host. Live NeedThisDone execution is still pending. |
| GitHub | The source of truth for code, branches, commits, and pull requests. Merges and production promotion remain manual, reviewed decisions. |

The MacBook Pro and Mac mini are implementation examples, not architectural requirements. Any correctly configured private local, server, or cloud worker host may eventually be used.

## Public website and private assistant

NeedThisDone has two related but separate boundaries:

- The current production public website presents the historical developer portfolio. The CALMER feature branch will replace that customer-facing experience with home services and manual appointment requests. A public submission does not approve work or expose the private worker.
- The private assistant is the authenticated system described above. It owns the planning, approval, execution, and evidence lifecycle.

The public [`/system` background](app/app/system/page.tsx) labels the original request-to-result design as a paused, unproven experiment. Internal proof and operational status are rendered only in the authenticated operator workspace at `/admin/operations`, using [`app/lib/system-progress.ts`](app/lib/system-progress.ts).

## Documentation and evidence

- [Roadmap](ROADMAP.md) — the sole active CALMER implementation plan, page dispositions, priorities and acceptance criteria.
- [Project status](docs/PROJECT_STATUS.md) — implementation state, validation results, blockers, and rollback notes.
- [Release evidence](docs/RELEASE_EVIDENCE.md) — what is verified, pending, or not claimable.
- [Build progress map](docs/BUILD_PROGRESS_MAP.md) — the private operator checklist for implementation proof.
- [Test strategy](docs/TEST_STRATEGY.md) — what each test layer proves and does not prove.
- [Launch checklist](docs/launch/LAUNCH_CHECKLIST.md) — separately approved hosted-promotion controls.
- [Mac mini Hermes scheduler runbook](bridge/rehearsal/MAC_MINI_HERMES_SCHEDULER_SETUP.txt) — activation-gated host preparation and the implementation proof sequence for scheduled work.
- [Supabase guide](supabase/README.md) — schema and durable-data boundaries.

## Local development

Application copy must not contain em dashes. `npm run check:public-copy` scans
all application routes, components, shared libraries, content, and text assets.
It checks decoded string literals, JSX, metadata, HTML entities, and CSS text
while ignoring developer comments. The check runs before every production
build; its regression tests run in the required unit suite. Generated public
report prose containing an em dash falls back to reviewed deterministic copy.

```bash
cd app
npm install
npm run dev
```

Useful checks include:

```bash
npm run verify:code
npm run verify:database
npm run test:hermes-mcp:local
```

The local MCP diagnostic is intentionally local-first and reports the first missing boundary. The hosted diagnostic is read-only by default. Hosted migration, deployment, secret provisioning, provider activation, worker activation, external actions, and production promotion each require separate review and approval.
