import { ownerExpensePreviewOwner } from '@/lib/owner-expense-preview';
import Link from 'next/link';
import OperationalCustomerIntakeNoticeStatus from '@/components/dashboard/OperationalCustomerIntakeNoticeStatus';
import OperationalOwnerIntakeAlertStatus from '@/components/dashboard/OperationalOwnerIntakeAlertStatus';
import OperationalLifecycleEmailPanel from '@/components/dashboard/OperationalLifecycleEmailPanel';
import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { z } from 'zod';
import { operationalOwnerInboxSettings } from '@/lib/owner-visit-request-queue';
import { requireOperator } from '@/lib/operator-access';
import { getSupabaseAdmin } from '@/lib/supabase';
import { TIMEOUT_LIMITS, withTimeout } from '@/lib/api-timeout';
import { readOperationalVisitHelperPreference } from '@/lib/operational-visit-helper-preference';
import { operationalVisitMode } from '@/lib/operational-visit-access';
import { isOperationalVisitContactEnabled, operationalVisitTextConsentVersion } from '@/lib/operational-visit-contact-settings';
import { operationalVisitBookingSettings, readOperationalBookingAlternate, readOperationalBookingContext, readOperationalProposal } from '@/lib/operational-visit-booking';
import { protectedVisitNoticeAtRevision } from '@/lib/protected-visit-notice-intents';
import { visitPreferredClockTime } from '@/lib/visit-request';
import { workflowSchema } from '@/lib/visit-workflow';
import { formatVisitStart } from '@/lib/visit-scheduling';
import { operationalChangeRow, operationalVisitChangeSettings, readOperationalChange, readOperationalReplacement, readOperationalReschedulePreference } from '@/lib/operational-visit-change';
import OperationalVisitOwnerChange from '@/components/dashboard/OperationalVisitOwnerChange';
import { projectOwnerOperationalVisitHistory } from '@/lib/owner-operational-visit-history';
import { protectedVisitHistoryLabels } from '@/lib/protected-visit-history';
import { operationalOwnerClockSettings } from '@/lib/operational-visit-clock';
import OperationalGuestLinkRevocation from '@/components/dashboard/OperationalGuestLinkRevocation';
import { operationalGuestLinkRevocationSettings, readOwnerGuestLinkRevocation } from '@/lib/owner-operational-guest-link-revocation';
import OperationalVisitDecline from '@/components/dashboard/OperationalVisitDecline';
import OperationalVisitProposal from '@/components/dashboard/OperationalVisitProposal';
import { normalizeOperationalReceiptRow } from '@/lib/operational-visit-receipt';
import { ordinaryVisitPaymentReview } from '@/lib/ordinary-visit-payment-approval';
import { readOrdinaryLiveHoldPaidCheckout } from '@/lib/ordinary-stripe-live-booking-hold';
import { readOrdinaryPaidCheckoutScope, readSavedOrdinaryPaidCheckout } from '@/lib/ordinary-paid-checkout-evidence';
import { formatVisitPrice } from '@/lib/visit-pricing';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Private visit proposal', robots: { index: false, follow: false }, referrer: 'no-referrer' };

const savedOwnerContact = z.object({
  serviceAddress: z.string().trim().min(3).max(200),
  phone: z.string().trim().max(30).regex(/^[0-9+() .-]*$/).nullish(),
  smsConsent: z.boolean().optional(),
  smsConsentVersion: z.string().nullish(),
});

