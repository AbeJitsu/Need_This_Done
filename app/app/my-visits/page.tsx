import { localOperationalClockNoticeSettings } from '@/lib/operational-visit-clock';
import { localOperationalVisitTestPaymentConsentSettings } from '@/lib/operational-visit-test-payment-consent';
import { hostedStripeTestPreBookingCardSettings, localStripeTestPreBookingCardSettings } from '@/lib/operational-pre-booking-stripe-test';
import { localPreBookingCardSettings } from '@/lib/operational-booking-card-gate';
import OperationalVisitReceipt from '@/components/public/OperationalVisitReceipt';
import { stripeTestHoldReceiptSettings } from '@/lib/operational-stripe-test-hold-receipt';
import { verifiedOperationalVisitEmail } from '@/lib/operational-visit-access';
import OperationalCustomerVisits from '@/components/public/OperationalCustomerVisits';
import { operationalVisitBookingSettings } from '@/lib/operational-visit-booking';
import TestMeteredSummary from '@/components/public/TestMeteredSummary';
import { isMeteredVisitRecord } from '@/lib/visit-pricing';
import type { Metadata } from 'next';
import Link from 'next/link';
import { headers } from 'next/headers';
import { ordinaryStripeTestCardSetupSettings } from '@/lib/ordinary-stripe-test-card-setup';
import { redirect } from 'next/navigation';
import { verifyAuth } from '@/lib/api-auth';
import { getSupabaseAdmin } from '@/lib/supabase';
import { visitBillingConsentTestEnabled, visitChangeRequestTestEnabled, visitMeteredConsentTestEnabled, visitRequestTestEnabled, visitStatusRenewalTestEnabled } from '@/lib/visit-request-test-mode';
import { formatVisitStart } from '@/lib/visit-scheduling';
import { matchingTestMeteredConsent, matchingTestVisitConsent, readTestMeteredOffer, readTestVisitCustomerMeter, testVisitBillingOffer } from '@/lib/visit-billing-consent';
import RenewVisitStatusLink from '@/components/public/RenewVisitStatusLink';
import { activeVisitTracking, verifiedVisitTrackingEmail } from '@/lib/visit-tracking';
import VisitSandboxCardSetup from '@/components/public/VisitSandboxCardSetup';
import { matchVisitSandboxConsent, readVisitSandboxFixture } from '@/lib/visit-sandbox-scope';
import VisitBillingConsent from '@/components/public/VisitBillingConsent';
import { readTestMeteredCheckout, readTestVisitReceipt } from '@/lib/visit-test-receipt';
import RespondToVisitTime from '@/components/public/RespondToVisitTime';
import { readTimeSuggestion } from '@/lib/visit-time-suggestion';
import RequestVisitChange from '@/components/public/RequestVisitChange';
import { canRequestVisitChange, readPendingVisitChange } from '@/lib/visit-change-request';
import { parseVisitReceiptReference } from '@/lib/visit-receipt-link';
import { visitPanelId } from '@/lib/visit-link';
import VisitFeedback from '@/components/public/VisitFeedback';
import { readVisitRating } from '@/lib/visit-feedback';
import { visitCustomerMeterLabels, visitCustomerMeterStatus } from '@/lib/visit-meter';
import { workflowSchema } from '@/lib/visit-workflow';
import { existingVisitRehearsalConfigIssues } from '@/lib/existing-visit-rehearsal-profile.mjs';
import ProtectedVisitPayment from '@/components/public/ProtectedVisitPayment';
import { readProtectedCustomerPayment } from '@/lib/existing-visit-rehearsal-payment-read';
import { existingVisitRehearsalMode } from '@/lib/existing-visit-rehearsal-guard.mjs';
import ProtectedVisitQuote from '@/components/public/ProtectedVisitQuote';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'My appointments', robots: { index: false, follow: false }, referrer: 'no-referrer' };
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

type Query = Record<string, string | string[] | undefined>;

