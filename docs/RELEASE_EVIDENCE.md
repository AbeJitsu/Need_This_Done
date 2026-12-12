# NeedThisDone — Release Evidence

### 2026-12-12 · Wire the $50 hold into the private test quote
44 targeted server tests, 33 booking UI tests, and TypeScript passed. Mocked checks verified disclosure and explicit consent, exact amount and scope, single dispatch, read-only recovery, gating on bank verification, and non-reserving quote acceptance. The previous commit passed the GitHub fictional journey. No actual Stripe test call, hosted writes, real charges, emails, or production deployment.

### 2026-12-12 · Add test-only Stripe authorization and readback
Six focused mocked hold tests and TypeScript passed. Tests verified test-only mode, scope and dispatch guards, exact amount and uncaptured status, proof of prior expiry, and no automatic retry or capture. The preceding commit passed the fictional GitHub journey; the full code gate was pending. No Stripe calls, live data changes or production deployment.

### 2026-12-12 · Repair mobile menu readiness and fictional tip walkthrough
Two public-header tests, a demo receipt test, and TypeScript passed. The new header regression checks the server-rendered and interactive states; the demo test exercises the new 7%, 15%, 25%, and No tip choices through the no-charge result. Local Chromium could not start and the test-browser download was unavailable, so the full browser rerun is left to GitHub CI.

### 2026-12-12 · Update optional tip choices
37 focused server tests and 54 UI tests passed, including the new 7% suggestion, explicit No tip, correct labor-only calculations, historical receipt readback, and the updated checkout-email assertion. TypeScript passed. Hosted browser and release CI are separate; no charges, emails, or production changes.

### 2026-12-12 · Confirm $50 hold at booking and guard renewals
Three focused booking-hold rule tests and TypeScript passed. Tested initial manual-capture planning for a distant visit, stable retry keys, exact-expiry and stale evidence checks, and blocked overlap, wrong booking/card, customer-canceled holds, and captured funds. No Stripe request, hosted write, capture, scheduling, or deployment.

### 2026-12-12 · Suggest 5% on the optional tip screen
Four tip-review tests, 37 receipt UI tests and TypeScript passed. The UI test verifies 5% without a save, then explicitly selects No tip and saves zero. Updated the no-charge journey assertions for the new default. No live payment, provider call or production change.

### 2026-12-12 · Repair checkout notice readiness and connect private payment UI
GitHub Build Verification, the fictional journey, and the Vercel status reported through GitHub passed on the preceding commit. On this change, 66 focused server tests, 36 UI tests and TypeScript passed. Mocked checks span a dead checkout receipt, gate change before dispatch, exact authorization, bank verification, exact server payment readback and tip eligibility. No live provider calls, real charges, email dispatch, or production changes.

### 2026-12-12 · Connect one guarded payment confirmation to the private receipt
Both GitHub checks passed on the preceding Stripe adapter commit. 24 focused tests and TypeScript passed. The mocked receipt tests covered disabled, cross-origin, wrong-customer, and changed-total requests, a lost database claim, a failed card check, issuer verification, and read-only retries. No live provider calls, charges, hosted writes, or deployment.

### 2026-12-12 · Build guarded Stripe confirmation and receipt status
Both GitHub checks passed on the previous authorization commit. 27 focused server tests and TypeScript passed. Mocked provider checks covered wrong totals, the same confirmation key on retry, issuer verification without a paid result, partial payment rejection, and no confirmation without the fresh guard. No Stripe was contacted and nothing was deployed.

### 2026-12-11 · Save separate authorization for the exact prepared payment
Both GitHub checks passed on the previous prepare-payment UI commit. 57 focused server tests and TypeScript passed. An authenticated fixture could save the exact authorization without exposing the provider reference or calling Stripe; consent missing, changed totals, missing preparation, injected intent IDs, and duplicate writes were rejected or safely handled.

### 2026-12-11 · Connect the customer’s prepare-payment control
Both GitHub checks passed on the preceding private-receipt status commit. 34 receipt UI tests, 24 focused server tests and TypeScript passed. Mocked UI tests covered explicit staging and preparation, double clicks, mismatch/uncertainty handling and no payment confirmation. No live Stripe calls or deployment.

### 2026-12-11 · Show payment preparation on the private receipt
Both GitHub checks passed on the preceding recovery commit. 57 focused server tests, 31 receipt UI tests, and TypeScript passed. Tests covered an exact locally recorded reference, mismatched state, safe reload, and no payment action or private provider identifiers in the customer response. No hosted action or deployment.

### 2026-12-11 · Recover a lost unconfirmed Stripe reference
Both GitHub checks passed on the preceding unconfirmed-intent commit. 57 focused tests and TypeScript passed. Mocked recovery rejected incomplete lists, duplicate or mismatched references, invalid amounts, and out-of-window candidates. No hosted Stripe call, payment or deployment.

### 2026-12-11 · Connect one unconfirmed Stripe intent to the approved visit
Both GitHub checks passed on the preceding private stage commit. 56 focused tests and TypeScript passed. Mocked cases verified exact staged receipt linkage, safe replay, bounded creation, matching provider response, and no confirm/capture or customer-facing provider identifiers. No live Stripe or database activity.

### 2026-12-11 · Stage one private attempt for the approved visit total
Both GitHub checks passed on the preceding checkout card recheck. This pass passed 54 focused tests and TypeScript. Mocked cases covered disabled/unapproved requests, changed totals, stale cards, exact retries, conflicting claims, write races and a private no-charge response. No live payment or database write was made.

### 2026-12-11 · Recheck the booked card after exact total approval
Both GitHub checks passed on the preceding card-binding commit. 53 focused booking, receipt and Stripe adapter tests plus TypeScript passed. Mocked tests covered no provider calls on page load or approval, mismatched/expired/detached cards, changed records during the check and the exact no-charge response. No live Stripe calls, payments or deployment.

### 2026-12-11 · Carry the verified booking card into the checkout handoff
Both GitHub checks passed on the prior reservation-terms commit. This change passed 51 focused tests and TypeScript. Mocked tests blocked reservation without a fresh card and verified exact linkage without exposing card identifiers in the public response or issuing a charge. Hosted database access controls and live collection are not proven by this run.

### 2026-12-11 · Link eligible reservations to final-total review
Both GitHub checks passed on the prior exact-approval commit. This change passed 52 focused server tests and 31 booking UI tests plus TypeScript, including a mocked newly reserved visit through the owner clock and exact total review. No live activation or charge.

### 2026-12-11 · Record exact customer approval of the final visit total
38 focused route and journey tests, 30 receipt UI tests and TypeScript passed. The new approval flow was proven with an eligible fictional fixture and mocked writes; no hosted payment, approval, or change to an existing reservation.

### 2026-12-11 · Replace an expired or detached card on the same quote
Both GitHub checks passed on the preceding expired-link recovery commit. Card replacement passed 49 focused server tests, 30 booking UI tests and TypeScript. Provider evidence was mocked.

### 2026-12-11 · Recover an expired regular card setup link
Build Verification and the fictional journey passed on the preceding first-time card setup commit. For expired-session recovery, 47 focused tests and TypeScript passed. Provider evidence was mocked; no Stripe or hosted database operation ran.

### 2026-12-11 · Wire first-time customers into card setup
Build Verification and the fictional journey passed on the preceding enrollment-claim commit. For the connected action, 50 focused tests and TypeScript passed using mocks. Coverage includes read-only quote, duplicate/bounded claims, successful setup, missing vs conflicting data, and mismatched provider evidence. No provider or database call was made against a hosted environment.

### 2026-12-11 · Prevent duplicate first-time Stripe customer enrollment
Both GitHub checks passed on the preceding customer card controls commit. For the new claim, 27 mocked tests passed, covering exact link absence, conflicting rows, lookup failure, retry identity and expiry. No Stripe or hosted database operation ran.

### 2026-12-11 · Connect customer card setup and separate reservation controls
The previous reservation gate passed [Build Verification](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48823499508) and [fictional journey](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48823499481). The setup controls passed 50 focused route, adapter and browser-component tests. This is mocked code proof only; no hosted card enrollment, reservation or charging occurred.

### 2026-12-11 · Require current card proof before a regular reservation
The previous setup endpoint passed [Build Verification](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48817796980) and [fictional journey](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48817796920). The reservation check passed 20 focused route and adapter tests, including missing proof, detached card, lack of acceptance and no charging. No hosted or live provider proof.

### 2026-12-11 · Wire regular card setup into the booking endpoint
The previous card adapter passed [Build Verification](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48812161528) and [fictional journey](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48812161422). The setup endpoint passed 19 focused adapter and route checks, including feature off, wrong account, stale quote, exact save, and no reservation. No hosted proof.

### 2026-12-11 · Connect the regular Stripe card setup adapter
The previous setup progress change passed [Build Verification](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48806444275) and [fictional journey](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48806444344). The adapter and booking regression passed 36 focused tests against mocked provider data. Nothing ran against live Stripe or hosted storage.

### 2026-12-11 · Bind regular card setup progress to the exact quote
The previous card setup verifier passed [Build Verification](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48801052889) and [fictional journey](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48801052977). The private record and booking route passed 33 focused checks. No live or hosted proof.

### 2026-12-11 · Verify returned regular booking card setup
The previous card setup planner passed [Build Verification](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48795860418) and [fictional journey](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48795860497). The shared session reader and live verifier passed 57 focused checks, including a changed quote, test mode, detached or expired cards, mismatched URL, and nonzero payment total. No live provider proof.

### 2026-12-11 · Plan regular no-charge card setup
The pinned preview handoff passed [Build Verification](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48790811203) and [fictional journey](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48790811132). The ordinary live setup planner and preview regression passed 33 focused no-provider checks, including mismatched customer, account, mode and return origin. This does not prove a live session or booking.

### 2026-12-11 · Connect verified customer links to explicit preview card setup
The customer link writer passed [Build Verification](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48785919990) and [fictional journey](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48785922434). The preview card setup and link handoff passed 24 focused mocked checks, including unpinned rejection, conflict and exact readback. No hosted or provider execution.

### 2026-12-11 · Store verified regular booking customer associations
The owner test payment view passed [Build Verification](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48781222452) and [fictional journey](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48781222548). Nine focused tests exercised the booking customer association with mocked storage, including exact retry, conflict, test/live isolation and uncertain writes. No hosted proof.

### 2026-12-11 · Show test settlement on the ordinary owner checkout
The previous owner wrap-up passed [Build Verification](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48776583484) and [fictional journey](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48776583563). The owner status passed 38 focused evidence and UI tests, including pending, verified, a changed checkout and unavailable quota. No hosted or provider proof.

### 2026-12-11 · Restore ordinary owner wrap-up after checkout
The fictional owner cancellation summary passed [Build Verification](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48772080539) and [fictional journey](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48772080508). The ordinary owner wrap-up passed 25 focused API and UI checks, including exact saved evidence, missing action states, and the no-answer exclusion. No hosted or provider proof.

### 2026-12-11 · Show the fictional cancellation result to the owner
The fictional confirmation controls passed [Build Verification](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48767228295) and [fictional journey](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48767228405). The owner result passed 20 focused receipt API and accessibility checks against mocked state, including a default-off and ordinary-lane check. No hosted or provider action.

### 2026-12-11 · Connect fictional cancellation confirmation controls
The cancellation rehearsal backend passed [Build Verification](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48762494675) and [fictional journey](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48762494848). The linked controls passed 38 focused API and accessibility tests for exact ownership, voluntary confirmation and stale amount recovery. No hosted/provider action.

### 2026-12-11 · Record a fictional cancellation breakdown without canceling
The travel estimate passed [Build Verification](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48757712382) and [fictional journey](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48757712376). The rehearsal endpoint passed 17 focused API and route-inventory checks, including default-off, stale amount and idempotent readback coverage with fictional storage. No hosted/provider action.

### 2026-12-11 · Private travel-only cancellation estimate
The prior test-settlement receipt passed [Build Verification](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48752908186) and [fictional journey](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48752908402). The travel estimate passed the mocked handoff and 19 focused UI checks; the handoff proves whole-minute rounding, the agreed cap, account isolation and no post-arrival preview. No hosted action or charging proof.

### 2026-12-11 · Detect pending or orphaned test payment evidence
The repeat-visit handoff passed [Build Verification](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48748282862) and [fictional journey](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48748282947). The new receipt status passed 76 focused backend and UI checks with mocked storage and provider evidence. No hosted or provider proof.

### 2026-12-11 · Carry a fresh visit preference from the receipt
The prior tip withdrawal passed [Build Verification](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48743727192) and [fictional journey](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48743727251). The repeat visit handoff passed 37 focused storage and UI checks. No hosted submission or reservation was made.

### 2026-12-11 · Withdraw an uncollected visit tip choice
The isolated test acceptance passed [Build Verification](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48739439019) and [fictional journey](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48739439226). Tip withdrawal passed 42 focused API and UI checks with mocked storage. No hosted data change or provider proof.

### 2026-12-11 · Save an isolated test quote acceptance
The availability check passed [Build Verification](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48735366740) and [fictional journey](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48735366735). The isolated acceptance passed 42 focused API and UI checks with mocked storage and Stripe. No hosted write, provider call, booking, or payment was made.

### 2026-12-11 · Test card and availability preflight
The prior expired-session change passed [Build Verification](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48731253097) and [fictional journey](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48731253071). Availability preflight passed 40 focused API and UI checks with mocked providers. No real Stripe call, hosted proof, or reservation.

### 2026-12-11 · Recover an expired ordinary test card setup
The prior first-receipt code passed [Build Verification](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48727340955) and [fictional journey](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48727340937). Expired test setup recovery passed 30 focused API and mocked Stripe checks. Hosted/provider proof remains open.

### 2026-12-11 · First customer request receipt
The owner alert deep link passed [Build Verification](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48723507255) and [fictional journey](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48723507273). The customer receipt passed 18 focused intake and UI checks, using a mocked scheduler and no mail provider. Hosted delivery remains unproved.

### 2026-12-11 · Exact owner intake alert link
The previous appointment link change passed [Build Verification](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48719754738) and [fictional journey](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48719754707). The owner link passed 39 focused checks covering payloads, saved request scope and access, and intake-only review without scheduling controls. No provider or hosted proof.

### 2026-12-11 · Exact link for ordinary appointment emails
The earlier saved-change notification code passed [Build Verification](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48716036703) and the [fictional journey](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48716036803). The ordinary direct link passed 39 focused delivery, portal and access tests plus TypeScript. No hosted email delivery or sign-in was exercised.

### 2026-12-10 · Saved replacement and cancellation notices
The earlier quote and booking notification work passed [Build Verification](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48712331104) and [fictional journey](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48712331121). The new appointment-change handoff passed 43 local checks and TypeScript; provider delivery was not exercised.

### 2026-12-10 · Saved quote and booking notices
The owner test payment registration passed [Build Verification](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48708585238) and [fictional journey](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48708585245). The new notification handoff passed local booking, timer and fake-delivery checks with test doubles. Hosted delivery, database persistence and provider proof remain open.

### 2026-12-10 · Owner-only test payment registration
Expected-attempt registration and the route inventory fix passed [Build Verification](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48704864299) and [fictional journey](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48704864225). The new owner action passed 79 focused local checks and TypeScript using mocked state and provider. End-to-end provider testing and hosted activation are separately gated.

### 2026-12-10 · Register the pinned expected Stripe test attempt
The previous [fictional journey](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48701079652) passed; the previous [Build Verification](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48701079620) flagged the missing route inventory entry. The signed webhook now has an entry, and 76 focused local checks passed, including the route inventory and mocked registration. No live or hosted provider activity, database writes or deployment.

### 2026-12-10 · Signed test settlement endpoint
The preceding ledger writer passed [Build Verification](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48694280441) and [fictional journey](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48694280402). The new endpoint passed 65 local signed-event and receipt checks with mocked storage, plus TypeScript. Real provider delivery, expected-attempt provisioning and hosted readback remain unproved.

### 2026-12-10 · Save verified test settlement evidence
The preceding signed verifier passed [Build Verification](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48692580521) and the [fictional journey](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48692580561). The writer check covers exact save, readback, duplicate recovery, and rejection of conflicting evidence with locally signed samples and mocked storage; no hosted/provider proof. The existing CI job runs these tests on feature pushes.

### 2026-12-10 · Verify signed test settlement before ledger intake
The previous receipt change passed [Build Verification](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48689192676) and [fictional journey](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48689192691). The new server verifier passed 56 focused local checks with locally signed sample events and mocked storage. Its CI step now includes the signature checks. Receipt persistence and provider/hosted proof remain open.

### 2026-12-10 · Regular receipt test settlement status
The preceding protected card setup passed [Build Verification](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48685005330) and the [fictional journey](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48685005397). Regular receipt verification is code-only with mocked ledger evidence. A reviewed producer for signed ordinary test payment events and one hosted readback remain open.

### 2026-12-10 · Ordinary quote card setup in a protected preview
The prior customer matching passed [Build Verification](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48679570202) and the [fictional journey](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48679570182). The regular card setup path so far has mocked Stripe and storage evidence only. Creating the exact approved test link/quote and doing one hosted readback remain separate; no booking or payment can be made in this lane.

### 2026-12-10 · Private regular booking customer link
The preceding regular card guard passed [Build Verification](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48675973772) and the [fictional journey](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48675973691). Customer-link evidence is local and mocked. Creating a Stripe customer, binding the secure setup session, and proving durable hosted readback remain separate.

### 2026-12-10 · Regular booking card safeguard
The preceding receipt follow-up passed [Build Verification](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48671272908) and the [fictional journey](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48671272941). Regular booking readiness was checked locally with synthetic evidence. A trusted provider-customer association and hosted setup/readback are still needed; no card was contacted or charged.

### 2026-12-10 · Private preview receipt follow-up
The prior owner-payment status passed [Build Verification](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48666320404) and the [fictional journey](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48666320563). Follow-up is code and mocked route/UI evidence only; no hosted row, provider, or production setting was changed.

### 2026-12-10 · Protected owner test-payment status
The preceding owner timer passed [Build Verification](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48661184265) and the [fictional journey](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48661184219). The owner payment status is code-only with mocked provider responses. The real hosted test fixture and provider, live settlement and launch remain unverified and disabled.