export default async function OperationalVisitProposalPage({ params }: { params: Promise<{ reference: string }> }) {
  const bookingSettings = operationalVisitBookingSettings();
  const changeSettings = operationalVisitChangeSettings();
  const inboxOnly = !bookingSettings && !changeSettings;
  const settings = bookingSettings ?? changeSettings ?? operationalOwnerInboxSettings();
  if (!settings) notFound();
  const owner = await requireOperator();
  if (owner.id !== settings.ownerId) notFound();
  const ref = z.uuid().safeParse((await params).reference);
  if (!ref.success) notFound();
  const row = await withTimeout(Promise.resolve(getSupabaseAdmin().from('projects')
    .select('id,user_id,email,updated_at,intake_context,visit_scheduled_start,visit_scheduled_end,visit_change_request')
    .eq('id', ref.data).eq('service', 'visit-request').eq('status', 'submitted')
    .eq('intake_context->>requestMode', operationalVisitMode).maybeSingle()),
  TIMEOUT_LIMITS.DATABASE, 'Read private visit proposal').catch(() => null);
  if (!row || row.error) return <main id="main-content" className="pf-wrap pf-feature-section"><h1>Visit proposal</h1><p role="alert">Could not load this request.</p></main>;
  if (!row.data || row.data.id !== ref.data) notFound();
  const data = row.data;
  const context = readOperationalBookingContext(data.intake_context);
  const guestLinks = operationalGuestLinkRevocationSettings()?.ownerId === owner.id
    ? readOwnerGuestLinkRevocation(data, ref.data, owner.id) : null;
  const helper = readOperationalVisitHelperPreference(data.intake_context);
  const parsedContact = isOperationalVisitContactEnabled() ? savedOwnerContact.safeParse(data.intake_context) : null;
  const contact = parsedContact?.success ? parsedContact.data : null;
  const allowedToText = contact?.smsConsent === true && contact.smsConsentVersion === operationalVisitTextConsentVersion
    && (contact.phone?.replace(/\D/g, '').length ?? 0) >= 10;
  const workflow = workflowSchema.safeParse(data.intake_context?.workflow);
  const declined = workflow.success && workflow.data.state === 'declined'
    && protectedVisitNoticeAtRevision(data.intake_context, workflow.data.revision)?.event === 'declined';
  // Intake-only access must not open other lifecycle rows or enable actions.
  if (inboxOnly && !context && !declined) notFound();
  const canDecline = bookingSettings && context && data.visit_scheduled_start === null
    && data.visit_scheduled_end === null && data.visit_change_request === null
    && context.operationalHostedCardTestFixture !== true && context.operationalOrdinaryCardTestEligible !== true;
  const canceled = workflow.success && workflow.data.state === 'canceled'
    && protectedVisitNoticeAtRevision(data.intake_context, workflow.data.revision)?.event === 'canceled';
  const proposal = context ? readOperationalProposal(context, Date.now()) : null;
  const linked = z.uuid().safeParse(data.user_id).success && data.user_id !== settings.ownerId;
  const alternate = bookingSettings && context && linked ? readOperationalBookingAlternate(context) : null;
  const changeRow = changeSettings && linked ? operationalChangeRow.safeParse(data) : null;
  const now = Date.now();
  const history = projectOwnerOperationalVisitHistory(data, owner.id, now);
  const rawTravelReceipt = canceled && linked ? normalizeOperationalReceiptRow(data, owner.id, now, true) : null;
  const travelReceipt = rawTravelReceipt?.releasedSlot ? rawTravelReceipt.row : null;
  const travelReview = travelReceipt && ordinaryVisitPaymentReview(travelReceipt, owner.id, now)?.view;
  const baseCheckout = travelReceipt && readOrdinaryPaidCheckoutScope(travelReceipt, owner.id, now);
  const verifiedTravel = Boolean(travelReceipt && (readOrdinaryLiveHoldPaidCheckout(travelReceipt, owner.id, settings.origin, now)
    || (baseCheckout && readSavedOrdinaryPaidCheckout(baseCheckout, now))));
  const showClock = operationalOwnerClockSettings()?.ownerId === owner.id
    && linked && workflow.success && ['accepted', 'card_ready', 'in_progress', 'completed'].includes(workflow.data.state)
    && data.visit_scheduled_start !== null && data.visit_change_request === null;
  const change = changeRow?.success ? readOperationalChange(changeRow.data, now) : null;
  const replacement = change ? readOperationalReplacement(change, now) : null;
  return <main id="main-content" className="pf-wrap pf-feature-section">
    <Link className="pf-text-link" href="/admin/operations/visit-requests?queue=operational">Back to online requests</Link>
    <h1>{declined ? "Request declined" : canceled ? "Visit canceled" : change ? "Manage visit"
      : workflow.success && workflow.data.state === 'completed' ? "Completed visit" : showClock ? "Booked visit"
        : inboxOnly ? "Visit request" : "Visit proposal"}</h1>
    <label className="block">Job reference
      <input className="block w-full max-w-md" readOnly value={ref.data} />
    </label>
    {ownerExpensePreviewOwner() === owner.id && <p>
      <Link className="pf-text-link" href={'/admin/operations/expenses?job=' + ref.data} prefetch={false}>
        Open receipt preview for this job
      </Link>
    </p>}
    {showClock && <p><Link className="pf-text-link" href={'/admin/operations/clock/' + ref.data}>Open timer and checkout</Link></p>}
    {context && <p className="whitespace-pre-wrap break-words">{context.goals}</p>}
    {helper && <p>Preferred helper: <strong>{helper}</strong>. Preference only; no helper assigned.</p>}
    {contact && <section aria-label="Private visit contact">
      <h2>Visit contact</h2>
      <dl>
        <dt>Service address</dt><dd className="whitespace-pre-wrap break-words">{contact.serviceAddress}</dd>
        {contact.phone && <><dt>Phone</dt><dd>{contact.phone}</dd>
          <dt>Permission to text</dt><dd>{allowedToText ? 'Yes' : 'Not given'}. The app does not send texts.</dd></>}
      </dl>
    </section>}
    {alternate && <p>The customer requested another time. Their preference is filled in below. No time is reserved.</p>}
    {proposal && <p>Current proposal: {formatVisitStart(proposal.offer.startsAt)}. Not reserved.</p>}
    {canceled && <p>The reserved time was released. Canceling did not send an email or collect payment.</p>}
    {travelReview?.travelCancellation && <p>Travel only: {travelReview.travelMinutes} min · {formatVisitPrice(travelReview.travelCents)}.
      {' '}{verifiedTravel ? 'Exact travel payment verified.' : 'Payment has not been verified.'} No work or tip is included.</p>}
    {declined && <p>This request was closed without a reservation, email, or payment.</p>}
    {inboxOnly && !declined && <p>Request received. This is not a confirmed appointment.</p>}
    {!canceled && bookingSettings && context && linked && data.visit_scheduled_start === null && data.visit_scheduled_end === null && data.visit_change_request === null
      ? <OperationalVisitProposal key={context.workflow.revision} reference={ref.data} revision={context.workflow.revision} estimatedWork={context.estimatedMinutes}
        preferredTime={alternate?.time ?? visitPreferredClockTime.safeParse(context.preferredTime).data}
        preferredDate={alternate?.date ?? (typeof context.preferredDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(context.preferredDate) ? context.preferredDate : undefined)} />
      : !inboxOnly && !change && !canceled && !declined && <p>{!linked ? 'The customer must link this visit to a verified account before you can propose a time.' : 'This request is not open for a new proposal.'}</p>}
    {canDecline && <OperationalVisitDecline key={context.workflow.revision} reference={ref.data} revision={context.workflow.revision} />}
    {guestLinks && <OperationalGuestLinkRevocation key={guestLinks.snapshot} reference={ref.data} snapshot={guestLinks.snapshot} />}
    {history.length > 0 && <section aria-labelledby="visit-history-heading" className="calmer-request-panel">
      <h2 id="visit-history-heading">Visit history</h2>
      <ul>{history.map((event, index) =>
        <li key={event.kind + event.at + index}>{protectedVisitHistoryLabels[event.kind]} · {formatVisitStart(event.at)} (Eastern)</li>)}</ul>
    </section>}
    {change && <OperationalVisitOwnerChange key={change.workflow.revision}
      reference={ref.data} revision={change.workflow.revision} startsAt={change.current.start}
      estimatedWork={change.context.estimatedMinutes}
      pending={change.pending ? { id: change.pending.id, kind: change.pending.kind } : null}
      preferred={readOperationalReschedulePreference(change) ?? undefined}
      replacementStartsAt={replacement?.suggestion.start} />}
    <OperationalOwnerIntakeAlertStatus ownerId={owner.id} reference={ref.data} savedContext={data.intake_context} />
    <OperationalCustomerIntakeNoticeStatus ownerId={owner.id} reference={ref.data} email={data.email}
      savedContext={data.intake_context} isUnlinked={!declined && data.user_id === null} />
    <OperationalLifecycleEmailPanel reference={ref.data} owner={owner.id} section="booking" />
  </main>;
}