export default async function MyVisitsPage({ searchParams }: { searchParams: Promise<Query> }) {
  const query = await searchParams;
  const { receipt, visit } = query;
  if (receipt !== undefined && process.env.CALMER_ORDINARY_STRIPE_TEST_BOOKING_HOLD_RECEIPT_ENABLED === 'true') {
    const hold = stripeTestHoldReceiptSettings();
    if (hold && Object.keys(query).length === 1 && parseVisitReceiptReference(receipt) === hold.visitId
      && (await headers()).get('host') === new URL(hold.origin).host) {
      const auth = await verifyAuth();
      if (auth.error) redirect('/login?next=' + encodeURIComponent('/my-visits?receipt=' + hold.visitId));
      if (auth.user.id === hold.userId && verifiedOperationalVisitEmail(auth.user)) {
        return <main id="main-content" className="pf-wrap pf-feature-section">
          <h1>Private test visit summary</h1><OperationalVisitReceipt reference={hold.visitId} testHoldPreview />
        </main>;
      }
    }
    return <main id="main-content" className="pf-wrap pf-feature-section">
      <h1>Visit summary</h1><p>This preview link isn’t available.</p>
    </main>;
  }
  if (process.env.CALMER_ORDINARY_STRIPE_TEST_CARD_SETUP_ENABLED === 'true') {
    const ordinary = ordinaryStripeTestCardSetupSettings();
    if (!ordinary || Object.keys(query).length !== 0
      || (await headers()).get('host') !== new URL(ordinary.origin).host) {
      return <main id="main-content" className="pf-wrap pf-feature-section">
        <h1>Private test card setup</h1><p>This preview link isn’t available.</p>
      </main>;
    }
    return <OperationalCustomerVisits ownerId={ordinary.ownerId} ordinaryCardTest />;
  }
  const hostedCard = hostedStripeTestPreBookingCardSettings();
  if (hostedCard || process.env.CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_ENABLED === 'true') {
    const receiptEnabled = process.env.CALMER_OPERATIONAL_VISIT_RECEIPT_ENABLED === 'true'
      && process.env.CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_RECEIPT_ENABLED === 'true';
    const receiptFollowupEnabled = receiptEnabled
      && process.env.CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_RECEIPT_FOLLOWUP_ENABLED === 'true';
    const receiptReference = receiptEnabled && Object.keys(query).length === 1
      ? parseVisitReceiptReference(receipt) : null;
    if (!hostedCard || (Object.keys(query).length !== 0 && receiptReference !== hostedCard.visitId)) {
      return <main id="main-content" className="pf-wrap pf-feature-section">
        <h1>Stripe card setup preview</h1><p>This preview link isn’t available.</p>
      </main>;
    }
    return <OperationalCustomerVisits ownerId={hostedCard.ownerId}
      receiptReference={receiptReference ?? undefined}
      hostedCardFixture={{ reference: hostedCard.visitId, userId: hostedCard.userId, ...(receiptEnabled ? { receiptEnabled } : {}),
        ...(receiptFollowupEnabled ? { receiptFollowupEnabled } : {}) }} />;
  }
  const localNotice = localOperationalClockNoticeSettings();
  if (localNotice && (visit !== undefined || receipt !== undefined)) {
    const view = receipt === undefined ? 'visit' : 'receipt';
    const reference = parseVisitReceiptReference(query[view]);
    if (Object.keys(query).length === 1 && reference === localNotice.visitId
      && (view !== 'receipt' || process.env.CALMER_OPERATIONAL_VISIT_RECEIPT_ENABLED === 'true')) {
      return <OperationalCustomerVisits ownerId={localNotice.ownerId}
        noticeFixture={{ reference, userId: localNotice.userId, view }} />;
    }
    return <main id="main-content" className="pf-wrap pf-feature-section">
      <h1>{view === 'receipt' ? 'Visit summary' : 'Visit status'}</h1>
      <p>This fictional visit link isn’t available.</p>
    </main>;
  }
  if (visit !== undefined) {
    const reference = Object.keys(query).length === 1 ? parseVisitReceiptReference(visit) : null;
    const booking = reference ? operationalVisitBookingSettings() : null;
    if (reference && booking) return <OperationalCustomerVisits ownerId={booking.ownerId} visitReference={reference} />;
    return <main id="main-content" className="pf-wrap pf-feature-section">
      <h1>Visit status</h1><p>This appointment link isn’t available.</p><Link href="/my-visits">See all appointments</Link>
    </main>;
  }
  if (receipt !== undefined) {
    const reference = parseVisitReceiptReference(receipt);
    const booking = operationalVisitBookingSettings();
    if (reference && booking && process.env.CALMER_OPERATIONAL_VISIT_RECEIPT_ENABLED === 'true') {
      return <OperationalCustomerVisits ownerId={booking.ownerId} receiptReference={reference} />;
    }
    return <main id="main-content" className="pf-wrap pf-feature-section">
      <h1>Visit summary</h1><p>This visit summary isn’t available.</p><Link href="/my-visits">See all appointments</Link>
    </main>;
  }
  const stripeFixture = localStripeTestPreBookingCardSettings();
  const localCard = stripeFixture ?? localPreBookingCardSettings();
  if (localCard) {
    const auth = await verifyAuth();
    if (auth.error) redirect('/login?next=/my-visits');
    if (auth.user.id === localCard.userId) return <OperationalCustomerVisits ownerId={localCard.ownerId}
      fixture={{ reference: localCard.visitId, userId: localCard.userId,
        ...(stripeFixture && localOperationalVisitTestPaymentConsentSettings() ? { testCheckout: true } : {}),
      }} />;
  }
  if (process.env.CALMER_EXISTING_REHEARSAL_READ_ENABLED === 'true'
    && existingVisitRehearsalConfigIssues(process.env).length === 0) {
    const rehearsalAuth = await verifyAuth();
    if (rehearsalAuth.error) redirect('/login?next=/my-visits');
    const rehearsalReference = process.env.CALMER_EXISTING_REHEARSAL_VISIT_ID;
    if (rehearsalReference && rehearsalAuth.user.id === process.env.CALMER_EXISTING_REHEARSAL_CUSTOMER_ID) {
      return <main id="main-content" className="pf-wrap pf-feature-section"><h1>My appointments</h1>
        <div id={visitPanelId(rehearsalReference)} className="scroll-mt-28">
          <ProtectedVisitQuote decisionsEnabled={process.env.CALMER_EXISTING_REHEARSAL_WRITE_ENABLED === 'true'}
            workExtensionEnabled={process.env.CALMER_EXISTING_REHEARSAL_WORK_EXTENSION_ENABLED === 'true'} />
        </div>
      </main>;
    }
  }
  const operational = operationalVisitBookingSettings();
  if (operational) return <OperationalCustomerVisits ownerId={operational.ownerId} />;
  if (!visitRequestTestEnabled()) return <main id="main-content" className="pf-wrap pf-feature-section"><h1>My appointments</h1><p>Customer appointments are not open yet.</p></main>;
  const auth = await verifyAuth();
  if (auth.error) redirect('/login?next=/my-visits');
  // Existing projects remain operator-only at RLS. Narrow server projection;
  // explicitly bound user UUID only, never infer ownership from email.
  const rows = await getSupabaseAdmin().from('projects').select('id,email,intake_context,visit_scheduled_start,visit_scheduled_end,visit_change_request').eq('service', 'visit-request').eq('user_id', auth.user.id).limit(100);
  const showTestBilling = visitBillingConsentTestEnabled();
  const showMeteredBilling = visitMeteredConsentTestEnabled();
  const sandboxFixture = readVisitSandboxFixture();
  const user = auth.user;
  const verifiedEmail = verifiedVisitTrackingEmail(user);
  const renewalEmail = visitStatusRenewalTestEnabled() ? verifiedEmail : null;
  const visits = (await Promise.all((rows.data || []).map(async row => {
    const c = row.intake_context;
    const w = workflowSchema.safeParse(c?.workflow);
    if (c?.kind !== 'visit_request' || !w.success) return null;
    const metered = isMeteredVisitRecord(c);
    const bookedByCustomer = typeof c.customerBookedSuggestionId === 'string';
    const meteredOffer = showMeteredBilling && verifiedEmail?.endsWith('.invalid') && row.email === verifiedEmail && w.data.state === 'accepted'
      ? readTestMeteredOffer(c, row.visit_scheduled_start, row.visit_scheduled_end) : null;
    const agreement = meteredOffer ? matchingTestMeteredConsent(c.meteredBillingConsentHistory, user.id, meteredOffer) : undefined;
    const meter = readTestVisitCustomerMeter(c, user.id, meteredOffer, Date.now());
    const meterStatus = visitCustomerMeterStatus(meter);
    const meteredCheckout = agreement ? readTestMeteredCheckout(c.meteredCheckoutPreview, agreement, meter) : null;
    const offer = showTestBilling && !bookedByCustomer && ['accepted', 'card_ready'].includes(w.data.state)
      ? testVisitBillingOffer(c, row.visit_scheduled_start, row.visit_scheduled_end) : null;
    const customerPayment = meteredCheckout && showMeteredBilling
      && c.requestMode === existingVisitRehearsalMode && verifiedEmail?.endsWith('.invalid') && row.email === verifiedEmail
      ? await readProtectedCustomerPayment({
        id: row.id, user_id: user.id, state: w.data.state, revision: w.data.revision,
        bookedSuggestionId: c.customerBookedSuggestionId, goal: c.goals, offer: c.meteredBillingOffer,
        approvalRevision: c.billingApprovalRevision, consentHistory: c.meteredBillingConsentHistory,
        clock: c.meteredVisitClock, scheduledStart: row.visit_scheduled_start, scheduledEnd: row.visit_scheduled_end,
        checkout: c.meteredCheckoutPreview, checkoutHandoff: c.protectedCheckoutHandoff,
      }, Date.now()) : null;
    return { id: row.id, customerPayment, goals: String(c.goals), estimate: metered || bookedByCustomer ? null : Number(c.estimatedLaborCents), state: w.data.state,
      bookedByCustomer, metered, meteredOffer, meterStatus, meteredCheckout, meteredRecorded: Boolean(agreement),
      suggestion: visitChangeRequestTestEnabled() && verifiedEmail !== null && verifiedEmail === row.email
        && w.data.state === 'under_review' ? readTimeSuggestion(c.timeSuggestion) : null,
      scheduledStart: row.visit_scheduled_start,
      canRequestChange: visitChangeRequestTestEnabled() && verifiedEmail !== null && verifiedEmail === row.email
        && c.billingArrivalClaim === undefined && canRequestVisitChange(w.data.state, row.visit_scheduled_start),
      pendingChange: readPendingVisitChange(row.visit_change_request)?.kind ?? null,
      sandboxSetup: sandboxFixture ? Boolean(matchVisitSandboxConsent(sandboxFixture, user, row)) : false,
      canRenewStatus: renewalEmail !== null && row.email === renewalEmail
        && c.billingArrivalClaim === undefined && !activeVisitTracking(c.tracking),
      feedbackAllowed: showTestBilling && verifiedEmail !== null && verifiedEmail === row.email,
      feedback: readVisitRating(c.visitFeedback),
      receipt: showTestBilling || (verifiedEmail !== null && verifiedEmail === row.email && typeof c.billingSandboxAgreement === 'string')
        ? readTestVisitReceipt(c.testReceipt, w.data) : null,
      consent: offer ? { approvalRevision: offer.approvalRevision, maximumLaborCents: offer.maximumLaborCents,
        recorded: Boolean(matchingTestVisitConsent(c.billingConsentHistory, user.id, offer)) } : null,
    };
  }))).filter(visit => visit !== null);
  return <main id="main-content" className="pf-wrap pf-feature-section"><h1>My appointments</h1><p>Local test only. Only visits linked to this account appear here.</p>{rows.error ? <p role="alert">Appointments could not be loaded.</p> : visits.length ? visits.map(v => <article key={v.id} id={visitPanelId(v.id)}><h2>{v.goals}</h2><p>Status: {v.meterStatus ? visitCustomerMeterLabels[v.meterStatus] : v.metered && !v.bookedByCustomer && v.state === 'accepted' && !v.meteredRecorded ? 'Awaiting agreement' : v.state.replace(/_/g, ' ')}.{v.estimate !== null && <> Estimated labor: {usd.format(v.estimate / 100)}</>}</p>
    {v.scheduledStart && <p>{v.metered && !v.bookedByCustomer && !v.meteredRecorded ? 'Proposed' : 'Confirmed'} start (test): {formatVisitStart(v.scheduledStart)}</p>}
    {v.meteredOffer && <VisitBillingConsent key={v.meteredOffer.approvalRevision} reference={v.id}
      approvalRevision={v.meteredOffer.approvalRevision} meteredOffer={v.meteredOffer} recorded={v.meteredRecorded} />}
    {v.consent && (v.consent.recorded
      ? <p role="status">Test payment consent saved. No card or payment was collected.</p>
      : <VisitBillingConsent key={v.consent.approvalRevision} reference={v.id} approvalRevision={v.consent.approvalRevision} maximumLaborCents={v.consent.maximumLaborCents} />)}
    {v.sandboxSetup && <VisitSandboxCardSetup />}
    {v.suggestion && Date.parse(v.suggestion.start) > Date.now() && <RespondToVisitTime key={v.suggestion.id} reference={v.id}
      id={v.suggestion.id} start={v.suggestion.start} initialReply={v.suggestion.reply} priceEstimate={v.suggestion.priceEstimate} />}
    {v.canRequestChange && v.scheduledStart && <RequestVisitChange key={v.scheduledStart} reference={v.id} scheduledStart={v.scheduledStart} initialPending={v.pendingChange} />}
    {v.canRenewStatus && <RenewVisitStatusLink reference={v.id} />}
    {v.meteredCheckout && <TestMeteredSummary id={'checkout-heading-' + v.id} details={v.meteredCheckout}>
      {v.feedbackAllowed && v.meteredCheckout.outcome !== 'no_answer' && <VisitFeedback reference={v.id} initialRating={v.feedback} laborCents={v.meteredCheckout.onSiteCents} />}
    </TestMeteredSummary>}
    {v.customerPayment && <ProtectedVisitPayment status={v.customerPayment} />}
    {v.receipt && (
      <section id={'receipt-' + v.id} aria-labelledby={'receipt-heading-' + v.id} className="my-4">
        <h3 id={'receipt-heading-' + v.id}>Test receipt</h3>
        <p>Simulation only. No real payment was made.</p>
        <dl>
          <div><dt>Billable minutes</dt><dd>{v.receipt.billableMinutes}</dd></div>
          <div><dt>Total labor</dt><dd>{usd.format(v.receipt.laborCents / 100)}</dd></div>
          <div><dt>Arrival payment credited</dt><dd>{usd.format(v.receipt.arrivalCents / 100)}</dd></div>
          <div><dt>Checkout payment</dt><dd>{usd.format(v.receipt.finalCents / 100)}</dd></div>
        </dl>
      {v.feedbackAllowed && <VisitFeedback reference={v.id} initialRating={v.feedback} laborCents={v.receipt.laborCents} />}
      </section>
    )}
    </article>) : <p>No visits have been linked to this account.</p>}<Link href="/booking">Request another visit</Link></main>;
}