### 2026-12-10 · Protected preview owner timer
The [preceding payment-to-receipt commit passed GitHub build verification](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48651653104) and the [fictional journey](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48651652989). The owner timer uses the existing saved record and no-payment meter. Hosted database write/readback, actual customer/provider test evidence, and launch approval remain separate. No mutation was performed against a hosted project.


### 2026-12-09 · Walkthrough spacing and readability
Scoped the customer and owner demo layout to a consistent responsive panel, larger type and controls, tighter heading and action spacing, and wrapping form values. Fixed the demo meter JSX parse error. Vite customer build and git diff check passed; browser-rendered geometry remains unverified because Chromium was unavailable and the browser could not reach the local server. No operational UI, database or provider changes.


### 2026-12-09 · Fictional cancellation branch
The connected front-end walkthrough includes cancellation before departure or during travel, with an explicit completed travel amount at the agreed sample rate and cap before confirmation. Confirmation freezes the preview and ends the visit with a welcoming rebooking or not-now choice. No payment or external notification; runtime and production rules still need proof and approval. Rollback by reviewed forward revert.


### 2026-12-09 · Shared fictional visit meter
Owner sample timer events now feed the customer status and final checkout breakdown through the existing meter and pricing functions. Both views use the same quote limits and sample rates, including pause and no-answer termination. UI only; browser proof and hosted wiring remain pending. No real charge, email, or database action. Rollback by reviewed forward revert.


### 2026-12-09 · Connected fictional request and quote
The customer request now passes sample contact and helper preference to the owner preview. The owner's edited quote is returned to the customer; accept (after sample card), request another time, and decline return a response to the owner. UI only, no API/database/provider wiring. The separate visit meter and final receipt still need to share the same session and amounts. Browser runtime proof pending; rollback by reviewed forward revert on the feature branch.

**Dec 9 front-end integration:** Customer change/cancel and replacement-request controls, owner change handling and schedule/detail screens, visit receipt with optional rating/tip/rebooking controls, and standalone owner demo are implemented on the feature branch. Existing APIs are reused where wired; hosted database, payment, email and end-to-end provider proof remain pending. Local typecheck and 9 focused accessibility tests passed. No production or hosted changes.

**Dec 9 customer walkthrough milestone:** Built a standalone, local browser-only prototype using the shared pricing, meter and tip calculations, styled with the existing site CSS. It is separate from production routes and calls no API, provider or storage. Exercised the actual clickable 430x932 mobile prototype from request and review to quote, fictional card readiness, confirmed visit, departure/arrival/with customer/pause/resume/checkout, $45 itemized total, three-face rating, optional work-only tip, choose another date/time and Not for now. Captured 43 frames from a Chromium run (76-second MP4); browser assertions observed zero external requests or runtime errors. TypeScript and changed-file lint passed. The demo is a UI prototype, not proof of ordinary API/database wiring; the user-facing recording was delivered separately. Reproduce from app: `node_modules/.bin/vite --config demo/vite.config.mjs --port 4173`; the capture script `node demo/record-walkthrough.mjs` uses installed Playwright Chromium (optionally CALMER_DEMO_CHROMIUM). Convert its frames.txt with FFmpeg. Review the experience before further ordinary backend/database integration.

**Dec 9 front-end-first direction:** Abe now wants a complete fictional front-end walkthrough before further backend/database integration. This batch, started before that direction, adds owner proposal and customer acceptance/decline screens, owner meter controls, default-off ordinary replacement/cancel API, no-charge receipt/feedback API, and loopback-only simulated arrival link. TypeScript, lint, 41 focused tests and staged diff passed. No hosted/provider/production change. Preserve the new code but finish UI and clearly label remaining integration work.

| Journey | UI state | Backend/database state |
| --- | --- | --- |
| Request and estimate | Built, ordinary intake UI wired | Default-off API coded; hosted persistence unproved |
| Owner quote / customer decision | Built, ordinary UI wired | Guarded API coded; invitation delivery and hosted claim unproved |
| Owner travel, arrive, pause, close | Built, ordinary timer UI wired | Guarded API coded; hosted clock unproved |
| Customer status/arrival timer | Existing screen | Scoped API coded; live delivery/hosted proof pending |
| Reschedule / cancel | Rehearsal screens exist; ordinary UI pending | Guarded ordinary API coded; hosted proof pending |
| Receipt, rating, optional tip, next visit | Rehearsal UI exists; ordinary receipt UI pending | No-charge ordinary API coded; actual settlement/hosted proof pending |
| Complete front-end walkthrough | Next priority: one fictional experience without database or provider | Integration phase deferred until review |

**Dec 9 second parallel batch:** [Previous full CI passed](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48195395014). Connected the default-off ordinary request form and pinned owner read-only inbox; added ordinary owner quote proposal, linked-customer acceptance/decline and atomic reservation with an explicitly no-charge agreement; added saved owner clock transitions with no payment; added local fake lifecycle delivery using the existing ledger. The invitation HTTP endpoint now refuses to mint unrecoverable links until a transport can hold them; operational claim/status/renewal quota checks fail closed. Integrated TypeScript, lint, 56 distinct focused tests and staged diff passed. No migration, production or hosted change. Next coding: ordinary owner/customer quote and clock screens, invitation handoff with recoverable transport, arrival-token issuance, reschedule/cancel, receipt/payment and extension effects. Setup and final hosted proof remain separate.

**Dec 9 parallel batch:** [Previous full CI passed](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48190881025). Integrated five independent changes: default-off ordinary request writer with shared quota and ZIP checks; owner-scoped invitation digest issuance and readback (delivery disabled, raw links never returned); separate arrival-token milestone and elapsed-minute projection; protected owner/customer extension offer and decision UI; private schedule lifecycle email readiness control. TypeScript, changed-file lint, 30 focused tests and staged diff check passed. No migration, provider activation or hosted data change. Ordinary request form and owner inbox wiring, actual invitation and delivery transport, ordinary booking and clock event writer, payment setup/receipt integration and extension cap effect remain open. Do not enable the new routes until the complete delivery and ownership flow is connected.

**Dec 8 second parallel batch:** [Previous full CI passed](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48186605688). Added a default-off private owner lifecycle delivery readiness endpoint, connected the owner schedule to verified settlement preparation, added protected work-extension proposal and decision persistence (no cap change), and wired separate default-off ordinary guest claim/status/renewal routes with migration 123 (not applied). Invitation issuance, arrival scope, ordinary booking writer, extension UI and operational dispatch still need wiring; actual collection remains off. TypeScript, changed-file lint and 23 focused tests including manifest passed. The new migration requires disposable and hosted review separately.


**Dec 8 parallel implementation:** Added a disabled account-scoped lifecycle delivery handoff with exact revision/recipient ledger checks; hardened existing linked-account status renewal with atomic saved-context comparison and digest readback; added versioned no-charge settlement preparation from saved meter and verified setup; prepared a revision-bound work-extension consent guard within existing reservations; aligned public planning CTA, buffer wording and short-screen mobile navigation. These are code-level changes: ordinary notification dispatch, guest claim/renewal, work-extension route/persistence and live payment settlement remain unconnected. No hosted or production changes. Local TypeScript, changed-file lint and 16 focused tests passed; full CI pending.


**Last updated:** 2026-12-08 UTC

## Latest release and private branch evidence

- [48146789916](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48146789916): code and disposable walkthrough passed after the earlier suggested-time reply timeout in [48140613720](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48140613720). No root cause established; if it recurs, capture the response and saved state before changing the assertion. Saved-request notice rendering and committed digest handoff are tested; neither hosted issuance nor provider delivery is proved.

- [48089573572](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48089573572): the normal test checkout offers an optional next visit after feedback, including when no tip is saved. The shortcut targets the date/time section of the existing request form. It is not shown on a no-answer checkout and does not create a booking. The same run passed the disposable payment lookup checks.

- [48063324107](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48063324107): preparing a saved notice writes no delivery operation; simulated replay uses the existing deduplicating ledger. [48068820836](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48068820836): private Operations lists saved notice events and nothing is sent; the customer receipt excludes the list. This does not prove dispatch or live inbox delivery.

- [48048479848](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48048479848): disposable renewal returns the expiration saved with the new status-only link. The original expired link still fails; the replacement reveals only request status. No email or hosted writes.

- [48033266766](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48033266766): disposable mobile checks verified that fractional drive minutes do not produce a reply draft and a valid draft says nothing is booked or charged yet. This is not a hosted walkthrough or evidence of email delivery.

- [47990995986](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47990995986): saved quote, booking, travel, arrival, and checkout notices replayed through fake delivery without duplicate records.
- [48001543847](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48001543847): fake request and arrival notices required different verified link purposes. [48005327861](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48005327861) then verified rejection of hosted-site links in simulated messages.
- [48009374515](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48009374515): a simulated settlement required the stored checkout snapshot and did not collect a payment.
- [48013852680](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48013852680): the manual pilot's prefilled email draft passed branch verification. [48023033797](https://github.com/AbeJitsu/Need_This_Done/actions/runs/48023033797) passed the code job but the mobile pilot still expected the old quote sentence; that assertion now checks the separate travel and work amounts plus the proposed travel cap.
- [47969767386](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47969767386): the copy-only production release passed verification. “Booking opens soon” was confirmed on the live home, booking and contact pages; public intake and payments stayed off.
- [47969761095](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47969761095): the feature branch retained the quote-preview heading and passed automatic checks, including the disposable database job. No hosted booking or provider check ran.
- [47957275491](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47957275491): automatic branch checks passed with the disabled request acknowledgement and owner quote, replacement, cancellation, and decline notices. This did not exercise live email delivery.
- [47943011001](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47943011001): the disposable visit wrote one fake settlement operation, produced the matching $40 simulated receipt, and rejected a stale checkout revision.
- [47947883824](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47947883824): the updated local status-only link renewal passed automatic checks while remaining separate from the arrival timer link.

- [47804159849](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47804159849): owner-only saved milestones and sandboxed no-send email layout passed the automatic branch workflow with disposable data.
- [47808777880](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47808777880): the private preview distinguishes an offered replacement from a saved reschedule. No email was sent.

The [single hosted iPhone walkthrough](launch/PRIVATE_PHONE_WALKTHROUGH.md) is pending. Neither run proves hosted data persistence, Resend delivery, or Stripe payment.

## CALMER rendered email preview

The protected preview renders the same React Email template without using the mail provider. The visual preview is sandboxed with only local fragment buttons; the separate authenticated link stays outside it. This change also updates the missed owner-only history assertion from [automatic verification](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47799031777). No real inbox or hosted path was exercised.

## CALMER private Operations history

Operations now shows timestamped request and timer milestones from the saved record. The projection returns only known event types and timestamps to the pinned owner; there are no new writes or public fields. Quotes without recorded timestamps are not shown as historical events. The previous checkout review passed [automatic verification](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47794091165).

## CALMER test checkout review

The protected Checkout control now opens a review without writing. The operator can keep the visit open or explicitly confirm. The API rejects an unconfirmed checkout; an authorized confirmation uses the existing saved-revision check and test itemization. No payment is attempted. The previous running total passed [automatic verification](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47788894014).

## CALMER running test total

The protected active visit shows a server-calculated total based on completed eligible minutes and the saved agreement. It does not include pauses, add time beyond the agreed caps, or charge anything. The local integration case covers the cap even while elapsed travel is still increasing. The previous booking-handoff refresh passed [automatic verification](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47783881083); the new total is pending verification.

## CALMER private booking handoff refresh

The private screens reuse the guarded receipt read while the customer or owner waits for a quote, booking answer or agreement update. Hidden tabs skip calls, and terminal states or lost access stop polling. Earlier checkout and rating behavior is unchanged. The unbooked closure and time-check fixes passed [automatic verification](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47779349793).

## CALMER close an unbooked request

The protected operator can close a pending request through the existing decline transition, with a revision check and a clear status for the linked customer. The action cannot cancel an already-booked visit or send anything. Targeted coverage was added for a stale quote; final checks are pending. This change also corrects the partial availability mock that returned a test-only 503 in the [previous automatic run](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47775008519).

## CALMER operator time check

The owner-only protected proposal form reuses the existing availability calculation to check a draft without saving. It reports fixed overlap, day capacity and unverified drive outcomes without exposing another booking's details. A passing check is not a reservation, and customer acceptance still rechecks availability. The exact private arrival-estimate commit passed [automatic verification](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47770818186); hosted phone verification remains pending.

## CALMER private arrival estimate

The feature branch calculates an approximate arrival from the recorded departure and agreed manual drive estimate. It rounds to five minutes, hides during pause, accounts for the pause after resume, and disappears on arrival. No prior address, location or scheduling buffer is shared. Phone verification is pending.

## CALMER fictional tip choice

The protected checkout saves a single test choice (none, 5%, 10%, or 20%) separately from the rating, calculates the amount from verified on-site charges, and shows the saved choice to the linked customer and owner. The card-readiness commit passed the code and disposable protected database checks in [automatic CI](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47763018759), but the separate local phone run stopped at a decline in the alternate-time flow. The phone test now reports the reply's HTTP status to distinguish a failed save from missing UI. [The next automatic build passed](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47767000507), including the disposable card and tip checks and the local phone exercise. The hosted phone walkthrough is still pending.

## CALMER fictional card readiness

The private rehearsal records readiness separately from assent without collecting card details or contacting a provider. New departures are gated, and the joined exercise now checks that protection. The same change fixes the receipt query result handling reported by [the previous automatic build](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47759146870). New end-to-end verification is deferred until the feature build is complete.

## CALMER notification preview

Protected Operations can preview the customer wording and the authenticated appointment link that match the saved fictional visit. Received, quote, replacement, confirmed, travel, arrival, canceled, no-answer and completed states reuse the templates; a no-answer ending never offers feedback. This is not a delivery or guest-link test. The branch also isolates the pilot settings import in the staging UI test after the [previous code gate](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47755570000) hit Next’s server-only runtime outside Next.

## CALMER request-only pilot

The [first intake and inbox build](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47752096905) passed disposable database checks but failed the code gate because the new routes and intentional form path were not registered in the route and preview assertions. The follow-up keeps public POST separate from owner-only GET/PATCH, records a manual reply without sending one, and updates those assertions. Verification pending. No hosted settings changed.

## CALMER priced customer acceptance

The [server-side candidate](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47624734234) passed the disposable gates. A linked customer can accept the current priced proposal in the local rehearsal: the server rechecks availability and the database writes the slot and workflow revision together. A declined or stale proposal does not reserve the slot. The [phone walkthrough passed](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47627185543): the customer declined, then accepted a replacement; it stayed booked after reload and the legacy card action stayed blocked. No hosted write, real payment or notification.

## CALMER customer booking through optional tip

The [joined phone walkthrough](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47632553903) passed at `ed609da`. A fictional request becomes a priced time proposal; the customer books, Abe saves separate travel and work limits, and the customer explicitly assents before the test timer opens. The same visit then goes through departure, arrival, contact, pause/resume, checkout, rating and the optional tip preview. The test verifies no Stripe operation. This covers a disposable database and phone-sized browser, not the hosted project, real charges, physical-phone Safari or actual tip collection.

## CALMER no-answer clock and quote preview

The [disposable candidate](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47637783662) passed. A no-answer action finalizes the test summary at the 20-minute contact deadline even if the owner taps later. It shows eligible travel and unpaused waiting separately and does not display the tip or feedback controls. The [phone walkthrough](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47643302349) also verified that a late tap saves the capped summary, shows it to Abe and the linked customer, hides it from an unrelated account, and creates no Stripe operation. It does not determine an approved live no-show charge or prove the hosted workflow.

## CALMER protected review and readback

The [separated owner-review and linked-customer read candidate](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47651376844) passed on the feature branch. It is default-off and the operator save is limited to the exact fictional row and revision. The linked receipt exposes only the reference, state and revision. No hosted test, permission change or database write occurred.

The [unreserved quote save](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47657225147) passed all five disposable checks. Its follow-up adds a linked receipt quote containing only the proposed start, estimated travel and work minutes, and their separate prices. Expired, answered and inconsistent quotes are omitted. All five [quote readback checks](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47660072491) passed. Customer decisions and hosted verification remain separate. No hosted settings, records or providers changed.

The [protected customer decision adapter](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47663321597) passed all five build jobs. Its API tests verify decline without a slot update, booking with an availability check and a single revision-qualified update, and a slot conflict before or during save. The [pinned customer screen](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47666396650) passed its quote, decision request, saved confirmation and unavailable-slot checks. The [protected operator form](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47669354706) passed review, quote save and read-only screen checks. The [joined review-to-booking test](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47672315604) passed using the exact protected adapters with disposable Supabase and simulated authentication. Declining left the calendar empty; booking the replacement persisted one slot without a provider operation. The [first test-terms build](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47675495813) passed the joined database integration but failed TypeScript in the build. The [corrected terms and assent backend](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47678645642) passed all five jobs, including the disposable database through explicit assent and replay without a provider call. The [owner and customer test-limits screens](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47681575915) passed, including persisted receipt readback. The [joined timer test](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47684388160) passed on disposable Supabase: no start before assent, pauses excluded, itemized no-charge checkout. The [owner timer and customer checkout screens](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47687495880) passed. The [protected rating and tip preview](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47690681985) passed, including one private rating and no payment path. The [exact protected no-answer test](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47693821495) passed, including the late-tap cap, matching receipts and feedback denial. The next candidate replaces pre-seeded intake with a fixed pinned customer submission and duplicate/collision checks. The [intake candidate](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47697038611) passed the joined disposable database job but failed the code gate: a legacy unit mock still returned the old fingerprint shape. The follow-up aligns the mock with the database projection and adds the pinned customer’s no-input submit button and receipt refresh. [All five jobs passed](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47700091844), including disposable persistence and the pinned customer screen. The [handoff refresh passed](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47703214852), including the wait for intake, replacement quote and terms. [All five checks passed for the owner’s job summary](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47706300465). It shows the known fictional job and its estimate only on the authorized owner’s receipt after verifying the saved fields. [Offline migration verification passed](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47709504698). [The disposable preservation proof passed](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47712353460): at local head 117, two fictional records kept the same project count, timezone and fingerprint after only 118–122, with no booking or claim. This is not a hosted dry run or backup. No hosted action.

