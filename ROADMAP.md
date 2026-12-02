# CALMER Home Services — Master Roadmap

Updated: 2026-12-02  
Working branch: `feature/calmer-home-services-2026-12-02`  
Status: Outcome-led website strategy documented; application drafts need realignment. Coding paused pending owner direction.

## 1. Direction and scope

Read [README.md](README.md#active-direction--2026-12-02) for the authoritative business vision, pricing, service model and CALMER philosophy. This roadmap is the sole active execution plan; do not create competing roadmaps. Update this file when scope or priorities change, and record actual progress in [Project status](docs/PROJECT_STATUS.md).

The goal is a real, sustainable local household, personal, lifestyle and technology assistance business, not a software product for its own sake. Dedicated time and dependable help are the product; service categories are illustrative. Align all customer pages with the four outcomes in README.md: easier everyday life, functional homes, useful technology and enjoyable activities. Support collaborative or delegated tasks. Success means customers understand the offer, can request help easily, and the owner can safely manage and complete paid appointments. Build the simplest useful system first; add software only when it solves an actual business need.

### Website strategy and consistency contract

- Lead with four outcomes: make everyday life easier, homes more functional, technology more useful and life more enjoyable. Service details are secondary examples organized under these outcomes, not an exhaustive menu. No requirement to select a category before asking for help.
- Retain NeedThisDone.com as the primary website identity with CALMER Home Services beneath it. Proposed supporting message: Your priorities. Our time. A better everyday life. Retain the current cream/green visual system as a starting point; final tagline, images and visual identity remain subject to owner review.
- Homepage sequence: outcome-led introduction, four outcomes, example combinations of eligible activities, 1–8 hour estimates, owner introduction, CALMER philosophy, service area and scope, request CTA. Show both collaborative and independently performed work.
- Primary journey: understand the benefit, explore eligible examples, estimate time, describe the desired outcome, request a visit, agree on scope and price. Primary action Request a Visit; secondary action Ask a Question. Do not represent a preview or an inquiry as a confirmed appointment.
- Single shared presentation source for brand, four outcomes, verified service examples, legal boundary language, rate and duration calculations, service area and invitation. Keep navigation, homepage, all public pages, metadata, booking and estimates consistent. Archive stale portfolio messaging and old offer packaging.
- Use practical, human imagery; label hypothetical examples and never imply stock images depict actual customers or completed projects. Keep pages mobile-first, accessible, clear and welcoming. Avoid implying staff, licensed trades, regulated care or guaranteed availability.

### Release priorities

- First: establish trustworthy service scope, brand, clear pricing, accessible public website and a safe appointment-request workflow.
- Next: owner scheduling, customer history, job tracking and business reporting.
- Later, when justified: invoicing/payment integrations, recurring visits and other automation. No new worker infrastructure or agent/prospecting expansion.

## 2. Milestones and acceptance criteria

### M0 — Establish direction [complete: documentation only]

- [x] Create owner-approved dated feature branch from production.
- [x] Establish business vision, pricing, CALMER philosophy and open-ended service invitation.
- [x] Inventory existing page routes and define dispositions.
- [x] Consolidate the implementation roadmap and align repository guidance.
- Acceptance: documentation reviewed for consistency, no production changes. This does not establish that any website changes have been built or tested.

### M1 — Business readiness and public foundation [in progress; unverified]

- [ ] Verify the expanded service pillars against skills, equipment, insurance and local/state requirements; confirm service area and operating policies. Include everyday household chores, laundry, dishes, in-home meal prep, errands, shared activities, maintenance, cleaning, organization, outdoor care, computer hardware/software and website development. Exclude services requiring specialized licenses, certifications, permits or provider registration, including regulated AHCA homemaker/companion care and paid hardwired ceiling fan, fixture and switch work. Verify food, recreation, transportation and insurance boundaries before publication.
- [ ] Approve NeedThisDone.com as prominent website identity with CALMER Home Services underneath, plus final typography, accessible palette and reusable components.
- [ ] Replace public header/footer, navigation and central brand copy; rebuild homepage, About and dedicated Philosophy page. First draft implemented on this branch; build/browser review pending. Navigation now links to the dedicated Services and Pricing drafts; Request a Visit still points to the non-submitting homepage notice.
- [ ] Include "Need something done that isn't listed? Just ask." and practical examples of CALMER; avoid unverified service or credential claims.
- [ ] Review and update affected legacy portfolio tests, public metadata and links; preserve private auth and worker boundaries.
- Acceptance: focused tests, public-copy audit, mobile/keyboard review and owner review. No production promotion.

### M2 — Complete public website and request UI [in progress; unverified]

- [ ] Rebuild Services, Pricing, How It Works, FAQ and Contact; earlier Services and Pricing drafts exist but must be aligned with the expanded vision. Update shared catalog, homepage, About and Philosophy, metadata and navigation as needed. Explain ordinary household help, personal/lifestyle requests and hardware/software/web services with concrete examples and clear eligibility limits. Repurpose Work to show verified technical demonstrations and real completed projects, distinguishing independent examples from customer work. Retain an honest empty state for categories without evidence.
- [ ] Build /booking with free-text tasks, contact information, service-area check, preferred date/block and 1–8 hour estimate, including full-day requests; make clear that requests require approval.
- [ ] Centralize deterministic pricing calculations; test $100/$150/$200/$250/$300/$350/$400/$450 for whole-hour visits, maximum eight daily service hours, single full-day versus two shorter bookings, validation and error states. Half-hour billing remains provisional.
- [ ] Update privacy and terms to match actual policies and data handling; review redirects, metadata, sitemap, robots, canonical domain, structured data and legacy route/API access.
- Acceptance: a coherent end-to-end customer journey in a non-live preview, no false confirmations, no charges and no live data writes until M3 is approved and implemented.

### M3 — Secure appointment intake [planned]

- [ ] Design minimal appointment/customer records and retention; reuse existing authorization, validation and Supabase/RLS patterns.
- [ ] Implement manual approval, rejection and rescheduling; prevent double-booking, enforce daily capacity and travel buffers.
- [ ] Test valid and invalid requests, duplicate submissions, authorization, failure recovery and status transitions. No public route may invoke legacy agents, reports or checkout.
- Acceptance: disposable local environment passes data and route tests; owner can review requests without exposing customer information. Hosted migration and external notifications remain separately approved.

### M4 — Owner operations [planned]

- [ ] Adapt authenticated owner dashboard for appointments, customer records, job history and agreed scope.
- [ ] Record actual time, materials, completion and payment status; provide gross revenue and capacity summaries without inventing transactions.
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

- [ ] Consider invoices, payments, receipts, recurring services and reminders only after need, cost and operational policy are confirmed.
- [ ] Evaluate improvements against real customer feedback, utilization and revenue; require separate approval for provider activation, external messaging and spending.
- Acceptance: each improvement solves a demonstrated business problem and is tested; no speculative infrastructure expansion.

## 3. Website inventory and disposition

The original application contains 31 page-route definitions (including private and legacy routes); /philosophy and /booking are proposed additions.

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
| /login | Preserve secure owner access. |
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
| /dashboard | Future authenticated business command center. |
| /account | Preserve secure account settings. |
| /admin/operations | Future authorized appointment operations. |
| /admin/reports | Future revenue reporting. |
| /admin/settings | Future business settings. |
| /admin/users | Preserve secure user management. |
| /employee | Archive from active navigation until staffing is needed. |
| /prospecting | Archive paused prospecting functionality; no new outreach. |

Existing redirects in next.config.mjs need an explicit review; removing navigation alone is not access control. Keep old code recoverable in Git. Preserve private authorization boundaries and existing data. No new public route may reach legacy agent execution, prospecting, reports or checkout paths. Review API exposure separately before release.

### Page-level implementation checklist

These are planned requirements, not completed work. Follow README.md for business rules and brand hierarchy. Implement the shared foundation and customer pages before owner operations. Use existing components wherever practical.

| Area or route | Content and implementation | Acceptance |
|---|---|---|
| Shared public foundation (M1) | Prominent NeedThisDone.com wordmark with CALMER Home Services beneath; proposed supporting line "Less stress. More done."; existing domain retained; accessible visual system, responsive navigation/footer, shared service and pricing data, metadata and internal links. Primary action: Request a Visit. | Owner reviews brand design; consistent identity and rates; mobile and keyboard navigation; no broken links to unreleased routes; no unverified claims. |
| / (M1) | Outcome-led hero; four customer outcomes; examples of mixed-task visits; 1–8 hour estimates; owner and CALMER introduction; service area, legal scope, visit CTA and unlisted-task invitation. | Visitors understand the quality-of-life benefit, what dedicated time means, location, starting price and next step; all four outcomes and technical capabilities are represented. |
| /about (M1) | Accurate owner background, approved photograph and relevant homeownership, technology, development and military experience if approved for publication; values and link to /philosophy. | No invented credentials, testimonials, staff or insurance claims. |
| /philosophy (M1) | New page explaining Cooperate First, Assert Boundaries, Let It Go, Make It Clear, Exit Respectfully, Return & Repair; practical examples of listening, boundaries, accountability, pricing and addressing concerns. | All six principles explained; framework governs our conduct, not rules imposed on customers; repeated harm is not excused. |
| /services (M2) | Organize verified examples under four outcomes: everyday help (chores, laundry, meal prep, errands), functional homes (maintenance, assembly, organization, cleaning, outdoor care), useful technology (hardware, software, devices, websites), enjoyable life (shared projects and eligible activities). Keep all examples conditional on legal/safety/insurance review; include limitations and free-text invitation. | All four outcomes receive meaningful placement; technical capability is preserved; no unverified skills or regulated services advertised or accepted; homeowner DIY exemptions do not authorize paid work. |
| /pricing (M2) | Shared 1–8 hour estimator, quick/half/full-day examples, first-hour charge, additional hours, mixed-task examples and agreed expenses; larger/remote software work individually scoped until policies confirmed. | $100/$150/$200/$250/$300/$350/$400/$450 for 1–8 hours; test valid and invalid durations; no hidden charges; half-hour billing remains provisional. |
| /how-it-works (M2) | List tasks, request visit, confirm scope/estimate/time, complete work, review results, settle payment. | Requests and confirmed appointments are clearly distinguished. |
| /booking (M2 UI; M3 intake) | Name, contact method, service location or ZIP, free-text desired outcome or activity/task list, optional category, preferred date/block, 1–8 hour duration, estimate and review; accessible validation; allow collaborative or delegated work preferences. | No passwords or unnecessary sensitive data; no live submission until intake is implemented; no automatic approval, charges or false confirmation. |
| /work (M2) | Verified software demonstrations, personal home projects and real completed customer projects with permission; labels distinguish evidence types. | No invented projects or testimonials; honest empty state where evidence unavailable. |
| /faq (M2) | Rates, agreed expenses, scope exclusions, combining tasks, collaborative or delegated work, technology and eligible lifestyle assistance, appointments, access, pets and cancellation policies once confirmed; unlisted-task invitation. | Consistent with approved policies, clear next action, no invented answers. |
| /contact (M2 UI; M3 intake) | General inquiry independent of booking, verified contact details, accessible form and free-text questions. | No obsolete offer identifiers or automatic external delivery before authorized intake. |
| /privacy and /terms (M2/M5) | Rewrite for actual service policies, data collection, retention, providers, pricing and agreed scope. | Owner reviews actual practices; unresolved policies block launch rather than being represented as established. |
| /login and /account (M4) | Retain existing secure authentication and account controls; review branding and links. | Existing access and ownership tests pass; no public access to owner data. |
| /dashboard and /admin/operations (M4) | Owner scheduling, task scope, customer records, manual approvals, capacity, time and materials. | Authorized owner can manage a test request through completion without double booking. |
| /admin/reports, /admin/settings, /admin/users (M4) | Owner-only revenue reporting, approved business settings and existing user management. | Accurate recorded totals; role and ownership checks; no unsupported financial claims. |
| Legacy routes (M2/M5) | Apply individual dispositions in route inventory; review old redirects, blog content, reports, examples and private paused tools. Retain relevant technical evidence. | No stale portfolio navigation or misleading offer; no exposed private data or obsolete public execution paths; old code recoverable via Git. |

Recommended implementation order: (1) align shared presentation data and existing homepage, About, Philosophy, Services and Pricing with four outcomes, 1–8 hour model and strict scope; (2) How It Works, FAQ, Work and Contact; (3) booking UI and legal pages; (4) legacy route, metadata, accessibility and cross-page consistency review; (5) secure intake and owner operations; (6) full validation and separate launch approval. Review each coherent slice before proceeding. Use the existing project status and release evidence to track actual changes.

## 4. Customer experience and operational boundaries

Discover services and prices → describe the customer's task list or proposed activity → request a preferred visit → owner reviews scope, location, skills, legal limits, materials and availability → mutually confirm → complete agreed work → review results and record payment.

A request is not a confirmed appointment. Unlisted tasks are welcome but never automatically accepted. Decline regulated services and defer uncertain requests until eligibility is verified. The business is owner-operated; do not imply employees, unlimited availability, completed projects, reviews, credentials or insurance that have not been substantiated. Never expose paused private functionality through a public route.

## 5. Decisions to resolve before launch

Final service list and licensing checks, including exclusion of services requiring AHCA homemaker/companion registration, in-home food preparation and allergy practices, transportation/recreation limits and insurance coverage; full-day scheduling, breaks and agreed expenses; scope/pricing of remote assistance and larger website/software projects; customer data and device-access procedures; insurance; business registration; geographic boundary; materials reimbursement; cancellation/late arrival policy; appointment time increments and travel buffers; payment methods; privacy and retention; launch date; brand visuals; final CALMER language. Avoid publishing unfinished policies as facts.

The proposed time blocks, supporting tagline, half-hour billing increments and final wordmark/visual identity remain subject to owner review; do not turn provisional decisions into published policies.

## 6. Development and rollback

- Work only on the dated feature branch for CALMER. Before changing application code, inspect the current worktree, read applicable AGENTS.md and installed Next.js documentation, and preserve other work.
- Keep changes small, testable and reversible; update status and evidence ledgers when implementation or validation changes. Use Git history rather than duplicating historical specifications.
- Keep production unchanged until explicitly approved. If needed, use a reviewed forward revert; never force-push, destructively reset hosted data or bypass authorization.
- Existing stack and private system boundaries are preserved. No new database, worker host, provider or paid service without a demonstrated need and owner approval.

## 7. Historical reference

The prior portfolio and paused assistant roadmap remains available at [the immutable pre-consolidation revision](https://github.com/AbeJitsu/Need_This_Done/blob/6677d76b581a9ca66db4b93e9f9656b1cb614bd5/ROADMAP.md). It is historical reference, not an active CALMER work queue. Retain existing private security and release requirements in AGENTS.md, test strategy, launch checklist and factual ledgers.
