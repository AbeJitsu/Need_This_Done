# NeedThisDone Roadmap

This is an execution list, not a second vision document. Start with the
[canonical product and operating vision](README.md)
before adding work here.

## Active CALMER sequence — 2026-12-02

Follow [CALMER Home Services implementation plan](docs/CALMER_HOME_SERVICES_PLAN.md). Establish scope and the brand/philosophy first, rebuild essential public pages, add manual booking requests, then owner operations and later payment capabilities. Test each milestone before review; release and domain changes remain separately approved.

## Historical portfolio sequence — 2026-10-02

1. Make the deployed front door useful to hiring managers: introduce Abe, show working examples, and provide short paths to the project, approach, experience, and contact.
2. Publish three inspectable examples: a React interface with browser persistence, a real bounded validation API, and a reproducible bug with regression tests.
3. Verify keyboard access, error recovery, mobile layouts, and the production build. Publish a dated branch preview before reviewing promotion.
4. Expand the portfolio only when a new example shows a distinct, useful capability. The immediate evidence is independent work, not invented client projects.

Assistant expansion, worker hosting, and scheduled agent execution are paused. The retained proof sequence below is historical guidance if a practical outcome warrants resuming it. Local Mac hosting is not a requirement for this portfolio or its examples.

## Assistant-first finish line (paused)

The first release-worthy proof is one real, controlled LLM client → Supabase →
configured worker-host workflow. Local tests alone do not meet this finish line.

```text
[ Owner requests work in the browser ]
                 |
                 v
[ Hermes returns a bounded plan and allowed model route ]
                 |
                 v
[ Owner approves the frozen plan in the browser ]
                 |
                 v
[ Configured local or cloud worker claims it outward and returns result, cost, and private assets ]
                 |
                 v
[ Owner reviews the evidence in the authenticated browser ]
```

It is complete only when all of these are true:

1. The browser shows the requested work, plan, tool authority, expected asset,
   model route, and any cost before execution.
2. A designated read-only task is claimed by the outbound-only rehearsal Mac
   and returns its result, cost record, and reviewable private asset without
   changing client, production, or worktree state.
3. An unapproved, altered, expired, stopped, or paid-route task fails closed.
4. A later, separately approved coding rehearsal changes only its designated
   worktree and returns a reviewable diff and evidence. It does not begin until
   the read-only proof is accepted.

## Preserved assistant sequence (paused)

1. Keep one durable browser approval and private-asset lifecycle in Next.js and
   Supabase; remove or avoid duplicate queues, dashboards, memory stores, and
   control planes.
2. Keep the site-account-to-MCP boundary separate from worker authentication:
   site login identifies the owner, an owner-scoped bearer credential authorizes
   `/api/mcp`, and Hermes/OpenClaw retain their private worker-host credentials.
   Store only token hashes and show raw MCP tokens once; prove migration 113 and
   RLS locally before any hosted migration or endpoint proof.
3. Connect the signed private bridge to a real loopback OpenClaw Gateway on a
   correctly configured local computer or cloud machine, while preserving the
   outbound-only boundary and frozen-plan checks. The MacBook Pro is the first
   rehearsal example and the Mac mini is the intended always-on example; neither
   is a permanent architecture requirement.
4. Use Hermes to return the bounded plan and approved model route. Prefer an
   allowed OpenRouter free route; surface a paid route for separate browser
   approval instead of silently falling back.
5. Keep the existing `REDIS_URL` integration for transient acceleration and
   coordination only. Add no second durable queue or database.
6. Configure the private vector-memory projection with
   `UPSTASH_VECTOR_REST_URL`, `UPSTASH_VECTOR_REST_TOKEN`, and the optional
   `VECTOR_MEMORY_NAMESPACE`. The vector index must have a hosted embedding
   model; vector memory must never restore the retired chatbot or page
   indexing.
7. Rehearse and record the read-only workflow. Then separately approve and
   rehearse one tiny Codex worktree task.

## Scheduled-work readiness — 2026-09-18

The `feature/work-hermes-scheduler-2026-09-18` branch records the intended
ChatGPT Work → NeedThisDone MCP → durable schedule → outbound Mac mini Hermes
path in
[`bridge/rehearsal/MAC_MINI_HERMES_SCHEDULER_SETUP.txt`](bridge/rehearsal/MAC_MINI_HERMES_SCHEDULER_SETUP.txt).
It now includes the draft-only durable schedule/run foundation and outbound
Hermes tick loop. It does not activate a Mac, connect ChatGPT Work, expose
schedule-management MCP tools, or make the current MCP dispatcher live.

The next implementation slice is schedule management: validated IANA timezone
creation, pause/resume, and owner-visible review history. The durable layer
already coalesces a missed daily run and inserts at most one approval-required
run for its schedule-time identity. Hermes remains outbound-only and never
accepts an inbound connection. MCP tools and a ChatGPT Work-compatible OAuth
2.1 resource server are separate code and hosted-proof increments. The first
pilot remains draft-only; coding and all external actions keep per-run approval.