The [iPhone guide candidate](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47715578264) passed disposable database verification but failed the code gate because the new guide was not recorded in the retained-document inventory. The [corrected guide and active customer status check passed](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47718512488) and update from saved time until checkout. [Departure refresh passed](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47721762958) after saved assent. [Quote availability passed](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47724985471) at both proposal and acceptance. [The shared quote total passed](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47728249310). [The default-off pending change action passed](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47731480332) for the current linked booking. [The private screens and pending readback passed](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47734692699). The [first owner resolution build](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47738299661) stopped at a syntax error in its new database test. The corrected operator buttons to keep the current time or approve a cancellation [passed all five checks](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47744974747). The subsequent private reschedule candidate passed its database gate; the code gate flagged the original proposal’s changed error wording. The follow-up preserves the original wording and tells a rescheduling customer that the original time remains booked when a proposed day is unavailable. No hosted changes.

## CALMER hosted backup connection preflight

The [credential-free GitHub preflight](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47573398624) resolved and reached Supabase’s shared Session pooler on PostgreSQL’s port. The runner stopped before authentication because it did not trust the server certificate. An [attempt to fetch the CA from a public URL](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47576185281) returned 404; use the [CA downloaded from Database Settings](https://supabase.com/docs/guides/platform/ssl-enforcement) and keep full hostname verification enabled. This proves reachability only. No credential, record, dump, restore or hosted change was involved. A recoverable backup is still required before hosted migration review.

## CALMER existing-project schema preflight

Read-only metadata from the existing Supabase project showed the private projects table and base request fields, but no scheduled-window or visit-claim columns. Hosted migration history does not include visit migrations 118–122. The [repeatable preflight](../scripts/calmer-hosted-visit-readiness.sql) reads no customer records and does not prove an application write. Hosted booking, checkout and tip are unverified; no migration or fixture was applied. The [bounded-reader candidate](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47535645753) passed all five disposable build checks.

## CALMER bounded request body reader

The quote request endpoint reuses the existing parser for visit actions, while retaining its existing byte limit and invalid-input responses. Focused local checks cover byte counting, malformed or missing JSON, stream cleanup at the whole-body deadline, and the existing request validations. Thirteen tests, targeted lint and type-check passed. Exact CI pending; no hosted test or activation.

## CALMER request quota outage handling

The [owner queue filters candidate](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47521769258) passed Build Verification. The follow-up opts the request-only local flow into refusing writes when its rate limiter is unavailable. Offline tests simulate both the limit service failing and access being refused before persistence. All five [Build Verification jobs](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47524317880) passed on `8939db6`. This does not configure or verify shared hosted throttling, which is still required before customer rollout.

## CALMER request queue filters

The [manual follow-up candidate](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47519047273) passed Build Verification. The follow-up filters the local owner queue by whether a reply has been recorded. The same phone walkthrough now checks that a request moves out of Needs a reply and remains not booked. Request-only mode does not load other rehearsal records. Exact follow-up CI pending; no hosted action.

## CALMER manual follow-up receipt

The [manual reply draft candidate](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47516544273) passed Build Verification. The follow-up adds an owner-only, loopback-only marker for a fictional manual follow-up. The same phone walkthrough now verifies the marker after refresh and no provider operation. Exact CI pending. No hosted data, automated message or calendar action.

## CALMER local owner reply draft

[Build Verification](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47513877955) passed at `7328452`. The follow-up adds a manual reply draft in the local owner queue and extends the same phone-sized walkthrough. The quoted estimate excludes the 30-minute break; the draft does not confirm availability, send a message, book a visit or store a proposal. Exact candidate CI is pending; no hosted or production action.

## CALMER minimal request-only contact fields

The local form sends only the first-contact fields alongside the request details and estimate. The server rejects address, phone, SMS and payment fields rather than silently accepting them. Focused schema tests and the disposable request fixture cover the reduced input, with paid rehearsal paths unchanged. No hosted setting, service provider or production route was activated. Exact follow-up CI pending.

## CALMER request-only pilot handoff

[Build Verification](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47508959793) passed for the exact-build staging guard at `0542c7f`. That commit is the code candidate for a protected rehearsal, not an approval to run it. The [manual handoff checklist](launch/LAUNCH_CHECKLIST.md#first-request-manual-handoff) records the customer receipt, the private owner review, and the single phone walkthrough for the later request-only pilot. No hosted sign-ins, settings, messages or data writes were performed.

## CALMER exact-build staging preflight

The [owner rehearsal screen candidate](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47506190246) passed Build Verification. This follow-up pins the branch preview URL and full reviewed SHA, rejects shared Redis, and documents the private setup sequence. Offline checks validate settings and boundaries only. Vercel protection, the isolated Supabase target and one fictional run are awaiting separately approved verification.

## CALMER owner rehearsal screen

The [previous readback candidate](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47503553357) passed Build Verification. The follow-up uses the existing private Operations page to expose the two bounded rehearsal actions only to the pinned owner in staging, with no default network request or write on page load. Browser component tests use fake responses and validate save, fresh readback, hidden stages and accessibility. Protected deployment, isolated database, and a real phone run remain separate. Rollback: keep staging disabled or revert this feature change.

## CALMER staging receipt readback

The [previous owner-write candidate](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47501139000) passed Build Verification. The follow-up permits the pinned owner to retrieve only the fixed fictional receipt in a fresh GET request. Local tests cover the scoped lookup, owner-only access and the non-write path. This is not evidence of hosted persistence or a completed phone rehearsal. The switch remains off; rollback is to keep it off or revert the feature commit.

## CALMER owner-only staging rehearsal

The [staging request guard](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47498444578) passed GitHub Build Verification. The follow-up adds a separate, disabled-by-default owner endpoint. It refuses user data, writes one fixed fictional request, and shares duplicate reconciliation with the local request flow. The row remains in received state and has no customer token, notifications or calendar action. Focused tests use mocked auth and persistence; there is no hosted-write evidence. Rollback: keep the staging switch off or revert the feature commit.

## CALMER staging request guard

The [previous staging preflight candidate](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47496003405) passed Build Verification. The CLI and proposed route now share one configuration policy, with a separate exact-origin POST guard. Focused offline tests cover disabled-by-default behavior, wrong origins, and the existing cloud target being mislabeled as staging. No route is enabled. Staff authentication, deployment protection, an approved isolated project and an approved fictional write are separate checks. Rollback is a feature-branch revert.

## CALMER request-only staging preflight

The [request-only phone-sized walkthrough](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47493395252) passed all five jobs at `3fea153`. The customer request was visible only after signed-in owner readback; no calendar or provider operation was created. This follow-up adds an offline settings check with distinct project pins, preview-only origin and disabled providers. It tests configuration only; it does not contact the host, verify a credential, open intake, or authorize a write.

## CALMER request-only rehearsal

The [drive and break copy candidate](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47489448732) passed all five GitHub jobs at `d749845`. This follow-up adds a separate loopback request-only rehearsal. The disposable fixture exercises one saved request on retry, owner-only readback, rejection of calendar actions, and no customer token or provider operation. The [first run](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47490913666) passed the disposable database job but failed the code manifest’s explicit local route guard check. The follow-up preserves that first guard and adds a dedicated phone-sized request-only variant with owner sign-in and reload, separate from the billing variants. Exact follow-up CI pending. Actual staging, a real-phone run, and rollout approval remain separate.

## CALMER visit spacing clarity

The owner-entered drive time plus the separately unpaid 30-minute break is explicit in the public journey and estimate. Existing server and disposable database rules already reject a slot without enough space, including a zero-minute drive. Focused scheduling tests cover a 30-minute gap for zero drive and 45 minutes for a 15-minute drive; the public browser spec checks that the 15-minute drive still displays $15 and the break does not add cost. Exact candidate CI pending. No hosted or GPS change.

## CALMER name cleanup and pilot checkpoint

The public display-only update was deployed from [PR 57](https://github.com/AbeJitsu/Need_This_Done/pull/57) at `a7b9154`. Direct production responses confirmed Abe-only site copy and the updated share asset; obsolete screenshots are no longer served. This did not enable hosted intake, mail, or billing. The dated feature branch `a83274a` passed [all five checks](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47486656667), including the separate quote-ready and confirmed milestone in the disposable walkthrough. The request-only pilot remains an unapproved follow-up.

## CALMER quote approval boundary

The shared per-minute 30-minute request estimate passed [all five jobs](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47483219537) at `5eb10ec`, including the phone-sized flow. This follow-up distinguishes a proposed quote from a customer-confirmed visit. The new simulated notices use separate revision-scoped keys. The phone fixture checks no confirmation record exists before assent, and the guest link sees only the waiting status. Exact candidate `bc3f8da` passed [all five jobs](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47485853934).

## CALMER consistent fictional request estimate

The [departure and arrival notice candidate](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47480651771) passed all five jobs at `3cb131d`. This follow-up reuses the same metered estimate on the first request and later quote. The disposable fixtures check a 30-minute request at $30 on site, show sample travel separately, and reject old-style approval before a metered quote. Exact browser and database CI pending. No hosted change.

## CALMER fictional phone walkthrough

[Build Verification 47477860603](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47477860603) passed all five jobs at `53ff469`. One Chromium phone-sized run exercised request, automatic fictional invitation, linked sign-in, owner quote, customer agreement, travel, arrival, pause/resume, checkout, optional tip preview and private rating through the real application server and disposable Supabase. The legacy browser fixture passed separately. This does not establish hosted behavior, physical-device approval, real mail or settlement.

The follow-up adds a single simulated departure notice after the saved meter event and shorter metered arrival copy. The departure links only to the signed-in appointment list; arrival still uses its own private timer link. Focused tests exercise both templates; exact follow-up browser and database CI pending.

## CALMER metered feedback candidate

The previous no-charge checkout commit `61871c2` passed [all five jobs](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47466960434). This change extends the same disposable fixture through authorized, duplicate-safe rating and owner readback. The tip choices are a no-payment preview based on on-site labor only. [All five jobs passed](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47469736645) at `0adbf66`, including durable feedback, owner readback and no additional billing operation. A separate phone-sized browser variant now exercises the visible flow on loopback with a new fictional request. The [first browser run](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47472569210) timed out before completing quote and agreement; the earlier integration test and legacy browser run both passed. The narrowed retry uses bounded browser actions, separate owner/customer steps and server readback to isolate the failing control. The [second attempt](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47475418753) narrowed the stall to the owner review action; the metered browser variant now follows the green legacy fixture by using status, UI, and database evidence instead of reading the operator browser response body. The replacement run is pending. The matrix does not establish hosted, physical-device, real email, or payment readiness.

## CALMER no-charge itemized checkout candidate

The [separate arrival timer candidate](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47463859284) passed full CI. This follow-up freezes a private test checkout summary alongside the owner transition; it recomputes saved amounts from the exact frozen agreement and capped clock, and charges nothing. The disposable fixture checks a $5 travel plus $15 on-site example with a ten-minute pause excluded and no payment operation. Exact candidate CI, customer feedback, real provider approval, no-show pricing and final rounding policy remain open.

## CALMER separate metered arrival timer link

The [status-only candidate](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47460436988) passed full CI. The new candidate issues one digest-backed timer link only after the saved fictional arrival and only through the fake provider, reusing the receipt and notice infrastructure without sending real email. The disposable case checks both links, stale retries, whole elapsed minutes after checkout, digest-only storage and owner revocation. Exact follow-up CI is pending. Payment, departure notice and full v2 browser proof remain open.

## CALMER fictional customer milestones

The owner timer controls passed [exact GitHub verification](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47457057472). The follow-up exercises the original status token against the saved clock: on the way, paused, and visit time ended are exact status-only responses, and an unrelated token is rejected. The linked account uses the same safe read. No separate timer link or delivery is issued, and clock end does not imply payment. Exact follow-up CI pending.

## CALMER owner timer controls

The prior meter persistence candidate passed [exact CI](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47453654838), including concurrent start, pauses, frozen checkout, and reload from disposable Supabase. The follow-up wires those actions to the owner page after customer assent and adds focused display tests for frozen time and the no-answer countdown. Exact CI and an entire v2 browser walkthrough remain pending. No live payment, email or data change.

## CALMER fictional event persistence candidate

The [owner quote form candidate](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47449663341) passed full CI. This follow-up adds protected event persistence and a disposable check for consent, concurrent departure, arrival, pause and resume, checkout, reload, and no payment or receipt. It reuses the same visit and optimistic revision. The new test has not run on the exact candidate yet. The owner buttons, public-safe tracking and settlement are not connected.

## CALMER owner quote form

The 60-minute calendar / short quote correction passed [all five exact jobs](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47445773944), including disposable Supabase readback, one accepted offer and a fresh agreement after reschedule. The follow-up adds owner form fields and an owner list assertion; the verified customer screen uses the same stored terms. Exact follow-up CI and one v2 browser walkthrough are still pending. No hosted change, real email or payment.

## CALMER short-visit reservation and customer quote

The [owner offer candidate](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47441722346) passed code but returned 503 in the disposable case: the existing database constraint requires a 60-minute slot. The fix preserves that reservation minimum and keeps the quote and work cap independent; reserved time is not billed. The existing verified customer screen shows separate estimated travel, work and maximum totals from the saved rates, and accepts those exact terms only in the offline lane. Exact disposable recheck and complete browser proof pending.

## CALMER fictional owner offer bound to the visit

The previous guarded consent candidate passed [exact GitHub verification](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47437261927). This follow-up removes direct offer seeding from the disposable test: the existing owner API writes the server-priced offer and reserved appointment in one revision-checked update, then the linked customer accepts it. The test exercises a 35-minute reservation, mismatched caps, and fresh agreement after a move. Exact candidate CI pending. No owner-facing form, customer screen, v2 timer or live provider is enabled.

## CALMER metered agreement persistence candidate

The existing consent endpoint now accepts explicit v2 assent for one verified fictional account against the saved, revision-bound offer and preserves one agreement on a retry. The historical billing paths reject rows carrying the v2 marker. Added a disposable Supabase case using a seeded offer to check disabled mode, wrong-account and origin denial, stale and legacy rejection, concurrency, minimal guest status, and the persisted snapshot. Exact database and browser CI pending; the owner offer editor, customer display and v2 timer controls are not yet wired. The [public copy/branding sync checks](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47432016058) and the [offline agreement checks](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47432462314) passed all five jobs on their respective commits, not this candidate.

## CALMER version 2 agreement boundaries

The offline contract snapshots the server offer and tests rejection of stale offer revisions, a different customer, price or cap edits, invalid limits, ambiguous duplicate consent and a historical v1 record. It does not record consent in Supabase or start a timer, make a payment, or send a message. Local TypeScript, touched-file lint and 18 focused tests passed; exact feature CI pending.

## CALMER version 2 offline clock and private arrival estimate

Added a pure, isolated event clock: departure, arrival, contact, pause/resume, checkout, and the separate 20-minute contact deadline. Replaying events cannot extend the wait after the deadline or restart the clock. This does not wire persistence, authorization, routing, availability, email, pricing for a missed visit, or settlement. Local lint, TypeScript and 12 focused clock and pricing tests passed; exact candidate CI pending. The separate illustrative arrival-and-price candidate at `d65a3ac` passed [all five GitHub jobs](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47423812871); only the version 1 operational flow is exercised by that run.

## CALMER house-and-checkmark logo

The authorized branding-only release passed [all five exact GitHub jobs](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47420603819). A direct HTTPS check saw the approved mark in the public header and the browser icon. Booking stayed closed.

## CALMER metered informational preview

Public copy and the shared non-submitting calculator use version 2 rates from one policy. A visitor can preview short work plus estimated travel; an illustrative quote never creates a booking or charge. The separate loopback-only legacy workflow remains on version 1 for regression evidence. Version 2 persisted consent, timing and settlement remain unproven. Exact informational candidate verification pending.

## CALMER four shared service tiles

Feature candidate only: Home and Services share one decorative four-tile illustration asset; Home, Services and the booking form share the four approved labels and the original links and category IDs. The quote preview checks the exact titles, a Fun & Recreation anchor and the priority prompt. No transportation offering, booking, pricing, payment or deployment change. Exact browser verification pending.

## CALMER per-minute pricing — isolated calculator only

The eight focused calculation tests passed locally; [all five exact GitHub jobs passed](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47412512372) on `214e8de`. The full run still exercises the historical booking and billing journey, not a version 2 booking. It is not connected to booking, stored consent, timers, payment or receipts. All prior $100 arrival, quote and receipt runs prove the distinct version 1 test lane only. No active rate was changed, deployed or charged. The new rate requires new exact disposable evidence before provider or launch review.

## CALMER private simulated feedback and no-payment tip preview

Feature candidate only. The existing simulated receipt email offers optional feedback in the verified customer portal. The mobile walkthrough now tests completed-only private ratings, no-tip default, private owner review, unauthorized access, duplicate protection and immutable receipt amounts. Tip percentages are illustrative; no charges or hosted writes. [All five exact checks passed](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47407564564) on `b7cae01`, including the private rating and no-tip default in the mobile walkthrough.

## CALMER manual travel planning preview — 2026-12-04 UTC

Feature candidate only. Operations uses the already-authorized local visit list to show finish-by and start-after times around an existing booking. The server shares the drive-plus-break calculation and still applies the fresh schedule, capacity, daylight and notice checks before saving. The database constraints remain unchanged. No Maps, location transfer, billed travel or schema changes. [All five exact checks passed](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47407189180) on `95d565f`.

## CALMER simulated owner and suggested-time email links — 2026-12-04 UTC

Feature candidate only: the existing fake owner alert opens the matching private Operations panel; a saved proposal sends a separate fake email to the linked fictional customer. Both use first-party fragments without capabilities. The same role/account checks apply, and following either link never changes the visit. If prompted to sign in, reopen the link. The existing mobile scenario checks fake ledger entries, no confirmation before agreement, stale proposal rejection, and the booking-to-receipt journey. In [the first exact run](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47396629166), public browser checks, isolated database persistence and schema/RLS passed. The mobile test verified the owner link, fake suggestion and unreserved state before timing out on the reply control. Adding only the fragment to the already-open customer tab kept its old data. The retest uses a fresh tab with the same verified account session to model opening the email. [All five exact checks passed on the retest](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47401859133) at `27a2811`, including mobile booking through receipt, database controls and public browsers. No activation, live messages, or hosted changes.

## CALMER suggested appointment time — 2026-12-04 UTC

The local owner workspace can save a tentative Eastern start for a fictional request under review. The linked verified customer can reply that it works or ask for a different time. No reservation, email, charge or guest-visible schedule is created. The owner confirms the accepted suggestion through the existing availability and travel-gap checks (manual drive estimate plus the separate 30-minute break); concurrent confirmation remains database-enforced. The single fictional mobile walkthrough exercises suggestion, reply, confirmation, then the existing booking-to-receipt steps. [All five exact GitHub jobs passed](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47391026824) on `d4a37c1`. No hosted actions.

## CALMER local customer change requests — 2026-12-04 UTC

The verified linked account may file one pending cancellation or rescheduling request for a future confirmed fictional visit. The separate column does not change the original start, capacity, consent, owner revision or payment; the owner sees the request and may dismiss it, move the visit or cancel through the existing controls. A completed owner move or cancellation clears the request. Anonymous, unrelated, stale-slot and wrong-origin requests are denied. The guest status contract is unchanged and no notification is sent. [Disposable verification](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47308380459) passed the migration, authorization, concurrency and mobile customer-to-owner tests on `ef107b1`. The independent code gate stopped because the new authenticated route was missing from the HTTP capability manifest. Registered its exact exposure and evidence without weakening the gate. [The exact rerun](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47313008006) passed all five jobs on `3f93523` (release artifact 15830370669), including the one mobile booking-to-receipt scenario. GitHub also reported a [successful Vercel build](https://vercel.com/vision2virtual/app/AuWHx6DrdaBycaqrJJKVikHGjJXb) for that commit; this is a build result, not hosted runtime, physical phone, or production proof.

## CALMER setup-only sandbox preflight — 2026-12-04 UTC

The configuration-only command checks loopback origin/database, pinned fictional IDs, sandbox-shaped credentials, email/cache off, and every settlement switch disabled. It reports setting names, never values, and neither opens Checkout nor reads a database. Four focused tests passed, including exit status and redaction. The pre-key CI runs these synthetic checks. [Exact GitHub verification](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47303644910) passed all five jobs on `8ada450` (release artifact 15826840204). An actual named Stripe sandbox test is separate; provider approval is still pending.

## CALMER private owner workspace filters — 2026-12-04 UTC

The local owner workspace filters the already-loaded test visits by workflow status and confirmed Eastern date, and expands their existing timestamped status history. No additional database query, role grant or visit action was added. The existing mobile booking-to-receipt walkthrough now exercises hiding a mismatched status and finding a completed appointment by date with its history. [First check](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47295017231) passed its code and public browser jobs and disposable API persistence, but the mobile walkthrough reached its global timeout without reporting the action. The revised test uses separately labeled filter controls, moves their checks after checkout, and puts explicit time bounds around that named step. [Exact retest 47298857753](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47298857753) passed all five jobs on `f83837c` (release artifact 15824161947).

## CALMER simulated account invitation replacement — 2026-12-04 UTC

The owner workspace can request another fake email for an expired, unused invitation on an unlinked fictional visit. The conditional update matches the previous digest, expiry, email, visit and revision before replacing only the invitation fields. A failed fake delivery attempts to expire only its own replacement. Neither the owner response nor delivery metadata stores the raw link. The existing disposable integration checks owner and origin restrictions, real-email mode denial, failure recovery, concurrent replacement, old-link rejection and one-use verified-account linking. [Exact disposable proof](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47290819269) passed all five jobs on `f5057c8` (release artifact 15819967931). No live email, hosted database, schema, tracking or payment change.

## CALMER share preview and search inventory — 2026-12-04 UTC

Replaced the old developer-portfolio share image reference on current public pages with a CALMER-branded 1200×630 PNG generated at build time. Contact shares as Find help, not as an open messaging channel; the original static asset and historical URLs are untouched. The existing public browser walkthrough now checks the ten sitemap entries, public canonicals, preview noindex, and the share image. [Run 47278825316](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47278825316) passed the code/build, database, bridge and dependency checks but rejected the homepage canonical in every browser because the assertion required a trailing slash on an otherwise equivalent origin URL. The revised check compares the full normalized URL to its sitemap entry and still rejects an incorrect host, path, query or fragment. Each customer page now also uses its own social title, description and page URL with the shared image. [Run 47282675165](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47282675165) passed all 42 browser cases and the disposable database/booking jobs, but a route-hygiene unit test still searched source text for a literal About title. The revised unit check imports the actual About metadata and asserts its title, canonical and share URL; redirect assertions are unchanged. [Exact rerun 47286759055](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47286759055) passed all five jobs on `d6d7dbb` (release artifact 15817044416). No production indexing, Search Console, redirect or domain change.

## CALMER offline status-link renewal and private sandbox receipt — 2026-12-04 UTC

The verified fictional account can request a single replacement for an expired or revoked status link from My Appointments. The loopback POST requires exact linked account and email, checks origin and rate limit, and updates the existing digest using a versioned write. It does not replace a currently active link, change the separate timer or invitation, or send email. The response is no-store and the client only offers an explicit first-party link; the raw token is not persisted. The existing disposable integration checks account denial, one winner for concurrent renewal, old-link denial and the new status-only projection. The linked verified customer can also read a valid sandbox-lane test receipt from My Appointments without turning on the offline-only consent mode. [GitHub verification](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47275297299) passed all five jobs at `55d881c` (release artifact 15813800358), including the disposable renewal case. No external provider or hosted write.

## CALMER owner revocation of guest tracking links — 2026-12-04 UTC

The local owner workspace can revoke the existing request-status and timer links for a fictional visit without canceling it, changing account access or discarding the receipt. The private write shares the existing owner check and rejects stale revisions, a pending arrival, or a changed frozen checkout time. No message is sent, no new link is automatically issued, and expired/revoked guest responses remain generic. The existing disposable walkthrough now checks stale and wrong-origin rejection, revoked links, and a preserved claim and visit. [GitHub verification](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47271530341) passed all five jobs at `f94ca9a` (release artifact 15811564518). No hosted behavior was exercised.

## CALMER guarded billing walkthrough — 2026-12-04 UTC

Added one disposable integration case that uses the real request, consent, card setup and owner routes and the real Supabase ledger, with an in-process Stripe SDK double and no email. It submits and accepts a fictional visit, seeds the linked test user, records current consent, verifies no-charge setup, loses the arrival confirmation response, then proves the timer starts only after retrieving the identical intent without a second confirmation. After freezing a 75-minute visit it checks the one $15 remainder and $115 private test receipt in the database. It is not a browser test of Stripe Checkout, provider acceptance or live payment. [GitHub verification](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47267893437) passed all five jobs at `367dd27` (release artifact 15809433680), including the consolidated integration case and the full offline mobile walkthrough.

## CALMER wired sandbox arrival, checkout and recovery — 2026-12-04 UTC

The default-off server adapter creates an unconfirmed card-only intent in a separately enabled local sandbox, records its exact reference against the pending reservation, and rechecks operator authorization before confirming. A retry retrieves only that known intent; mismatched or incomplete evidence remains on hold and cannot trigger another create or confirmation. The success update requires the exact immutable request, intent ID, amount and received funds. The updated disposable database test exercises reference and success compare-and-set. Checkout reuses verified arrival and frozen time: the adapter charges only an authorized positive remainder; zero and balances above consent create no checkout payment. The existing owner route and buttons now use this lane only for the pinned fictional visit, with verified customer identity, current consent and revision, durable arrival claim and frozen checkout time. Test receipt handling is reused and sandbox-lane notifications remain off. The combined adapter suite passed 46 focused cases with Stripe/database doubles. [GitHub verification](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47263499362) passed all five jobs at `b3a2d0a` (release artifact 15808051377), including the established full offline mobile flow. That browser run uses the simulated payment path, not the guarded Stripe owner lane. No real intent, external email, customer data or hosted changes. See the official [Stripe create](https://docs.stripe.com/api/payment_intents/create) and [confirm](https://docs.stripe.com/api/payment_intents/confirm) contracts.

## CALMER private sandbox arrival reservation — 2026-12-04 UTC

One insert-only pending row reserves the sandbox arrival for the visit, with a hash of the full prepared request but no customer or card reference. Duplicate or uncertain attempts never get another plan from the reservation helper; an existing pending row must be inspected before any further provider action. Tests cover duplicate reservation and database failure with doubles; the disposable database candidate adds concurrent insertion, immutable request evidence and role denial. No schema changes, route calls, Stripe payment submissions, or timer moves. Local type-check, touched-file lint and 551 required unit tests passed (four skipped). GitHub verification pending.

## CALMER read-only sandbox arrival plan — 2026-12-04 UTC

A new server-only helper requires separate settlement mode, the pinned fictional agreement and both private setup records. It retrieves the exact recorded session and SetupIntent again instead of trusting the setup flag or a redirect. On a match it prepares the agreed $100 arrival with a sandbox-only, per-visit retry key. SDK and database doubles cover disabled mode, absent records, changed Stripe evidence and the successful plan without writes. The helper has no UI or route caller, creates no PaymentIntent and never starts the timer. Local type-check, touched-file lint and 549 required unit tests passed (four skipped). [GitHub verification](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47258380149) passed all jobs at `a68f5bb` (release artifact 15805889219). No provider or hosted interaction.

## CALMER customer sandbox setup screen — 2026-12-04 UTC

My Appointments displays an opt-in Stripe setup panel only for the pinned fictional visit owned by the verified signed-in customer and the current accepted consent. It uses the same fixture checks as the server route and only links to the approved Stripe Checkout origin; it does not send IDs, collect card data, use browser storage or treat the return as proof. Verification is a separate explicit action. Local type-check and touched-file lint passed; 540 unit tests (four skipped) and all 59 accessibility tests passed. The offline walkthrough checks that the control is hidden and the endpoint is inactive. [GitHub verification](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47247539640) passed all jobs at `58b8683` (release artifact 15795112340). No provider setup, sandbox credentials, card charges, hosted changes or email.

## CALMER verified customer sandbox setup entry — 2026-12-04 UTC

A default-off loopback POST entry accepts only a start or verify action. It pins one fictional visit, accepted agreement and test Stripe customer through server config, verifies the linked email-confirmed customer, and rechecks the agreement after the adapter returns. It accepts no browser-provided visit, Stripe or card identifiers and never starts billing or marks a visit card-ready. Unit coverage includes disabled environments, wrong origin, unrelated or stale appointments, changed state and rate limits. The offline booking walkthrough also checks the actual endpoint returns 404 after fictional consent. [GitHub verification](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47240837163) passed all jobs at `c0ae813` (release artifact 15792470661). No live/inbox tests, sandbox key provisioning, actual Stripe call or hosted database writes.

## CALMER private sandbox setup ledger — 2026-12-04 UTC

The server-only adapter reuses `provider_operations` with distinct, insert-only sandbox session and verification records keyed to a hashed accepted agreement. The no-charge session must be recorded before its hosted link is returned; verification reads the exact stored session and binds the successful SetupIntent to it. The provider idempotency key is distinct from fake setup, retries cannot overwrite contradictory evidence, and the ledger stores no hosted link, card details or customer contact information. SDK and database doubles cover guarded mode, persistence before redirect, retrieval, duplicate writes and a changed agreement. The disposable database check exercises service-role insertion, uniqueness, and denial of customer and anonymous access. [GitHub verification](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47234091621) passed all jobs at `779fef5` (release artifact 15788866981). No route, key, provider call, charge or hosted write.

## CALMER trust, FAQ and policy previews — 2026-12-03 UTC

About introduces Abe, with Services as the customer next step. Philosophy shows how agreeing on changes works in practice. FAQ uses shared pricing and answers how the status link differs from a verified account; explicit links point to the detailed pages. Privacy separates the planned arrival link from the original status link. Terms explains that the first payment counts toward total labor. Both are still draft previews, noindex, awaiting owner review; there are no new contractual or retention rules. Added a public browser walkthrough for the page purposes, FAQ links and policy noindex. The local code gate and all 14 desktop and mobile Chromium checks against the local production build passed. [GitHub verification](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47227196379) passed every job including browser and simulated booking-to-receipt on `7f2f376` (release artifact 15785537113).

## CALMER customer help and visit ideas — 2026-12-03 UTC

Contact remains at `/contact` but is labeled Find help. It routes to the shared fictional quote, services, FAQ and visit-status guidance; it cannot send a message. Visit status help no longer implies an expired link can be renewed from preview. Visit Ideas stays at `/work`; the earlier technical case remains available in the optional portfolio at `/work#case-studies`. A browser test checks the visit examples, pricing link, initially closed archive and the preserved technical case. Type-check, touched-file lint and 523 required unit tests passed (four skipped). All 12 desktop and mobile Chromium checks also passed locally. The [GitHub check on the SEO roadmap commit](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47205546587) passed all 36 cross-browser cases and the disposable booking rehearsal on `6db6469`. Its code job failed on a stale Contact accessibility-test heading, so it did not emit release metadata. The corrected [GitHub run](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47217971921) passed all five jobs on `4926ed2` (release artifact 15781805058). Its local production-mode build served ten sitemap URLs and noindex on eight sampled routes; none of those routes emitted the legacy Orlando or software-offer values in its JSON-LD. The inherited legacy schema helpers still need a release review. No provider or hosted data changes.

## CALMER core public journey copy — 2026-12-03 UTC

Home, Services, Pricing, How It Works and Booking distinguish a preview from a real visit. One shared quote still serves both entry points. Updated browser coverage goes from Services to the $160 two-hour labor estimate, then to the homepage quote and standalone form, without sending or booking. Type-check, touched-file lint and 523 required unit tests passed (four skipped). The [exact GitHub run](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47197557976) passed the desktop/mobile browser matrix, simulated booking-to-receipt, and all five jobs at `5bcfb07` (release artifact 15769189644). The [prior roadmap commit verification](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47185807218) passed at `84b8fa3` (release artifact 15764254457). No actual email, charges, hosted database changes or production promotion.

## CALMER Stripe sandbox setup adapter — 2026-12-03 UTC

Prepared a server-only adapter for no-charge [Stripe-hosted Checkout setup](https://docs.stripe.com/payments/checkout/save-and-reuse?payment-ui=stripe-hosted), followed by retrieval of the exact completed test session and its verified SetupIntent. Only the dedicated sandbox key and explicit loopback configuration are accepted, and the client is never initialized under offline CI, hosted database, live email, or legacy billing flags. Unit tests use an SDK double. No route is wired to this adapter, no key was provisioned and no Stripe request was made. The live-provider-free mobile walkthrough remains the current verified application behavior. See the [separately approved sandbox checklist](launch/LAUNCH_CHECKLIST.md#isolated-stripe-setup-and-settlement-proof-requires-separate-approval).

## CALMER private simulated receipt — 2026-12-03 UTC

After verified fake settlement, checkout saves an itemized **test receipt** with the completed visit and uses the existing fake email ledger to send only a sign-in link. No payment information appears in the email, guest projection or unrelated account view. The walkthrough now visits the receipt as the linked customer and checks the fake delivery record. [Build Verification 47166089876](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47166089876) passed every job at `770d7ea` (release artifact 15757640050). No real email, hosted write, Stripe call or charge.

## CALMER frozen simulated checkout — 2026-12-03 UTC

Check Out saves a single end time before validating setup and arrival from the existing private ledger. Retries retain that time. Zero skips a payment record; a positive authorized remainder uses a distinct idempotent fake payment. Missing evidence or a balance above the approved ceiling leaves the timer stopped without marking completion. Focused checks cover a $15 remainder, a zero balance, no verified arrival, repeated requests and the approval ceiling. [Build Verification 47153414832](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47153414832) passed all jobs on `98033b1` (artifact 15750348717); the mobile flow exercised the zero-balance case only. No actual receipt, Stripe call, hosted write or charge.

## CALMER simulated arrival payment — 2026-12-03 UTC

The owner’s Arrive action now reserves the approved agreement before writing a distinct synthetic $100 arrival operation. It starts the timer only once the current simulated card setup and matching arrival ledger entry are verified. Retries use the same visit key; an in-progress claim blocks racing schedule edits. The mobile retest checks the exact operation, one amount, stale retry rejection, cleared claim and that the timer starts after the ledger entry. [Build Verification 47151014478](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47151014478) passed all jobs on `7242bf4` with release artifact 15747994688. Real payment processing remains open.

## CALMER fake card setup ledger — 2026-12-03 UTC

The owner’s existing Simulate saved card action records one zero-charge setup in the private provider operation ledger for the current, explicitly approved agreement. Arrival tests now require matching local fixture evidence; real Stripe, hosted checkout links, funds, and receipt delivery remain disabled. The next mobile rerun checks no setup can be recorded before current consent and exactly one fake setup with a zero amount is retained after the visit. Local verification: type-check, touched-file lint and 490 required unit tests passed (four skipped). [Build Verification 47127348349](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47127348349) reached Simulate saved card, then failed because the new provider label did not fit the existing database allowlist. The fix uses the allowed Stripe provider family with a distinct test-only operation type, key and synthetic reference; the legacy invoice path still requires its exact operation type. Database access failures now return a retryable test error without moving the visit. [Build Verification 47135636768](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47135636768) passed the full mobile flow, database and release checks on `34628b1` (artifact 15739958321). No schema changes or new grants.

## CALMER test payment consent — 2026-12-03 UTC

483 local unit tests passed (four skipped), including consent shape, server-derived labor cap, and binding to the current scope, window and user. App type-check and touched-file lint passed. The revised disposable mobile walkthrough exercises the terms checkbox, rejection for anonymous and unrelated accounts (including the operator), idempotent repeat, required fresh consent after reschedule, release of the simulated card gate, and two stored consent records. [Build Verification 47074192388](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47074192388) passed the code/browser matrix, audit, bridge and database rehearsal but its full mobile flow stopped before consent because a Next development indicator also has a status role. The corrected selector inspects only application content; it does not weaken authentication or payment assertions. The locator fix advanced [47085785494](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47085785494) through invitation handling to owner confirmation, but that run timed out during the confirm/consent step and logged a full Fast Refresh reload; release metadata was skipped. The new candidate runs the full identical mobile flow against a local production build, keeps fake email and disabled Stripe, and bounds individual requests, navigation and consent clicks to identify any remaining fault. [Build Verification 47093422014](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47093422014) still timed out inside owner confirmation, before the named consent checks; localhost NextAuth reported a missing secret and the separate database rehearsal encountered a Storage gateway 502. The next run uses an ephemeral localhost auth secret and checks the editable date/time fields and owner response in bounded steps to identify where the flow stalls. [Build Verification 47097957510](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47097957510) passed the database rehearsal, code/public browsers, audit and bridge; the owner POST returned 200, but Playwright stalled reading its unused response body. The retest still clicks the owner UI and verifies the HTTP outcome, and now checks the exact stored state and revision after each transition and agreement. All five jobs for [Build Verification 47116948565](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47116948565) passed on `b6061f5`, including mobile consent, reschedule and fresh consent, persisted revisions, the full database rehearsal, and release metadata (artifact 15724528708). No real card setup, captured payment, Stripe receipt or live application behavior was exercised.

## CALMER visit payment rules — 2026-12-03 UTC

Local tests cover setup with no payment, sandbox-only evidence, the matching setup and payment intents, rejected pending/failed/wrong customer/wrong amount/wrong currency evidence, stable separate retry keys, the $100 arrival credit, per-completed-minute rounding, no second charge on a zero balance, and stopping above the authorized labor ceiling. The focused suite passed 20 tests, including the unchanged legacy checkout/webhook tests. All 480 required unit tests, type-check and touched-file lint passed locally (four unit tests skipped). Full [Build Verification 47059649043](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47059649043) on `e9c11b7` also passed and produced release metadata. No provider connected, charges executed, webhook signatures verified for the new path, or visit/payment state persisted by this contract. Use [Stripe's Setup Intent guidance](https://docs.stripe.com/payments/setup-intents) and [idempotency contract](https://docs.stripe.com/api/idempotent_requests) for the next adapter slice.

## CALMER simulated email invitation and account link — 2026-12-03 UTC

The feature branch now issues a separate 30-minute invitation in the fake email path only. The disposable browser walkthrough opens a copy of the simulated email's link, checks fake acceptance without raw capability storage, rejects anonymous and unrelated sessions, links the verified account, and checks replay and customer isolation. The customer page strips the fragment, keeps it in memory only, and does not claim on page load. The invitation path is unavailable outside fictional local tests. Local type-check, changed-file lint and the unit suite passed (471 tests, four skipped), including no auto-claim and retry after sign-in. The full [Build Verification 47053464514](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47053464514) on `df5a2fd` passed the browser and disposable database checks and produced release metadata. This is not actual Resend or Google delivery evidence, nor permission for production.

## CALMER appointment account claim backend — 2026-12-03 UTC

Required local unit gate passed (468 tests, four skipped), as did type-check and changed-file lint. A standalone disposable PostgreSQL smoke test applied migration 121 and checked role grants, wrong identity and digest, expiry, first use, replay denial, and cleared claim fields. A full disposable Supabase integration case is included for concurrent redemption, authenticated and anonymous database denials, origin, confirmed email and guest-token separation; it passed in [Build Verification 47048327647](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47048327647) on `c306652`, including the release metadata job. The browser walkthrough on that commit still seeded ownership. No end-to-end invite email, Google login, claims UI, hosted migration or production change was verified there.

## CALMER homepage entry points and reopened email links — 2026-12-03 UTC

[Build Verification 47043460936](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47043460936) at `88b17fb` passed the six-profile public browser matrix, disposable Supabase migration and access rehearsal, and the mobile lifecycle through checkout and reopening the original private link. Fake email, audit and bridge passed. The required code gate caught an exact-copy assertion for an older disclosure that the homepage no longer uses; the release artifact did not run. The follow-up aligns the assertion to the existing example and scope disclosures without changing customer copy or relaxing access tests. The fresh all-gates result, physical phone and real inbox checks remain pending.

## CALMER email-first visit updates — 2026-12-03 UTC

App type-check, touched-file lint, 467 unit tests (four skipped), and 52 accessibility tests passed locally with the CI dummy configuration. The tests render ten React Email variants in HTML and plain text, keep the arrival link separate from the original status link, test the fake durable transport, check per-revision reschedule keys, and ensure fake mode rejects real addresses. Read-only Resend account check: needthisdone.com was verified for sending with open and click tracking off. This does not verify the deployed application credentials, exact From/reply-to address or end-to-end delivery. The receipt template is not a completion email or proof of payment. Exact CI and authorized real inbox proof are still pending. The earlier arrival API test passed, but the browser had discarded its in-memory token after a dev-server reload; the walkthrough now reopens the actual emailed-link equivalent after checkout and then checks refresh. It does not claim the link survives a full document reload.

## CALMER arrival notice and private timer — 2026-12-03 UTC

[Build Verification 47039671821](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47039671821) passed the public, quality, travel API and schema rehearsal checks; the browser still fell back to status help after the successful private-link API response. This candidate strips the fragment without asking the application router to remount the page. The arrival candidate also adds a disposable integration check for one fake notice with a distinct hashed capability, two minutes of server-calculated elapsed time, frozen elapsed time after checkout, and status-only behavior with the original link. Verify the fake ledger does not record raw tokens. Local app type-check and changed-file lint passed, as did 31 focused public language, journey and visit-workflow tests. Timing display and test email are not proof of live SMS or payment verification. Exact disposable API and browser CI is pending.

## CALMER daylight and drive-time guardrails — 2026-12-03 UTC

Eight focused tests, app type-check and touched-file lint passed locally. A minimal PostgreSQL smoke check applied migrations 118–120 and rejected a missing/stale neighbor plan and a gap shorter than a 25-minute drive plus a 30-minute break. It accepted an exact 55-minute gap, preserved the old window after a rejected move, and reused a canceled slot. The exact browser, Supabase and full CI result remains pending. Daylight is calculated locally for a central Citrus County reference using [NOAA's published solar equations](https://gml.noaa.gov/grad/solcalc/solareqns.PDF), with margin at both ends. Drive time in test mode is entered by the owner; no live map traffic, GPS, address transfer, messaging or billing was verified.

[Build Verification 47038096402](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47038096402) passed four real disposable visit API/persistence cases, including competing reservations and both capacity limits, plus the public browser matrix, code, bridge and audit. The guest-link browser test opened no status response when revisiting a cold route; the exact schema trigger inventory also omitted the new daily-capacity trigger. The next candidate verifies the original receipt's link, opens it as a full navigation, and updates the exact trigger and private-role assertions without relaxing the manifest.

## CALMER rescheduling, cancellation and daily capacity — 2026-12-03 UTC

Locally, five focused lifecycle/time tests, type-check and touched-file lint passed. A standalone PostgreSQL smoke check applied migrations 118 and 119 to a minimal projects table and proved backfill, separation from customer roles, the Eastern midnight boundary, both limits, failed-move rollback, cross-day moves and capacity reuse after cancellation. Exact disposable Supabase CI must still run the independent concurrent owner requests, and the mobile walkthrough must prove the rescheduled start is reflected for the linked customer after the visit. Guest tracking exposes only the canceled or current status. Nothing here verifies a live notice, cancellation fee, refund or calendar event.

## CALMER owner-confirmed visit time — 2026-12-03 UTC

Local verification: four focused Vitest cases passed (date/time window and existing visit state/settlement), app type-check and touched-file lint passed, and a standalone PostgreSQL smoke check applied migration 118 to a minimal projects table. The smoke check rejected an overlapping reservation, accepted an adjacent one, and rejected non-visit and partial windows. This is not the complete Supabase rehearsal. Exact CI must still prove that two concurrent owner confirmations against disposable Supabase leave just one saved reservation, the losing revision can retry an adjacent time, and the signed-in browser confirms the window and finishes the visit without exposing the time on the guest status screen. No hosted writes, messages or charges.

[Build Verification 47036453358](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47036453358) passed the six-profile public browser gate, signed-in mobile owner controls, full database gate, audit and bridge. Its release artifact failed because the generator required the current database head to equal the historical rehearsal baseline 106. The corrected generator checks the historical baseline and the actual rehearsed candidate head separately, while still requiring all four jobs to pass before producing an artifact. No launch approval is represented by this artifact.

[Build Verification 47036774253](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47036774253) passed the public matrix, code, audit, and bridge. The guest lost the in-memory capability while the test worked through other cold dev-server routes. The next walkthrough loads the other routes before opening private tracking, then uses the same status screen through the operator's clicks. A full reload intentionally requires reopening the private link; the candidate does not persist the capability in browser storage.

## CALMER responsive release gate — 2026-12-03 UTC

[Build Verification 47031948077, attempt 2](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47031948077/attempts/2) passed public links/quote, code/build, production audit, and the full disposable database migration and access rehearsal. The mobile owner UI failed because the open admin sidebar intercepted Arrive. The correction puts mobile navigation in the page flow, closed by default. The new test checks menu visibility, keyboard dismissal and desktop sidebar visibility, then clicks Arrive and Check Out without bypassing browser hit testing and verifies persisted completion. The expanded public gate runs 13-page navigation and mixed-task quotes across six browser/viewport profiles: desktop Chromium, iPhone-sized Chromium, Android-sized Chromium, iPhone-sized WebKit, desktop WebKit, and desktop Firefox. Exact candidate results and physical-device review are pending; this does not certify Safari or Edge as branded desktop browsers, or a physical iOS/Android device.

## CALMER public journey and links — 2026-12-03 UTC

Eight Chromium checks passed locally across desktop and phone-sized viewports. They exercised 13 public preview pages, same-site link destinations and fragments, screen overflow, the quote flow, visit status help, and the dedicated owner sign-in link. The Work source links were retained and its broken About fragment was fixed. Privacy and Terms are preview explanations, not launch-approved policies. Physical iPhone review and arbitrary off-site delivery were not verified.

The candidate adds a browser test of pressing the real local Operations Arrive and Check Out buttons and checking persisted results; GitHub Actions is the authority on that updated owner-control test. SMS and payments remain disabled or simulated. The older agent-run access fixture is corrected without changing its database policy.

## CALMER secure retrieval and simulated checkout — 2026-12-03 UTC

[Build Verification 47028044834](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47028044834) at `fad39a0` passed fictional booking intake, a status-only guest link, real local customer and operator sessions, linked customer read, cross-customer and direct database denial, and saved simulated operator checkout. The linked customer and guest could see the resulting state. The fixture linked the visit explicitly; hosted claim, real scheduling, provider delivery, charges, and receipts are not proven.

Required code/build, quote browser tests, dependency audit, and ten retained schema/grant manifest tests passed. The rehearsal verified the historical 106 → 110 → 111 path (107–109 absent) and reached its full current-schema gate, but SQL lint failed on the existing scheduler function's ambiguous `schedule_id` reference. Section A and production release remain blocked. [Vercel preview](https://vercel.com/vision2virtual/app/CyJLdWSEEX7KfK9eBV5CGENFZf8A) is for non-submitting public review only.

## CALMER browser-to-database proof — 2026-12-03 UTC

[Build Verification 47021905445](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47021905445) at `4867fe5` passed the desktop and iPhone-sized public quote suite, isolated API persistence and simulated owner tests, and the phone-sized browser flow through the real HTTP server into disposable Supabase. The latter verified the authoritative $160 estimate, durable fictional request, and status-only tracking response. The [Vercel preview](https://vercel.com/vision2virtual/app/ANxCpEbECUKa9YyVzuzebd64wjXc) deployed. Browser setup on Ubuntu 24.04 is no longer a blocker.

The full code gate, migration/RLS rehearsal (stopped before access-policy checks) and production dependency audit failed. Release metadata was not emitted. This is not physical iPhone Safari, hosted intake, real account/owner sign-in, live notification delivery or payment proof. Keep production unchanged. Acceptance steps are in [the build checklist](../ROADMAP.md#build-checklist).

## CALMER release review — 2026-12-03 UTC

[Build Verification 47019217353](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47019217353) at `6a84b08`: isolated visit intake and simulated owner workflow passed; the hosted-like migration rehearsal stopped before its row-level access checks because the expected Postgres-version file was absent. The code gate failed legacy assertions. The production dependency audit reported 21 advisories, including two critical. The browser step was skipped after locked Playwright failed to install Chromium on Ubuntu 26.04. The [Vercel feature preview](https://vercel.com/vision2virtual/app/5yHw6SKMnogvmP8ah29obSuTwPK4) deployed; it is non-submitting by design.

Added one phone-sized browser test that exercises real local HTTP and reads back the saved fictional row from disposable Supabase. It verifies the private tracking view without live notifications or payments. Browser jobs now use Ubuntu 24.04. Fresh GitHub Actions result required; implementation is not proof. No real customer sign-in, owner browser checkout, hosted intake, messages, charges, migration or production launch was verified.

## CALMER non-submitting quote preview — 2026-12-03 UTC

Browser coverage for both public entry points exercises keyboard submission, accurate estimates at 121 and 60 minutes, editing, clearing, and absence of any visit POST. Test command: `cd app && npm run test:calmer-preview` with a loopback app; CI runs Chromium in desktop and iPhone-sized profiles with test intake and providers disabled. This is not Safari-device, live intake, checkout, or release acceptance.

Phone review: in the non-production preview, tap Request a Visit, use fictional details, and review a two-hour estimate ($160 labor). Change the duration and review again; no booking or payment should be created.

## Workflow type compatibility correction — 2026-12-02 EST

CI 47002981129 code gate reported TS2551 on replaceAll in customer and owner components; source corrected to regex replace. New verification required; no full pass or live deployment claimed.

## Fake notification integration source — 2026-12-02 EST

Existing durable transactional email service reused for local fake notifications only; synthetic addresses and explicit fake mode, event keys, no actual messages. Added database assertions for five provider ledger records, token secrecy, expiry and anonymous denial. No test result yet, no SMS/provider live delivery or recovery guarantee. Fixed client effect replay for status link. All release gates remain open.

## Local workflow simulation source — 2026-12-02 EST

Source only: status-only token with digest, owner state simulation with server timestamps, fixed customer login return, explicitly linked customer read, pure settlement and expanded integration tests. No new run result yet; no claim of actual payment, notification, Google sign-in, scheduling, customer claim or full security verification. Local gate prevents hosted submissions. No hosted writes or live provider actions.

## M3 local persistence proof and release blockers — 2026-12-02 EST

GitHub Actions https://github.com/AbeJitsu/Need_This_Done/actions/runs/46999743829 on a25c8fc: database job's isolated visit intake persistence step passed 2/2 tests; migration manifest verified 38 mappings/22 gates; historical rehearsal failed missing local CLI postgres-version file. Code failed TS2345/TS18046 on PostgREST builders; current source wraps with Promise.resolve, rerun pending. Audit failed, bridge passed, release metadata skipped. Vercel status failure: https://vercel.com/vision2virtual/app/pXrQ547W85Nv6xTsrqh4ht4QKbud . Production ref f21e02987dba116a357534cf766d3e10d67e8543 unchanged. No browser proof, hosted application test, schema changes, provider calls or full acceptance claimed. Status-only guest access documented; implementation pending. Release NO-GO.

## Initial local visit intake source and CI findings — 2026-12-02

Shared quote UI and local-only endpoint persist synthetic requests through existing projects with versioned context, deterministic server pricing, primary-key idempotency and no provider calls. Dedicated integration test and CI step added; full-history checkout addresses historical manifest lookup. Prior run 46998331655: code 431 passed/11 failed, audit 21 production vulnerabilities including 2 critical, migration verification failed before RLS rehearsal, bridge passed. New source/tests not yet executed; no hosted writes, schema changes or live notifications. All security gates remain mandatory.

## Approval and card-setup event sequence — 2026-12-02

Documentation only: request -> owner notification; approval -> customer acceptance and secure setup link; verified setup -> owner readiness alert; explicit Arrived -> $100 payment and billable time after verified success; checkout -> remaining authorized amount. Test idempotency, delivery failure, setup failure and payment failure before activation. No runtime verification or live changes.

## Account-optional SMS tracking decision — 2026-12-02

Documentation only: SMS receipt after durable persistence, scoped expiring tracking link, email fallback, optional separate authenticated account, revocation and security/integration tests. No provider selection, live message, token issuance, schema or application change; implementation and verification remain pending.

## Feature-branch CI trigger — 2026-12-02

Existing Build Verification workflow updated to include pushes to the dated feature branch. No runtime pass or hosted migration claimed; verify actual run results.

## Brand-neutral reuse and database deployment design — 2026-12-02

Read-only live catalog and migration source confirm existing customer/project/role and provider/email/calendar foundations; historical memberships retired and private boundaries preserved. Existing CI workflow, CLI version, local verification scripts and hosted migration stage manifest inspected. Reuse-first naming and migration/test gates documented; no schema changes, new migrations, test runs, hosted deployments or cloud branches claimed.

## CALMER cloud schema inspection — 2026-12-02

Connected read-only catalog queries on ACTIVE_HEALTHY project oxhjtmozsdstbokwtnwa verified postgres connection, public schema CREATE/USAGE, read_only off and bypass RLS. No new appointment-related relations found by catalog name search. Inspected legacy RLS flags, policy definitions and grants; migration count 110, max version 20260919021901. No customer data read, write or migration executed. Quote component remains local-only. Operational schema, app role access, actual writes, RLS integration and deployment parity unverified. Do not treat metadata/admin access as completed M3.

## CALMER frontend/backend and customer access checkpoint — 2026-12-02

Source inspection confirms login, conditional Google sign-in, Supabase session callback and existing authenticated workspace, plus separate operator checks. Actual Google sign-in, ownership, persistence, hosted schema/grants, RLS and customer portal are unverified. Cloud project restoration accepted; project COMING_UP at check. Legacy order-linked appointment and payment migrations have later retirement/lockdown history; live catalog reconciliation required. M3 now includes proposed /my-visits, verified guest claims, customer isolation and integration tests. Documentation only, no schema/app/provider changes. UI-only preview is not operational acceptance.

## CALMER two-stage payment decision — 2026-12-02

Documentation only: secure card setup after scope confirmation, $100 arrival payment credited toward labor, final balance at checkout, distinct payment attempts and verified receipts. Stripe SetupIntent documentation supports future-use setup; live configuration and tests remain pending. Supabase project metadata access confirmed, project inactive, database access unverified. No hosted restoration or mutations, code, messages or charges.

## CALMER milestone reconciliation — 2026-12-02

GitHub commit status for 802a1a5e865cc93ea95c4a0f68d8e96790a5650b returned Vercel success (Deployment has completed), updated 2026-12-02T21:51:02Z, dashboard https://vercel.com/vision2virtual/app/7jewieHXhGtGWFk7VnPChmxC9zPA. Production ref remained f21e02987dba116a357534cf766d3e10d67e8543. This is deployment-status evidence only; no rendered preview, local full test suite, RLS or end-to-end verification claimed. M1/M2 source progress recorded without marking acceptance complete; M3 next and not yet implemented. Documentation-only revision; no code, live data, notifications or payments.

## CALMER quote preview source corrections — 2026-12-02

Corrected cent-to-dollar formatting and post-render review focus; added a source assertion. No runtime or browser verification yet.

## CALMER outcome homepage and quote preview — 2026-12-02

Source changes: outcome-led homepage, shared local-only request preview and dedicated booking route, outcome catalog, supporting How It Works, FAQ and non-submitting contact page, shared public CTAs, scoped styles and focused assertions. No new live intake, notifications, payment or schema. Local clone blocked by GitHub DNS; no full tests, build or browser evidence. Check exact Vercel commit and preview separately before acceptance. Remaining legacy routes, policy pages, service readiness, secure intake and real messaging require work.

## CALMER pricing application draft — 2026-12-02

Source changes: shared integer-cent completed-minute calculation, 1–8 hour estimates, interactive minute-based pricing, homepage/philosophy copy, metadata and focused assertions. No local full test/build/browser evidence due to GitHub DNS/clone blocker. Deployment status separate. No payment, intake, schema, hosted mutation or production promotion.

## CALMER one-dollar-per-minute rate — 2026-12-02

Documentation only: $100 minimum assumed to retain first 60 minutes, $1 per additional completed minute, 4h $280 and 8h $520. Supersedes prior additional-hour rate. Implementation, owner review and runtime tests pending; no code or payment changes.

## CALMER completed-minute billing decision — 2026-12-02

Documentation only: completed-minute treatment approved; 60m59s = $100.00, 61m00s = $100.83. Implementation and runtime tests pending.

## CALMER per-minute billing policy — 2026-12-02

Documentation only: approved minimum $100/60 minutes, $50/hour prorated thereafter, cent rounding once, example amounts and proposed completed-minute treatment. Implementation and tests pending. No live charges, code, schema or hosted changes.

## CALMER arrival timer and payment checkout plan — 2026-12-02

Documentation only: mobile Arrived and Check Out, durable server timestamps, frozen itemized invoice, authorized saved-card settlement, verified receipt and payment recovery tests. Existing Stripe source inspected, not activated. No payment capability, live charge, runtime test, hosted change or approval claimed.

## CALMER appointment checkout and tracking plan — 2026-12-02

Documentation only: shared homepage/booking request flow, review, durable references, manual scheduling and lifecycle, transactional notifications, owner inbox and acceptance criteria. No live intake, schema, code, emails, payment, provider activation or runtime verification. The homepage update was not committed before this planning revision.

## CALMER outcome-led website strategy — 2026-12-02

Documentation only: consistent positioning, four outcomes, page-level requirements, shared presentation contract and implementation sequence. No new code, visual assets, runtime verification or production changes. Candidate service examples remain subject to scope and insurance checks.

## CALMER mission and legal scope — 2026-12-02

Documentation only: four customer outcomes and strict exclusion of specialized license/permit/registration-required services. Specific candidate activities are not cleared for publication. No application or deployment validation claimed.

## CALMER expanded assistance vision — 2026-12-02

Documentation only: broader household/personal/lifestyle and technology assistance, proposed full-day capacity at existing hourly rates, and regulatory review gates. Florida AHCA FAQ and 2026 section 400.509 reviewed; applicability to specific offerings and authorization are not established. No application change, registration, provider action or production promotion. Prior preview still needs alignment; no new runtime validation claimed.

## CALMER Services and Pricing drafts — 2026-12-02

Dedicated pages, shared catalog and estimates, direct navigation, focused tests and metadata updated. Source inspection only; local lint, type-check, tests, rendered browser and new deployment verification pending. Earlier foundation deployment reported success through GitHub and owner reported viewing it; this is not verification of the new commit. No new intake or provider actions. Do not promote until required checks pass.

## CALMER first public foundation draft — 2026-12-02

Source changes: shared CALMER data, public header/footer, home, About and Philosophy, public metadata and focused tests. No runtime test, build, rendered accessibility, preview or production verification performed; repository clone and dependencies unavailable in this environment. The old portfolio and legal pages still need migration. Booking notice does not submit data. No hosted changes or provider activation. Do not promote this draft. Require full code gate, browser checks and remaining metadata/route migration before acceptance.

## CALMER page-level plan and brand hierarchy — 2026-12-02

Updated the existing README and roadmap to preserve NeedThisDone.com as the primary identity and domain, with CALMER Home Services as the service identity. Added page-level requirements and acceptance criteria. Documentation only; no application implementation, tests or deployment verified.

## CALMER technology service scope — 2026-12-02

Updated README.md and ROADMAP.md to explicitly preserve hardware, software and website development services. Reviewed affected route dispositions and pricing boundaries. Documentation only; application implementation, tests and deployment remain pending.

## CALMER roadmap consolidation — 2026-12-02

Consolidated the existing plan into README.md and ROADMAP.md, retained the old plan as a compatibility link, and aligned AGENTS.md. No new documents, application changes or runtime/deployment verification. Application validation remains pending before first code milestone.

## CALMER service invitation — 2026-12-02

Documented the open-ended service invitation and safe scope review. Documentation only; no implementation, provider action or deployment verified.

## CALMER planning baseline — 2026-12-02

Branch: `feature/calmer-home-services-2026-12-02`, based on production at `f21e02987dba116a357534cf766d3e10d67e8543`. Owner-approved documentation only: master plan, pricing, route dispositions, philosophy page and release gates. No application change, runtime test, hosted integration, domain purchase, deployment or production promotion claimed. Application validation is required before the first code milestone is accepted. Rollback is a reviewed forward revert.

## Production punctuation guard — 2026-10-02

Branch: `fix/public-em-dash-2026-10-02`, based on dev at
`d151f36ab2dbfba7d896951aaae395b19802809f`.

Removed authored em dashes from shipped page copy, metadata, UI labels, and
article content. `check:public-copy` recursively discovers source files and
text assets instead of maintaining a page allowlist. TypeScript parsing checks
decoded literals and JSX while excluding developer comments; text-asset checks
cover SVG/HTML entities and CSS content. The build script runs the audit before
Next.js, so a violation exits nonzero before a deployment can build. Generated
public report copy containing em dashes uses its existing reviewed fallback.

The first regression run failed on existing application copy while all 11
detector fixtures passed. After cleanup, the required suite passed all 13
punctuation tests, including build-script wiring. A temporary source fixture
with an escaped Unicode em dash made the actual `npm run build` fail before
Next.js started; the fixture was removed in a `finally` block. The final
`verify:code` gate passed lint, type-check, 80 unit files / 442 tests (one
existing skipped file and four skipped tests), five accessibility files / 52
tests, and production build. `git diff --check` passed. Existing seed-dependent
database checks remain outside this code gate (owner: site maintainer;
follow-up: 2026-10-09). No provider, worker, schema, or hosted data change is
claimed. Hosted deployment readiness is separate from this local evidence.
Rollback is a reviewed forward Git revert.

## Hiring portfolio deployment verification — 2026-10-02

Implementation commit: `11dd0dec7eee0447b3d25c7b61e75293eb1adb2f`.

The owner-authorized dated branch, `dev`, and `production` were fast-forwarded
to that exact implementation commit. Vercel reported all three deployments
`READY`, with the expected Git ref and SHA in deployment metadata:

| Ref | Verified deployment | Preview |
| --- | --- | --- |
| `feature/hiring-portfolio-2026-10-02` | `dpl_HJVGVkEGv2mxVBJWxPYx6eNaeYg9` | https://app-qlwff3mg7-vision2virtual.vercel.app |
| `dev` | `dpl_6aRznTvBfdTgWxWKJPuXAXqrbRRG` | https://app-krcxwfsc9-vision2virtual.vercel.app |
| `production` | `dpl_3nFWkdBCrGoXAaCg98MYXsBQh329` | https://app-1qz1hp7n8-vision2virtual.vercel.app |

The live browser verified https://needthisdone.com/ displayed the new personal
homepage and https://needthisdone.com/examples displayed the working examples.
Submitting the fictional clean sample through the live import UI returned
HTTP 200, two normalized contacts, and zero issues. The duplicate sample
returned HTTP 422, one valid contact, and the row-two normalized-email duplicate
issue. This proves the public interface and stateless Next.js route work together
on Vercel. It does not claim hosted database, provider, or worker execution.
No schema change, hosted migration, paid service, or worker activation occurred.
This follow-up record changes documentation only; the application evidence
above refers to the immutable implementation commit and deployments.


| Claim | Status | Evidence / boundary |
| --- | --- | --- |
| Public photos fit phone viewports | Local browser and code verification passed; branch promotion requested | On 2026-09-23, shared public imagery, Work hero, and Notes article frames were sized to each photo's source ratio and constrained to the viewport; the homepage fixed minimum height was removed. The rendered geometry check passed for all 20 public routes at both 320px and 390px. Lint, type-check, 77 unit files / 412 passed with four skips, five accessibility files / 52 passed, production build, and `git diff --check` passed with safe local test values. User explicitly requested fast-forwarding dev and production; hosted deployment verification is separate. |
| Brand-led public voice and independent-practice positioning | Local code, unit, accessibility, lint, type-check, and production-build checks passed; rendered browser suite blocked by missing Chromium | On 2026-09-22, public marketing copy moved from singular operator voice to NeedThisDone-led or neutral language. “We/us” remains limited to shared commitments, and the site describes an independent technology practice without implying a large agency. Homepage, About, Services, Work, Pricing, Contact, FAQ, offers, notes, SEO/JSON-LD, OG copy, and voice regression tests were updated. Prices, routes, intake behavior, legal meaning, and private-system boundaries remain unchanged. With safe test-only Supabase values, `npm run verify:code` passed lint, type-check, 76 unit files / 408 tests with 4 expected skips, 5 accessibility files / 52 tests, and the production build. `npm run test:retained-smoke` could not launch because the Playwright Chromium executable was unavailable. No API/schema, hosted, deployment, publication, external-message, customer, or spend change is claimed. |
| Hosted migration-history reconciliation and application | Hosted/GitHub comparison, sequential application, and post-apply verification passed | On 2026-09-19, the already-applied hosted migration `20260915183432_115_lock_down_retired_public_tables` was copied verbatim into `supabase/migrations/20260915183432_115_lock_down_retired_public_tables.sql`. Migrations 110–115 were then applied sequentially to hosted Supabase with no data rows created by the new surfaces; the resulting history was verified at 109 entries, including the hosted-only correction. A follow-up migration 116 explicitly revoked inherited authenticated write/TRUNCATE grants from the Hermes scheduler tables and restored SELECT-only access. No reset or destructive hosted operation occurred. |
| Mac mini Hermes scheduler foundation | Local draft-only implementation; hosted/Mac activation pending | On 2026-09-18, `feature/work-hermes-scheduler-2026-09-18-rebuild` added `115_hermes_scheduler_draft_runs.sql`, a signed `hermes-scheduler/tick` route, a separate scheduler process, and a review-only launchd template. The durable RPC coalesces a due daily schedule into at most one owner-scoped immutable `awaiting_approval` run and advances the next due time. It does not claim a task, start OpenClaw, or execute an external action. Schedule creation/MCP tools, ChatGPT Work OAuth, hosted migration, Mac proof, and activation remain pending. Bridge tests passed 20 with one macOS-only launchd-render test skipped; the focused signed-route test passed 2 and app type-check passed. No secret, hosted migration, deployment, provider activation, launchd load, worker start, or external action occurred. |
| Public `/system` problem-first copy simplification | Local code and focused copy checks passed; full gate and browser recheck pending | On 2026-09-12, `/system` was rewritten to begin with the problem chat alone leaves unresolved, followed by a concise NeedThisDone comparison, four problem/solution cards, a five-card technical map, and the four proof lanes. The duplicate status checklist, repeated closing comparison, and sentence describing `/system` as part of the result path were removed. Each explanatory card now names the problem, what changes, and the technical detail. This is a presentation and public-copy change only; it adds no workflow, API, database, authentication, worker, or deployment behavior. Focused public-language tests, lint, type-check, and `git diff --check` passed. Full verification and browser rendering remain pending. No dev or production branch promotion has occurred for this revision. |
| Public `/system` plain-English-first card hierarchy | Local code and focused route-contract checks passed; browser recheck pending | On 2026-09-11, the six-card operating path and 11-card technical rail were reorganized so every card presents a short plain-English explanation before its technical detail in the same card. The four-stage map, proof lanes, route-only CTAs, technical boundaries, and proof-state wording remain unchanged. This is a presentation and copy change only; it adds no workflow, API, database, authentication, worker, or deployment behavior. `npm run test:unit` passed 75 files / 400 tests, with one skipped file and four expected skips; lint, type-check, production build, and `git diff --check` passed. Chromium browser rendering remains unverified in this environment. |
| Authenticated owner status and results workspace | Local code, required unit suite, lint, type-check, and build passed; local RLS/browser recheck pending | On 2026-09-11, `/dashboard` became the authenticated owner workspace. It presents durable requests as a clear status thread with the latest update, next step, checks, references, and text results when available. `GET /api/workspace` uses the Supabase session and owner-scoped queries; migration `114_authenticated_workspace_read_surface.sql` adds read-only owner policies for plans, runs, events, artifacts, and artifact versions. The existing operator cockpit is preserved at `/admin/operations` with its operator guard and controls. The required unit suite passed 75 files / 400 tests, with 1 skipped file and 4 expected skips; focused API, route-boundary, manifest, public-language, lint, type-check, production build, and `git diff --check` validations passed. Local Supabase/RLS application and browser execution were not available in this environment; no hosted migration, deployment, customer workflow, worker activation, external message, publication, or spend is claimed. The public contact intake is not yet linked to owner provisioning. |
| Public `/system` request-and-workflow explanation | Local code and focused route-contract checks passed; browser recheck pending | On 2026-09-11, `/system` was revised to explain the request, approval, private execution, and result path without naming a chatbot or a conversational client. Its result step now points readers to the authenticated workspace, and the vector-memory card remains a retrieval aid rather than an authentication or source-of-truth boundary. The six-card rail, 11-card architecture rail, four proof lanes, CTAs, metadata, and no-public-worker boundary remain intact. Browser execution remains pending because Playwright Chromium is not installed in this environment. |
| Focused homepage path with optional System detail | Local code and focused public/mobile navigation checks passed; report fixtures pending; owner review pending | On 2026-09-09, the homepage primary navigation and section sequence were reduced to What We Do, How We Work, Examples, and Why Us. The homepage The System bridge and CTA were removed, while the hero and closing CTA keep Share Your Vision dominant. How We Work remains in the primary reassurance path, and its interior handoff now goes to Examples at `/work`. `/system` remains complete and direct: its technical content, contact and implementation actions, canonical metadata, sitemap entry, and route contract are unchanged, with an explicit footer Explore link for curious or technical visitors. `npm run verify:code` passed lint, type-check, 67 unit files/352 tests, 6 accessibility files/60 tests, and production build. `npm run test:retained-smoke` ran 96 desktop/mobile checks: 81 passed, 11 expected skips, and 4 existing report-fixture checks failed because the default local report ID returns 404 and the snapshot handoff remains on `/site-analyzer`; owner: application test owner, follow up by 2026-09-16. `git diff --check` passed. This is local evidence only; no publication, deployment, API/schema, hosted write, provider, Mac, external-message, customer, or spend proof is claimed. Rollback is a reviewed Git revert on `dev`. |
| Broader, direct public technical-help language | Local code and responsive public-route checks passed; report fixture pending; owner review pending | On 2026-09-09, `PUBLIC_CORE_PROMISE` became “NeedThisDone helps teams and individuals solve technology problems and simplify repeated work with clear, focused solutions.” The homepage demographic label was removed. Homepage, `/services`, `/how-it-works`, `/about`, `/contact`, and `/faq` now use direct issue-resolution language, and the FAQ explains that additional work can be discussed separately. The shared offer page adds compatible reassurance without changing Website Fix at $500, proposal-based Managed Automation, intake behavior, approval boundaries, legal terms, or private-system wording. The central promise continues to feed metadata, social previews, JSON-LD, footer copy, report email copy, and offer summaries. `npm run verify:code` passed lint, type-check, 67 unit files/352 tests, 6 accessibility files/60 tests, and production build; focused public-language checks passed 24/24; `git diff --check` passed. `npm run test:retained-smoke` ran 96 desktop/mobile checks: 81 passed, 11 expected skips, and 4 report-fixture checks failed because the default local report ID returns 404 and the snapshot handoff remains on `/site-analyzer`. Owner: application test owner, follow up by 2026-09-16. This is local evidence only; no publication, deployment, API/schema, hosted write, provider, Mac, external-message, customer, or spend proof is claimed. Rollback is a reviewed Git revert on `dev`. |
| Public language clarity audit and rewrite | Local code, accessibility, and responsive browser checks passed; owner review pending | On 2026-09-08, the route-by-route audit in `docs/PUBLIC_LANGUAGE_AUDIT.md` covered all 16 sitemap pages, the three retained articles, analyzer/report states, error recovery, and unchanged legacy redirects. `PUBLIC_CORE_PROMISE` now feeds homepage copy, metadata, social previews, JSON-LD, footer copy, and offer summaries. Public report components and email copy now use selected-signal language; score/grade fields remain only for compatibility. Generated report output is accepted only when it meets the 20-word target, 25-word hard ceiling, and banned-claim guard, otherwise deterministic fallback copy is used. Lint, type-check, 67 unit files/350 tests, 6 accessibility files/60 tests, production build, and `git diff --check` passed through `npm run verify:code`. The anonymous desktop/mobile Chromium suite passed 83 tests with 11 expected skips, including the 375/768/1280 route matrix, report handoff, redirects, intake recovery, accessibility, overflow, and console/page-error checks. Existing dev-server listener-count and reduced-motion informational warnings remain. Legal and generated-report copy still require owner review before publication; no full-report axe claim or fault-injected global error claim is made. No deployment, publication, hosted write, provider activation, Mac activation, external message, customer result, or spend occurred. Rollback is a reviewed Git revert on `dev`. |
| Guided homepage journey, pricing alignment, and page-boundary clarity (superseded 2026-09-09) | Local code and responsive browser checks passed | On 2026-09-08, `/` became a guided version of the public navigation: the shared `PUBLIC_HOME_JOURNEY` mapping drives homepage anchors for What We Do, How We Work, The System, Examples, and Why Us, while full route links remain available off the homepage. The existing sticky header is the single journey map; the page does not add a second progress bar. Each homepage section provides a data-driven next-step link, and the `/services`, `/how-it-works`, `/system`, and `/work` closing actions hand visitors to the same next route before the final Share Your Vision action. The hero now introduces the promise without repeating the How We Work visual, which appears once in its ordered section. `/about` now owns Why Us standards—bounded work, context, owner decisions, and proof—while `/how-it-works` keeps the five-step delivery process. `/pricing` gives both offer cards a shared price band, fixed desktop row bands, and flex-pushed actions so intrinsic text wrapping cannot shift the comparison rows or CTA baseline. The public/mobile browser run passed 65 tests with 11 expected skips, including public route no-overflow checks, pricing geometry, homepage anchor/next-step navigation, reduced motion, console/page-error checks, and main-content axe coverage. `npm run verify:code` passed lint, type-check, 66 unit files/339 tests, 6 accessibility files/60 tests, and production build; `git diff --check` passed. Reviewed local captures include `/tmp/homepage-trailer-375.png`, `/tmp/homepage-trailer-1280.png`, and `/tmp/pricing-aligned.png`. This is local presentation evidence only: no API/schema, deployment, hosted, provider, Mac, publication, message, customer, or spend proof is claimed. Rollback is a reviewed Git revert of this presentation/test/ledger diff on `dev`. |
| Public What We Do / Examples separation | Local code and responsive browser checks passed | On 2026-09-08, `/services` became the concise offer page: exactly two data-driven cards render the centralized offer name, fit, summary, price, accent/icon, and detail link, with no repeated story labels, service illustrations, or process flow. Each offer card now groups its header, fit, summary, and action into shared desktop grid rows, so wrapped copy leaves the divider, price, and detail link aligned; mobile cards remain naturally stacked. `/work` became the illustrative story page: exactly three full-width records render Before, After, and What changed, with related offer names and detail destinations derived from `PUBLIC_OFFERS`; no offer prices or service summaries are rendered there. The homepage now uses centralized fit copy for offer previews and title-plus-one-sentence story teasers linked to `/work`. Focused public services Chromium checks passed 2/2, including the desktop card-row geometry assertion; the matching public-mobile services check passed 1/1. The retained public/mobile smoke suite passed 80 tests with 8 expected skips. The `/work` matrix checked 375/768/1280 responsive geometry, overflow, console/page errors, main-content axe, and screenshots `/tmp/public-examples-375.png`, `/tmp/public-examples-768.png`, and `/tmp/public-examples-1280.png`; services screenshots are `/tmp/services-aligned.png` and `/tmp/services-aligned-mobile.png`. The code gate passed lint, type-check, 66 unit files/338 tests, 6 accessibility files/60 tests, and production build; `git diff --check` passed. This is local presentation evidence only: no API/schema, deployment, hosted, provider, Mac, publication, message, customer, or spend proof is claimed. Rollback is a reviewed Git revert of this presentation/test/ledger diff on `dev`. |
| Plain-language public presentation refresh | Local code and browser checks passed | On 2026-09-08, homepage teaser copy and public-service language were simplified; illustrative website/request visuals, split offer heroes, prominent unchanged pricing, a process timeline, numbered principles, and a featured article introduce varied layouts. Lint, type-check, 65 unit files/335 tests, 6 accessibility files/60 tests, and production build passed. Screenshot capture covered services, both offers, pricing, about, process, examples, and blog at 375/1280 pixels in `/tmp/public-refresh-<route>-<width>.png`; reviewed desktop/mobile samples fit cleanly. The retained desktop/mobile browser suite passed 76 tests with 6 expected skips, including the 375/768/1280 public accessibility matrix and homepage 375–2048 layout matrix. Browser log: `/tmp/public-refresh-smoke-approved.log`; code/unit log: `/tmp/public-refresh-code.log` (old-label accessibility failure resolved in `/tmp/public-refresh-a11y.log`); build: `/tmp/public-refresh-build.log`. `git diff --check` passed and local port 3000 returned HTTP 200. This supersedes earlier homepage teaser wording and pricing geometry only; routes, prices, and system stages are retained. No hosted or customer proof, publication, or deployment is claimed. Rollback is a reviewed revert of this presentation/test/ledger diff on `dev`. |
| Warmer services and pricing | Local code and rendered presentation checks passed | On 2026-09-05, value precedes visible prices in visual and DOM order. Both offers have equal presentation weight and a shared reassurance strip. PUBLIC_OFFERS owns the displayed prices and price-free summaries. Website Fix and FAQ payment copy and SEO were aligned without changing billing arrangements or contractual terms. No migration, hosted persistence proof, deployment, publication, provider activation, or customer result is claimed. |
| Complete vision intake review | Local code and rendered journey checks passed | On 2026-09-05, optional petPeeves is bounded to 800 characters, every populated discovery answer is shown with an edit link, and the desired-change confirmation follows desiredOutcome until edited. Existing endpoint, JSON context, version, aliases, legacy messages, and the 5,000-character generated-message limit remain compatible. Full verify:code passed with 63 unit files/326 tests, 4 accessibility files/54 tests, lint, type-check, and production build. Direct step navigation, optional selection, reduced motion, keyboard focus, simulated failure/recovery, and 375/768/1280-pixel rendered checks passed locally. No hosted persistence or customer proof is claimed. |
| Public Examples disclaimer | Presentation copy simplified | On 2026-09-05, the repeated disclaimer above the Examples scenarios was removed at the user's direction. The scenario wording and this ledger continue to avoid customer-result claims; no hosted or customer proof is claimed. |
| MATCH/CRIB-informed public journey | Local code and database gates passed; rendered browser proof pending | Public copy uses plain language rather than framework jargon. The header/footer follow the intended decision journey, and all four intake steps can be previewed without filling earlier fields. The intake retains answers locally, keeps feelings and service optional, reflects visitor-provided words, and submits a strict versioned context while the API retains legacy messages. Lint, type-check, 63 unit files/325 tests, 4 accessibility files/51 tests, the production build, and `git diff --check` passed. The disposable local database was rebuilt through migration 112, and `npm run verify:database` passed schema lint plus schema-manifest, security, RLS, provider-workflow, and consultation checks. A fresh rendered visual review remains pending because no browser session was available. No hosted migration, analytics activation, deployment, publication, customer result, or uplift claim is made. |
| Public outcome-partner website | Local code and browser checks passed | The public front door now leads with “Your vision, brought to life,” retains Website Fix at $500 and proposal-based Managed Automation as secondary starting points, and accepts general vision inquiries without a selected service through the unchanged projects API/schema. Examples are explicitly hypothetical. On 2026-09-06, the serialized retained public/mobile smoke suite passed within `npm run verify:assembly`, including preselected intake offers, report recovery, redirects, legal layout, and responsive public checks. This work is separate from the private-assistant roadmap. No deployment, publication, customer result, or hosted proof is claimed. |
| Public homepage trailer (historical; superseded 2026-09-09) | Local code and responsive browser checks passed | On 2026-09-08, the homepage trailer gained a centered desktop rail from 1024 pixels upward: hero, section, and bridge containers use `min(80%, 88rem)` and the closing CTA keeps a `min(80%, 57rem)` cap; 375/768 retain the existing responsive rails. At 1024 pixels and above, the What We Do intro stacks its eyebrow, headline, and supporting sentence in one left-aligned column, with the offer cards still on the full section rail beneath it. The 768–1023 tablet range retains the `1.25fr / 0.75fr` split, heading-aligned lead, and `34ch` supporting-copy cap; mobile remains unchanged. Wide hero title spans render as three rows. Focused homepage Chromium checks passed 3/3 tests across 375/768/1024/1280/2048, covering rail gutters, stacked intro geometry, overflow, connectors, text escape, reduced motion, focus, console/page errors, and main-content axe. Refreshed screenshots are `/tmp/homepage-trailer-375.png`, `/tmp/homepage-trailer-768.png`, `/tmp/homepage-trailer-1024.png`, `/tmp/homepage-trailer-1280.png`, and `/tmp/homepage-trailer-2048.png`. The retained public/mobile smoke suite passed 76 tests with 6 expected skips; the code gate passed lint, type-check, 65 unit files/335 tests, and production build, with 6 accessibility files/60 tests. `git diff --check` passed, and the restarted local development server on port 3000 returned `200 OK`. This remains local presentation evidence only: no API/schema, deployment, publication, hosted, provider, Mac, customer, message, or spend proof is claimed. The bridge portion of this earlier evidence was superseded on 2026-09-09; future teaser-beat, CTA, card-geometry, rail, or motion changes must update the homepage assertions and this ledger. |
| Public system case study | Local code and responsive browser checks passed | On 2026-09-07, `/system` was refreshed as a static editorial case study with the four-stage Goal → Owner approval → Private execution → Reviewable proof map, route-only CTAs, and a lower-emphasis GitHub implementation link. Every map, difference, execution, architecture, coding, daily-beat, and status group is one full-width card per row at 375/768/1024/1280, with vertical connectors between adjacent cards; card internals use the approximately `0.65fr / 1.35fr` editorial split from 768 pixels upward and collapse below it. The hero remains copy beside the map at wide desktop widths, while architecture/coding retain intro-plus-visual splits. Focused `/system` Chromium checks passed all four target widths for overflow, connector intersections, text escape, hidden connectors, visible actions, reduced motion, console/page errors, wrapper completeness, and main-content axe; screenshots are in `/tmp/system-vertical-<width>.png`. The retained public/mobile smoke suite passed 76 tests with 6 expected skips, and the code gate passed lint, type-check, 65 unit files/335 tests, 6 accessibility files/60 tests, and production build. No deployment, publication, API/schema change, or customer proof is claimed. Future stage, CTA, or layout changes must update the route contract in `app/e2e/ai-employee-product.spec.ts` with this ledger. |
| Public system architecture explanation (current) | Local code updated; browser recheck pending | On 2026-09-09, `/system` was aligned with the current assistant architecture. It now opens with a plain-English five-card flow explaining the difference between prompting ChatGPT alone and using NeedThisDone as a durable coordination layer. The technical section names ChatGPT, MCP, Next.js/Vercel, Hermes, Supabase, Redis, Upstash Vector, the MacBook Pro/Mac mini split, OpenClaw with its Codex runtime, GitHub, and OpenRouter, with proof-state labels that distinguish built contracts from pending hosted, vector, Hermes, and worker connections. The route contract was expanded for the new flow and 11-card architecture rail. Lint and type-check passed; the responsive/accessibility browser recheck could not run because the Playwright Chromium executable is not installed in this environment. No deployment, publication, API/schema change, hosted action, or customer proof is claimed. Future content, stack, stage, or layout changes must update the route contract in `app/e2e/ai-employee-product.spec.ts` with this ledger. |
| `/system` visual operating path | Local code updated; browser recheck pending | On 2026-09-09, the route gained a six-card visual flow for ChatGPT Work → hosted MCP → Supabase/Redis → Hermes on the active Mac → OpenClaw/Codex runtime → result back to ChatGPT. The cards explain Redis as temporary coordination, Upstash Vector as selected searchable memory, and `/system` as an optional dashboard rather than a required chatbot surface. The route contract asserts the six-card lane and key result-back labels. Lint/type/build and browser checks must be recorded before this is treated as presentation proof; Chromium is not installed in the current environment. No deployment or hosted connection is claimed. |
| `/system` simplified, model-agnostic operating explanation | Local code updated; browser recheck pending | On 2026-09-10, repeated plain-language, comparison, execution-loop, coding-lane, and daily-loop sections were consolidated into one six-card operating path: any compatible LLM client → hosted MCP/API → Supabase/Redis → Hermes → worker → result back to the initiating client. The page now states that ChatGPT is the current client, not a permanent dependency, while retaining the technical stack and four proof lanes. Route tests were updated to protect the single canonical flow and its model-agnostic labels. Browser execution remains pending because Playwright Chromium is not installed in this environment. No deployment, hosted connection, or worker execution is claimed. |
| `/system` platform-neutral client and worker-host explanation | Local code updated; browser recheck pending | On 2026-09-10, the operating path was refined to name ChatGPT, Claude, and any compatible LLM as valid clients, and any correctly configured local computer, private server, or cloud machine as a valid Hermes/OpenClaw host. The MacBook Pro and Mac mini remain examples of the current rehearsal plan, not architecture requirements. The technical rail and route contract now protect this distinction. Browser execution remains pending because Playwright Chromium is not installed in this environment. No deployment, hosted connection, or worker execution is claimed. |
| `/system` opening preview and closing benefit comparison | Local code updated; browser recheck pending | On 2026-09-10, the page was structured to preview its purpose at the beginning, explain one plain-English operating path, explain the purpose of each technical layer, and end with one comparison between ordinary LLM chat and NeedThisDone. The comparison explicitly names the benefits of durable Supabase state, Redis coordination, selected vector retrieval, controlled Hermes/OpenClaw workers, and reviewable evidence. Route assertions cover the new comparison headings and benefits. Browser execution remains pending because Playwright Chromium is not installed in this environment. No deployment, hosted connection, or worker execution is claimed. |
| Assistant-first vision and system map | Focused check passed | README and ROADMAP define the authenticated browser control plane, Supabase durable truth, and private outbound Mac runtime. `repository-documentation.test.ts` passed 3 tests on 2026-08-31. No hosted, bridge, or Mac mini activation is claimed; the independent MacBook proof is recorded separately below. |
| Private Upstash Vector memory adapter | Local unit/contract checks passed; live activation pending | On 2026-09-09, the private server-only adapter added namespaced raw-text `upsert-data` and `query-data` support with bounded inputs, metadata/provenance passthrough, disabled/incomplete configuration states, timeout handling, and provider-error redaction. Six focused tests passed; the full application gate passed lint, type-check, 70 unit files/370 tests, 6 accessibility files/60 tests, and production build. The adapter does not restore the retired public chatbot or page indexing. `UPSTASH_VECTOR_REST_URL`, `UPSTASH_VECTOR_REST_TOKEN`, and optional `VECTOR_MEMORY_NAMESPACE` are documented but no live vector index, Vercel configuration, or Mac runtime connection is claimed. |
| MCP vertical-slice diagnostic | Intentionally red; reports current missing connections | On 2026-09-09, the diagnostic was split into a local-first profile and a hosted read-only profile. `npm run test:hermes-mcp:local` runs `verify:database` against real local Supabase before the application/MCP stages and rejects mixed targets; `npm run test:hermes-mcp:hosted` requires a non-local `BASE_URL` and never creates a hosted workflow. The earlier disposable run with dummy non-secret values reported Supabase and Redis unavailable, vector memory `not_configured`, and the default unavailable Hermes dispatcher; it is diagnostic evidence only, not proof of local Supabase. No hosted write, worker claim, provider call, external action, or credential was used. Real local and hosted runs remain required before the control-plane path can pass. |
| OpenRouter provider routing policy | Focused test passed | The server-owned privacy/routing policy merges into request payloads and structured/tool requests force `require_parameters`; no provider request or model activation occurred. |
| Hermes frozen-plan bridge contract | Focused local checks passed | On 2026-09-03, `bridge` `npm test` passed all 16 tests. The bridge accepts only an exact approved Hermes snapshot and exact model, and blocks changed, expired, paid, unapproved, and stopped work before Gateway invocation. The prior `providerInvoked` failure-accounting fix remains covered. This is deterministic local evidence only; no Gateway, provider, hosted Supabase, Vercel deployment, or customer outcome is claimed. |
| Local browser route and Hermes approval contract | Focused checks passed | On 2026-09-03, `npm run test:browser-harness` passed the isolated route boot and `npm run test:hermes-browser` passed an authenticated local-Supabase UI contract: route and cost are visible; approval freezes the plan without dispatching it. The UI test mocks internal plan/run endpoints. No provider, bridge, or Mac worker was started. |
| Hermes durable lifecycle | Local checks passed; hosted promotion pending | Hermes remains an application role over existing `agent_plans`, approval, dispatch, and task records; it adds no API, queue, table, provider, or worker. On 2026-09-04, the disposable local database was rebuilt from current migration files and a `106 → 110 → 111` rehearsal passed. It proved 107–109 absent, 110/111 present, and passed schema lint plus all documented schema, RLS, security, provider-workflow, and Hermes lifecycle checks (including distinct planner and executor identities). Application unit tests passed 62 files/325 tests, bridge tests passed 16 tests, type-check and production build passed. This is local-only evidence; no hosted migration, provider, or Mac worker ran. |
| Subscription-first Mac worker host automation | Local implementation and fail-closed checks passed; real rehearsal pending | On 2026-09-07, `bridge/npm test` passed all 20 tests; the focused signed status route passed 3 tests; Node/shell syntax, lint, type-check, production build, and `git diff --check` passed. The CLI discovers actual Node/OpenClaw paths, renders review-only launchd files, keeps Gateway traffic on loopback, requires exact start confirmation, and supports an explicit disposable-local foreground mode. The current host preflight passed Node 22, OpenClaw `2026.8.1`, the isolated `needthisdone` profile at `openai/gpt-5.6-luna` / `max`, Docker, and the sandbox image, but found no private bridge environment and an OpenClaw profile-cache `EPERM` blocker. No launchd job, bridge, provider, hosted service, or customer action ran. |
| Signed Mac worker status evidence | Local API contract passed; hosted and live evidence pending | `/api/agent-bridge/status` verifies the existing signed bridge purpose, consumes a nonce after schema validation, filters heartbeat/task ownership by owner and worker, and excludes task input/output from the response. The CLI reports launchd state, loopback Gateway state, heartbeat, current task, model, and redacted recent error without printing secrets. The route test passed 3 tests and the bridge client is covered in the 20-test bridge suite. No hosted status request or live bridge heartbeat was made. |
| Independent OpenClaw Luna/max host proof | MacBook passed; two-host acceptance pending | The redacted 2026-09-02 MacBook bundle at `$HOME/Documents/NeedThisDone Backups/2026-09-01-openclaw-luna-max/macbook-8/summary.json` records OpenClaw `2026.8.1`, account-scoped ChatGPT/Codex OAuth, the exact resolved model and redacted quota-window percentages, Luna in the account catalog, exact direct and loopback Gateway responses from `openai/gpt-5.6-luna` at `max`, bounded public-web research with HTTPS citations, zero critical deep-audit findings, no API-key/model fallback, an effective web-only Docker sandbox, and 11 live loopback denials for forbidden tools. Search is pinned to the official key-free DuckDuckGo `2026.8.1` plugin and mDNS is off. The audit’s only warning was non-critical `gateway.probe_failed` (`missing scope: operator.read`) from its separate probe; the authenticated Gateway status check passed. The Mac mini has not run the proof, and this profile is not connected to the NeedThisDone bridge; hosted, customer, and two-host claims remain unavailable. |
| Daily Desk work | Not claimable as retired | Earlier documentation asserted its source, routes, and migration entries were removed. Current `dev` still contains Daily Cockpit and employee-workspace sources and tests, so this reset does not claim retirement or removal. |
| Codex project integration | Focused local checks passed | The relocated lifecycle hooks pass shell and JSON/path checks; tracked Claude configuration and workflows are absent; type-check and `git diff --check` passed on 2026-08-25. `codex doctor` loaded this project configuration but reported an unrelated local-runtime state warning, which is not a product or release claim. |
| Current operating documentation | Focused test passed | `repository-documentation.test.ts` guards the exact 11-file Markdown record, README as the assistant and operating vision, and ROADMAP's link back to it; it passed 3 tests on 2026-08-31. Historical documentation is recoverable in Git; no hosted action occurred. |
| Unreferenced repository artifacts | Local validation passed | The three removed résumé sources were copied to the protected 2026-08-25 pre-doc-cleanup backup and its SHA-256 manifest passed before and after removal. Type-check, lint, five focused public/content tests, production build, `git diff --check`, and final source/reference scans passed; no hosted action occurred. |
| Retired local tooling | Focused local checks passed | The unreferenced site configuration, local design/review scripts, and generated review output are absent. Type-check, `retired-local-tooling.test.ts`, tracked-source scan, and `git diff --check` passed on 2026-08-25; active routes and private-worker tooling were not changed. |
| Retired UI dependencies | Focused local checks passed | Unreferenced DnD, resizable, and ID-generation packages were removed from the application manifest and lockfile. Type-check, lint, `retired-local-tooling.test.ts`, production build, `git diff --check`, and final reference scans passed on 2026-08-25; active routes and private-worker tooling were not changed. |
| Retired local artifacts | Focused local checks passed | The unreferenced color-contrast viewer and component route map are absent and guarded by `retired-local-tooling.test.ts`. The final tracked-source scan retains only the deliberate route-map ignore; type-check, lint, production build, and `git diff --check` passed on 2026-08-25. This is reversible by reviewed Git revert only; no hosted action occurred. |
| Hosted migrations | Hosted application verified; runtime activation remains pending | Versions 107–109 remain intentionally retired local-only history gaps and were not promoted. On 2026-09-19, the reconciled hosted-only lock-down migration was preserved in GitHub, then migrations 110–115 were applied sequentially to hosted Supabase and verified in migration history and object-level checks. Follow-up migration 116 corrected inherited authenticated write/TRUNCATE grants on the Hermes scheduler tables, restoring SELECT-only browser access. No reset, data deletion, worker activation, provider call, external message, publication, or spend occurred. |
| Server-side private route boundary | Focused local checks passed | On 2026-09-06, `/dashboard`, `/employee`, and `/prospecting` were placed behind one server-side Supabase-cookie and database-backed admin-role guard. Anonymous direct local HTTP requests to each route returned `307` to `/login` before workspace rendering; focused guard and route-boundary tests passed (24 tests). The interactive workspaces remain client-side behind server page wrappers. Rollback is a reviewed Git revert on `dev`; no migration, hosted write, deployment, secret, provider, Mac, external-message, publication, or spend action occurred. |
| Deterministic retained browser gate | Local assembly passed | Playwright defaults to one worker and keeps the isolated `.next-playwright` output. On 2026-09-06, provider-free `npm run verify:assembly` passed schema lint, `verify:code` (64 unit files / 330 tests and 6 accessibility files / 60 tests), the serialized 70-test retained public/mobile smoke suite, and authenticated employee, prospecting, daily-cockpit, and employee-workspace contracts. `git diff --check` passed. The dev server emits `MaxListenersExceededWarning` messages during route compilation; owner: repository maintainer, investigate by 2026-09-13. This is local-only evidence, not hosted, provider, customer, or Mac-runtime proof. Rollback is a reviewed Git revert on `dev`; no external action occurred. |
| Hosted deployment, production secrets, bridge Mac activation, approved-route provider activation | Not claimable | Each needs separate owner approval. The browser will show a reviewed free planner model and separately frozen executor `openai/gpt-5.6-luna`; local bridge contracts reject any different executor. The independent MacBook OpenClaw proof above does not activate the NeedThisDone bridge or establish the Mac mini runtime. |
| External messages, publication, spend, customer outcome | Not claimable | No external action is part of this work. |

## Rollback boundary

The subscription-first Mac worker change is reversible by a reviewed Git
revert on `dev`. It adds no database migration and created no private runtime
files or launchd state during validation. A future Mac activation, provider
connection, or hosted promotion remains a separate owner-approved action.

The 2026-09-08 homepage desktop-rail and What We Do intro composition changes
are presentation-only and reversible by a reviewed Git revert on `dev`; they
add no database migration, hosted state, or external action.

The 2026-09-08 public offer-card internal-row alignment is presentation-only
and reversible by a reviewed Git revert on `dev`; it adds no database
migration, hosted state, or external action.

The 2026-09-08 public language clarity audit is reversible by a reviewed Git
revert on `dev`. It changes anonymous copy, report presentation, generated-copy
guards, retained article output, tests, and audit evidence only. It adds no API,
schema, billing, hosted, provider, Mac, publication, or external state.

Local tests, disposable local Supabase, and provider doubles are not hosted or
customer proof. Record a claim here only after its exact validation is run.

## Welcoming public-site review, 2026-09-05

Copy, destinations, metadata, heading order, and reading layout were reviewed
for each route below. “Pass” means the local Chromium layout and main-content
axe check passed at that width, followed by screenshot inspection. It is not
hosted, provider, customer, or conversion evidence. Screenshots are temporary
local artifacts at `/tmp/public-review-<width>-<route>.png`.

| Route | Copy, links, metadata | 375 | 768 | 1280 |
| --- | --- | --- | --- | --- |
| `/` | Possibility-led introduction; linked example previews | Pass | Pass | Pass |
| `/services` | Distinct problems, shared offer facts, specific detail links | Pass | Pass | Pass |
| `/pricing` | Included work precedes centralized prices | Pass | Pass | Pass |
| `/website-fix` | Included work before price; example and snapshot links | Pass | Pass | Pass |
| `/managed-automation` | Included work before proposal price; example and process links | Pass | Pass | Pass |
| `/how-it-works` | Context, clarification, scope, decision, review | Pass | Pass | Pass |
| `/system` | Four-stage system map; route-only CTAs; responsive evidence rails | Pass | Pass | Pass |
| `/work` | Three illustrative anchored scenarios; relevant next links | Pass | Pass | Pass |
| `/about` | Concrete listening, agreement, and review practices | Pass | Pass | Pass |
| `/faq` | Fit, prior attempts, effort, price, next steps; working answer links | Pass | Pass | Pass |
| `/blog` | Three direct article cards; legacy filters show all posts | Pass | Pass | Pass |
| `/blog/ai-context-budget-tips` | One H1/main; Managed Automation handoff | Pass | Pass | Pass |
| `/blog/loading-tricks-feel-instant` | One H1/main; focusable code; Website Fix handoff | Pass | Pass | Pass |
| `/blog/rewriting-copy-plain-language` | One H1/main; Website Fix handoff | Pass | Pass | Pass |
| `/site-analyzer` | Visible labels; useful findings before concise limits | Pass | Pass | Pass |
| `/ada-compliance` | Practical selected checks and next links | Pass | Pass | Pass |
| `/privacy` | Terms preserved; email links; legal anchor offsets | Pass | Pass | Pass |
| `/terms` | Billing preserved; email links; legal anchor offsets | Pass | Pass | Pass |
| `/contact` | Four browsable steps; conversational group context | Pass | Pass | Pass |

The final code gate passed lint, type-check, 63 unit files / 326 tests,
6 accessibility files / 60 tests, and the production build. `git diff --check`
passed. Final gate log: `/tmp/public-final-verified.log`. The successful
responsive matrix and connected-path rerun is `/tmp/public-matrix-final.log`;
alias/FAQ reruns are in `/tmp/public-matrix.log`, and report/404/FAQ wrapping
checks are in `/tmp/public-recovery.log`. Earlier failed runs were retained
for diagnosis and are not described as passes.

The seeded report and 404 recovery passed one-main/one-H1, no-overflow,
recovery-link, and screenshot checks at all three widths. Their screenshots
were reviewed separately; no full-report axe claim is made. FAQ closing-action
wrapping was corrected and rechecked at all three widths.

The retained-core browser suite passed its seeded report, redirect, legal,
and authenticated-boundary checks. The public journey checks passed optional
aliases, intake failure/retry, FAQ interaction, example → offer → intake,
pricing → offer, old blog filters, all three article handoffs, browser Back,
and isolated snapshot validation/rate-limit/error/success responses. The
main-content matrix also checked reduced motion, mobile Escape/focus return,
and keyboard access. Component tests retain the populated five-P review,
mixed hopes/worries, exact answers, edits, confirmation synchronization,
optional selection, legacy contract, and generated-message limits.

Remaining proof and maintenance items (owner: repository maintainer unless
specified):

- Repair the private OpenClaw profile-cache `EPERM` state and configure the
  private bridge environment before claiming subscription-backed bridge
  execution. Owner: private Mac runtime owner; target follow-up 2026-09-14.
  After the read-only rehearsal passes, separately prove the lead → builder →
  independent-reviewer handoff in an isolated worktree. No local or
  deterministic check substitutes for that proof.
- Original MATCH/CRIB definitions and examples were absent from the handoff.
  Owner: project owner, supply source text by 2026-09-06. The internal reference
  records only the supplied application guidance and does not invent expansions.
- Rendered fault injection for `error.tsx` and `global-error.tsx` remains pending
  by 2026-09-06. Their source was reviewed; the root fallback is self-contained.
- Browser dev-server runs emitted Next.js Fast Refresh and listener-count
  warnings during route compilation; production code gates passed. Investigate
  the local harness warnings by 2026-09-06. Reduced-motion informational output
  is expected when explicitly testing that preference.
- The in-app browser was unavailable. Its troubleshooting tool was rejected by
  automatic approval review because of an account usage limit. Separately
  approved local Playwright tests and their screenshot artifacts supplied the
  rendered evidence above; no in-app-browser verification is claimed.

No database/API contract, deployment, hosted migration, provider activation,
external message, or customer result is included in this review.

## 2026-09-10 — MCP account-authentication boundary

The implementation on `codex/mcp-account-auth-rebuild` adds migration
`113_mcp_access_tokens.sql`, server-only token generation/hashing, owner-bound
MCP authentication, redacted account list/create/revoke routes, Account
Settings controls, and explicit owner-context propagation into the Hermes MCP
contract. The disposable local reset applied migration 113; only token hashes
and short prefixes are stored. The raw token is returned only in the creation
response and is not included in subsequent list/revoke responses. Site login
and MCP authorization are separate; Hermes/OpenClaw worker authentication,
Redis coordination, and vector memory are not part of this account boundary.

Validation run:

- `cd app && npm run verify:code` — passed lint, type-check, 74 required unit
  files / 395 tests, 6 accessibility files / 60 tests, and production build.
- `cd app && npm run verify:database` — passed local schema lint and all
  database/RLS/recovery/integration suites, including the new 4-test MCP
  credential RLS proof.
- `cd app && npm run test:hermes-mcp:local` — ran the local database gate and
  retained the redacted Playwright report at
  `app/test-results/hermes-mcp-vertical-slice--5ee1b-mes-→-worker-vertical-slice-mcp-control-plane/hermes-mcp-vertical-slice.json`.
  The diagnostic passed target, application health, and unauthenticated MCP
  rejection, then reported `vector-memory.configuration=not_configured` and
  `mcp.credentials` unavailable; initialization, discovery, and Hermes stages
  remained blocked. This is diagnostic evidence, not a passing end-to-end
  claim.
- `git diff --check` — passed.

Hosted migration 113, hosted secrets, deployment, provider activation, worker
activation, vector runtime, durable MCP-to-Hermes dispatch, external messages,
publication, customer outcomes, and spend remain unverified and unclaimable.
The rollback owner is the repository maintainer through a reviewed forward Git
revert on `dev`; hosted rollback must remain forward-only and separately
approved.


## 2026-10-02 — Public portfolio design refresh

Branch: `feature/public-design-2026-10-02`, based on dev
`3e2ebdc913041f2a9fdc04c9f3d074f4ab300b44`.

The implementation retains the existing brand and provides a clearer developer
introduction, substantive work case studies, actual public-interface captures,
experience context, evidence links, and hiring-friendly contact copy. Shared
styles refine the public navigation, Notes, articles, system explanations,
legal pages, forms, and mobile presentation. The case studies distinguish
available public work from private workflow implementation still awaiting
end-to-end proof; no measured business outcome or private-runtime activation
is claimed.

Validation:

- `npm run verify:code` passed lint, type-check, 77 unit files / 412 tests
  (four existing skips), five accessibility files / 52 tests, and production build.
- Playwright public and public-mobile suites against `next start` passed 67
  tests with five existing device-specific skips. The two seed-dependent report
  scenarios were excluded for each device project; the initial development
  harness could not provide the required local database and later lost its
  server. This is not passing report lifecycle evidence. Owner: site maintainer;
  follow-up: 2026-10-09, using a disposable local Supabase instance.
- Independent rendered geometry checks passed 21 public routes at three widths
  (320px, 390px, 1440px): 63 route-width checks, including image proportions.
- Axe scans passed Home, Work, Capabilities, About, Contact, Notes, Privacy, and
  Terms. Mobile link navigation and Escape-to-close were verified separately.
- Actual public Contact and Notes captures supply the two new WebP images.
- `git diff --check` passed.

The user requested the dated branch and promotion to dev and production with
Vercel preview links. Deployment readiness and branch promotion are pending at
this commit and must be checked against the committed SHA. This change adds no
database migration, provider activation, secret change, external message, or
private-worker activation. Rollback is a new forward Git revert by the repository
maintainer; do not force-push release history.


## 2026-10-02 — Hiring portfolio and working examples

Branch: `feature/hiring-portfolio-2026-10-02`, based on dev
`60ca362e537146a92b702d972fe0606b9081fe12`. Both dev and production were observed
at that prior public-design refresh before this increment.

The active public site now introduces Abe rather than presenting an
agency. Home is a short overview with a working React component. `/examples`
contains a persistent browser task board, an actual stateless Next.js import
validation endpoint, and a reproducible duplicate-detection comparison.
Work documents only NeedThisDone as the inspectable independent project;
Acadio is experience context. About, Approach, Notes, Contact, shared public
navigation, metadata, and social sharing follow the personal identity. The
original system page and canonical operating documents mark the agent
experiment as paused. All portfolio styles stay within the public shell.

Validation:

- The import API contract started red before implementation. Its 10 focused
  tests now pass, including malformed JSON, media type, collection limits,
  actual UTF-8 byte limits without Content-Length, field redaction, and
  duplicate detection after normalization.
- `npm run verify:code` passed lint, type-check, 79 passing required unit files
  (one existing skipped file), 429 passing unit tests (four existing skips),
  five accessibility files / 52 tests, and production build. The final lint
  and production build passed after the source-link/FAQ-label adjustments;
  the build includes its own TypeScript check. The final documentation
  contracts passed separately (16 tests).
- Production Playwright public/public-mobile coverage passed 78 checks with
  six intended device-specific skips, including a focused two-device FAQ
  recheck after centralizing its closing contact label. The examples' browser
  tests cover persistence and corrupt-data recovery, the real API, invalid and
  duplicate rows, JSON download, network failure/retry, and keyboard selection.
- Two seed-dependent report scenarios were excluded for both browser projects.
  This does not prove the report lifecycle or hosted database behavior. Owner:
  site maintainer; follow-up: 2026-10-09 with disposable local Supabase.
- Independent geometry checks passed 22 routes at 320px, 390px, and 1440px
  (66 route-width checks). Complete rendered axe scans passed Home, Examples,
  Work, About, Approach, Contact, Notes, and the paused System background.
- The Work image is an actual capture of the portfolio examples interface.
  Social sharing uses the new personal portfolio SVG/PNG.
- `git diff --check` passed. The browser helper daemon was unavailable in this
  environment, so direct Playwright/Chromium supplied the rendered evidence.

The owner requested a dated branch, Vercel links, and dev/production promotion.
Publication must be checked through GitHub ref/status and Vercel READY metadata
for the committed SHA, sequentially for the dated branch, dev, and production.
Code evidence here does not claim a live worker, provider, hosted database,
paid delivery, client outcome, or agent-service usefulness. This increment
adds no migration, secret, worker host, provider activation, or paid runtime.
The existing engagement storage contract is preserved; Examples uses the
existing work/proof event category. Rollback is a new reviewed forward Git
revert by the repository maintainer; do not force-push release history.
