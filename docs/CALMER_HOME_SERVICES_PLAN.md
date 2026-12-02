# CALMER Home Services — implementation plan

Date: 2026-12-02
Branch: `feature/calmer-home-services-2026-12-02`
Status: Owner-approved direction; implementation staged, not launched.

## Product and operating model

- Brand: CALMER Home Services. Tagline: Less stress. More done.
- Role: Home Services Specialist, serving Citrus County, Florida. Exact service radius and launch date remain to be confirmed.
- Offer: One appointment, multiple eligible household tasks. Maintenance, assembly, home technology, cleaning, organization, outdoor assistance and routine pool care, subject to skill readiness, insurance and applicable licensing. No regulated electrical, plumbing, structural or pool-equipment work without appropriate authorization. Verify local/state requirements before publishing the final catalog.
- Pricing: $100 including the first hour; $50 per additional hour ($25 per additional half hour). 1/2/3/4-hour estimates: $100/$150/$200/$250. Materials extra with prior customer agreement. Maximum two appointments and eight on-site hours per day. Proposed morning/afternoon blocks: 8–12 and 1–5; exact operating hours subject to confirmation. $500 is theoretical maximum daily gross revenue, not guaranteed income.
- Domains: CalmerHomeServices.com intended primary, subject to registration/verification; preserve NeedThisDone.com. Domain purchase, DNS and redirects require separate approval.
- Booking: Request first, manually confirm scope, availability, location and estimated price. No instant confirmation or charge in the initial release. Avoid claims of licenses, insurance, certifications, reviews or completed customer projects until substantiated.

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

## Route inventory and disposition

| Route | Proposed disposition |
|---|---|
| / | Rebuild: value proposition, categories, pricing, service area, booking CTA, philosophy introduction. |
| /services | Rebuild: verified eligible services and exclusions; no unverified readiness claims. |
| /pricing | Rebuild: duration calculator and clear materials/overage policy. |
| /about | Rebuild: accurate owner background, experience, values and link to /philosophy. |
| /philosophy | New: standalone CALMER framework and practical examples. |
| /contact | Rebuild: general inquiry; no legacy offer IDs. |
| /booking | New: duration, preferred date/block, address or service-area check, task list and contact details; request only. |
| /how-it-works | Rebuild: prioritize, request, confirm, complete, review and pay. |
| /faq | Rebuild: scope, supplies, cancellations, pricing, pets and access. |
| /work | Repurpose: real projects only; honest empty state until evidence exists. |
| /blog | Preserve for later; hide old developer content from new navigation. |
| /blog/[slug] | Preserve/archive old articles; review individual redirects. |
| /privacy | Update for actual collection, retention and providers before launch. |
| /terms | Update with confirmed service terms, policies and customer approval. |
| /login | Preserve secure owner access. |
| /examples | Archive developer demonstrations. |
| /resume | Archive resume; review existing redirect. |
| /system | Archive paused assistant explanation. |
| /website-fix | Retire old offer; review redirect. |
| /managed-automation | Retire old offer; review redirect. |
| /ada-compliance | Retire old commercial offer; retain web accessibility standards. |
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

## Milestones and acceptance

1. Establish canonical direction and dated branch. Preserve historical documentation and rollback evidence.
2. Verify service catalog and policies; define reusable brand, navigation, homepage, About and Philosophy. Mobile-first, keyboard-accessible, readable, no invented claims. Retain no-em-dash public-copy rule. Read installed Next.js docs before modifying application code.
3. Rebuild remaining public pages and booking request UI; deterministic price calculations with tests; distinguish requested from confirmed appointments. Review legacy redirects and metadata, sitemap, robots, structured data and canonical domain.
4. Implement a narrowly scoped, secure appointment intake after data model and retention review; manual approvals, no automatic messages or charges without separate authorization. Use existing Supabase authorization/RLS patterns rather than a new database. No hosted migrations without approval.
5. Implement owner appointment management, customer records and reporting. Payments, invoices and recurring services are later milestones; separate approval for provider activation.
6. Run focused tests, full code gate, browser/mobile/accessibility checks and security review; verify exact commit on an authorized preview. Production merge, domain changes and public launch require owner approval.

## Open decisions

Final service list and licensing checks; insurance; business registration; geographic boundary; materials reimbursement; cancellation/late arrival policy; appointment time increments and travel buffers; payment methods; privacy and retention; launch date; brand visuals; final CALMER language. Avoid publishing unfinished policies as facts.

## Rollback

Keep production unchanged. Review and use a new forward revert commit on the feature branch if necessary; no force pushes, destructive database resets or hosted rollback.