## MCP account boundary — 2026-09-10

The account-authentication increment establishes one narrow boundary: an
authenticated NeedThisDone owner creates and revokes owner-scoped credentials
from Account Settings, and a compatible LLM presents that bearer credential to
`/api/mcp`. The server resolves the owner and credential, rejects missing,
malformed, revoked, expired, cross-origin, or unavailable-storage requests,
records last use, and passes the owner context into the Hermes contract. Raw
tokens are never persisted and are returned only in the creation response.

This does not authenticate or activate Hermes/OpenClaw on a worker host, wire
durable MCP-to-Hermes dispatch, activate Redis or vector memory, prove hosted
Supabase/Vercel, or rebuild the chatbot. The required next proof is disposable
local Supabase migration 113/RLS plus the local account/API/MCP checks; hosted
promotion remains a separately approved later stage.

## Authenticated owner workspace — 2026-09-11

The feature branch now makes `/dashboard` the authenticated owner-facing place
to review durable requests, current status, updates, checks, references, and
results. It uses the existing Supabase session and owner ID, with migration 114
adding read-only owner policies for workflow records and immutable artifact
versions. The previous operator cockpit is preserved at `/admin/operations`;
operator planning, approvals, dispatch, worker controls, and internal health
remain behind the existing operator boundary.

This first slice is read-only. It does not claim that a public contact request
is linked to an owner, that the Hermes dispatcher is live, or that a worker has
completed a customer workflow. The next implementation slice is to connect an
accepted request to an authenticated owner record, then add the approved
request-creation path and a private-file preview once the local RLS proof is
green.

## Foundation progress map — 2026-09-09

| Capability | Current state | Next proof |
| --- | --- | --- |
| Vision and operating boundaries | Canonical in `README.md` and this roadmap | Keep implementation aligned with the approval and source-of-truth rules |
| Browser approval and durable workflow lifecycle | Built and locally tested through the retained `agent_plans` / run / task records | Complete a real read-only worker-host rehearsal |
| Redis | Existing `REDIS_URL` client is active for cache, rate limits, and deduplication | Use it for transient workflow signals only after durable dispatch exists |
| Vector memory | Private Upstash Vector adapter and environment contract are implemented locally; chatbot/page indexing remains retired | Configure the index and run a namespaced upsert/query check |
| MCP facade | Device-independent schemas, owner-scoped account credentials, a local Streamable HTTP handler, owner-context propagation, and an opt-in stage-reporting Playwright diagnostic are implemented and tested; the diagnostic now enforces real local Supabase first and a separate hosted read-only profile; production remote access and Hermes persistence wiring remain pending | Pass migration 113/RLS and the local profile, then the hosted profile, then connect the dispatcher to durable Hermes records |
| Worker host | Any correctly configured local computer, private server, or cloud machine; not activated | Configure the private bridge environment and validate the loopback Gateway |
| MacBook Pro (example) | Abe's interactive coding and first bridge-rehearsal host | Use for the first rehearsal if selected |
| Mac mini (example) | Intended always-on worker-host example; not activated | Repeat the approved worker proof if selected |
| OpenClaw/GitHub coding worker | Coding worker contract remains future; OpenClaw is the worker and its Codex agent runtime is the coding engine | Add isolated worktree, branch, checks, commit SHA, and review evidence |

## Test evidence map

Each capability must carry the narrowest useful evidence at each layer:

| Layer | Evidence we can build now | What remains later |
| --- | --- | --- |
| Unit | Pure validation, credential hashing/redaction, MCP auth outcomes, owner-scoped API behavior, status mapping, Redis coordination helpers, and vector REST request/response tests | None for deterministic behavior |
| Contract | MCP/Hermes schemas, bridge signatures, worker payloads, Supabase lifecycle shapes, Redis signals, and vector provenance metadata | Confirm the live clients use the same contract |
| Integration | Disposable local Supabase/RLS including migration 113, controlled Redis, signed bridge routes, and mocked Upstash REST; the MCP diagnostic adds a real local-Supabase-first check | Hosted Supabase, Upstash account, and Mac runtime integration |
| Browser/E2E | Existing approval/review journeys plus the opt-in MCP vertical-slice diagnostic with health, auth, discovery, and workflow-stage evidence | A real worker-backed journey, vector projection, and remote compatible-LLM connector |
| Live rehearsal | Not available in this environment | Selected local/cloud worker host, Vercel, Supabase, Redis/vector, provider, and durable result |

Passing local tests never changes a capability to “live” or “hosted.”

## TDD policy and test-suite audit

Test count is not the quality measure. A test is retained when it protects at
least one of these things:

- a user-visible outcome or API response;
- a security, approval, ownership, or source-of-truth boundary;
- a durable data invariant or migration/RLS rule;
- a replaceable-worker or provider contract; or
- an accessibility, responsive, or retirement requirement that would be easy
  to regress silently.

The test-first sequence for each new capability is: write the smallest failing
contract test, implement only enough behavior to pass it, run the narrow test,
then run the relevant broader gate and record the evidence here and in
`docs/RELEASE_EVIDENCE.md`.

| Current suite | Why it exists | Audit decision |
| --- | --- | --- |
| Required deterministic unit/API tests: 70 files and 370 tests in the latest code gate | Fast feedback for validation, authorization, idempotency, provider adapters, public contracts, and pure library behavior | Keep behavior coverage; consolidate shared fixtures/helpers only when failure meaning stays clear |
| Security, RLS, schema, and provider-recovery suites | Prove database permissions and durable invariants that mocked unit tests cannot prove | Keep separate from the fast unit gate and run through `verify:database` |
| Accessibility tests: 6 files and 60 tests | Protect keyboard, semantic, and axe-level regressions on retained UI primitives and flows | Keep the meaningful accessibility matrix; parameterize repeated setup rather than deleting variants |
| Browser/E2E suites | Prove route composition, authentication, approval, recovery, responsive behavior, and real browser boundaries | Keep focused journeys; do not treat every page assertion as an end-to-end workflow proof |
| Bridge and worker tests | Prove signatures, frozen-plan checks, loopback behavior, artifact safety, and no-delivery defaults | Keep worker safety tests separate because the Mac runtime has platform-specific evidence |
| Retired-surface and documentation tests | Prove that removed systems do not quietly return and that canonical docs remain aligned | Keep one focused assertion set per boundary; remove only after the boundary itself is removed |

The first audit found no safe behavior deletions yet. The apparent volume is
mostly separate boundaries and parameterized UI/accessibility cases. The
initial consolidation target is test setup and repeated fixtures, not
assertions. Any future test removal must name the invariant it duplicates,
show the surviving test that protects it, and be followed by a full relevant
gate. A passing test that only mirrors implementation details is a candidate
for replacement with a public-contract assertion.

## Explicitly not active

- Treating the separately approved public outcome-partner front door, Website
  Fix, or Managed Automation as a change to the assistant product direction.
- A public worker endpoint, public Mac backend, autonomous agent, or a second
  owner-control surface.
- Automatic external messages, publication, spend, or system changes.
- New providers, integrations, agent roles, or tools without a need proven by
  the assistant workflow.

## Public homepage and optional `/system` proof

The public homepage explains what NeedThisDone does, how it works in practical
terms, and why visitors should share their vision. Its primary navigation is
What We Do → How We Work → Examples → Why Us, and the page ends with Share Your
Vision. How We Work remains part of the primary reassurance path. The page
keeps the work understandable without requiring technical detail.
The public [system overview](app/app/system/page.tsx) stays focused on the
plain-language difference between a conversation and a controlled path from
request to result. It explains the four stages—define, approve, execute, and
review—without exposing internal providers, evidence commands, or operational
status. The private operator workspace at `/admin/operations` owns the detailed
proof lanes, worker health, and implementation state.

Keep `/system` available as optional detail from a contextual Work-page link and
its direct URL, while keeping it out of the primary homepage navigation, global
footer, and conversion path. Changes to the homepage sections, CTA destinations, footer
link, card geometry, or motion must update the homepage assertions in
`app/e2e/ai-employee-product.spec.ts` and the factual ledgers. Changes to the
system stage model, metadata, direct CTAs, or responsive card geometry must
update its route assertions and the same ledgers.

## Public `/system` case study

The public [system background](app/app/system/page.tsx) describes a paused
experiment and its original design goals. It must say that the complete live
workflow remains unproven and keep the active portfolio examples easy to reach.
If its stage model,
stack descriptions, CTA destinations, or responsive card geometry changes,
update the route assertions in `app/e2e/ai-employee-product.spec.ts` and record
the new validation in [Project status](docs/PROJECT_STATUS.md) and [Release evidence](docs/RELEASE_EVIDENCE.md).

## Later, only under a new approval

- Hosted migration, deployment, secret provisioning, provider activation, or
  Mac runtime activation. Each connection needs its own scoped approval.
- External email, publishing, spend, or customer-facing automation.
- Any expansion of the assistant's authority, the private asset policy, or the
  browser-visible product surface.

The current factual state and validation record live in
[Project Status](docs/PROJECT_STATUS.md) and
[Release Evidence](docs/RELEASE_EVIDENCE.md). The four-gate implementation
checklist lives in [Build Progress Map](docs/BUILD_PROGRESS_MAP.md), and the
`/system` page presents the paused experiment without claiming live proof.
