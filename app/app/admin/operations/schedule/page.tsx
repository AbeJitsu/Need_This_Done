import { readOwnerOperationalChangeQueue } from '@/lib/owner-operational-change-queue';
import { operationalVisitBookingSettings } from '@/lib/operational-visit-booking';
import { operationalVisitChangeSettings } from '@/lib/operational-visit-change';
import Link from 'next/link';
import { operationalOwnerInboxSettings } from '@/lib/owner-visit-request-queue';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { operationalOwnerClockSettings } from '@/lib/operational-visit-clock';
import { operationalVisitMode } from '@/lib/operational-visit-access';
import { requireOperator } from '@/lib/operator-access';
import { visitRequestPilotSettings } from '@/lib/visit-request-pilot';
import { getSupabaseAdmin } from '@/lib/supabase';
import { summarizeOwnerVisitCheckouts } from '@/lib/owner-visit-checkout-summary';
import { operationalOwnerCheckoutSettings, summarizeOwnerOperationalCheckouts } from '@/lib/owner-operational-checkout-summary';
import OwnerVisitDeliveryReadiness from '@/components/dashboard/OwnerVisitDeliveryReadiness';
import { formatVisitPrice } from '@/lib/visit-pricing';
import { TIMEOUT_LIMITS, withTimeout } from '@/lib/api-timeout';
import {
  easternDayBounds, easternVisitDate, formatVisitStart, MAX_BOOKED_MINUTES_PER_DAY, MAX_VISITS_PER_DAY, VISIT_BREAK_MINUTES,
} from '@/lib/visit-scheduling';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Private visit schedule', robots: { index: false, follow: false } };

async function daySchedule(bounds: { start: string; end: string }, checkoutScope: { ownerId: string; origin: string } | null) {
  try {
    const fields = 'id,visit_scheduled_start,visit_scheduled_end,user_id,request_mode:intake_context->>requestMode,kind:intake_context->>kind,goals:intake_context->>goals,approval_revision:intake_context->billingApprovalRevision,offer:intake_context->meteredBillingOffer,booking_id:intake_context->>customerBookedSuggestionId,suggestion:intake_context->timeSuggestion,consent_history:intake_context->meteredBillingConsentHistory,clock:intake_context->meteredVisitClock,checkout:intake_context->meteredCheckoutPreview,handoff:intake_context->protectedCheckoutHandoff,workflow_revision:intake_context->workflow->revision,visit_change_request,workflow:intake_context->workflow,workflow_state:intake_context->workflow->>state,operational_clock:intake_context->operationalVisitClock,payment_mode:intake_context->>operationalBookingPaymentMode,test_card_fixture:intake_context->operationalOrdinaryCardTestEligible,hosted_card_fixture:intake_context->operationalHostedCardTestFixture' as const;
    const projects = getSupabaseAdmin().from('projects');
    const select = checkoutScope ? projects.select(`${fields},email,updated_at,intake_context` as const) : projects.select(fields);
    const rows = await withTimeout(Promise.resolve(select
      .eq('service', 'visit-request')
      .gte('visit_scheduled_start', bounds.start).lt('visit_scheduled_start', bounds.end)
      .order('visit_scheduled_start').limit(MAX_VISITS_PER_DAY + 1)), TIMEOUT_LIMITS.DATABASE, 'Read private visit schedule');
    if (rows.error || !rows.data || rows.data.length > MAX_VISITS_PER_DAY) return null;

    let bookedMilliseconds = 0;
    const windows: { start: string; end: string; reference: string; revision?: number; showClock: boolean }[] = [];
    const checkoutRows: Parameters<typeof summarizeOwnerVisitCheckouts>[0][number][] = [];
    const ordinaryRows: Parameters<typeof summarizeOwnerOperationalCheckouts>[0][number][] = [];
    for (const row of rows.data) {
      const start = row.visit_scheduled_start;
      const end = row.visit_scheduled_end;
      if (typeof start !== 'string' || typeof end !== 'string') return null;
      const startMs = Date.parse(start);
      const endMs = Date.parse(end);
      if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs
        || startMs < Date.parse(bounds.start) || endMs > Date.parse(bounds.end)) return null;
      windows.push({ start, end, reference: row.id, showClock: row.request_mode === operationalVisitMode, revision: typeof row.workflow_revision === 'number' ? row.workflow_revision : undefined });
      const saved = { ...row, visit_scheduled_start: start, visit_scheduled_end: end };
      if (row.request_mode === operationalVisitMode) {
        if (checkoutScope) ordinaryRows.push(saved);
      } else checkoutRows.push(saved);
      bookedMilliseconds += endMs - startMs;
    }
    const bookedMinutes = Math.ceil(bookedMilliseconds / 60_000);
    if (bookedMinutes > MAX_BOOKED_MINUTES_PER_DAY) return null;
    const now = Date.now();
    return { windows, bookedMinutes, checkout: summarizeOwnerVisitCheckouts(checkoutRows, now),
      ordinaryCheckout: checkoutScope ? summarizeOwnerOperationalCheckouts(ordinaryRows, checkoutScope.ownerId, now, checkoutScope.origin) : null };
  } catch {
    return null;
  }
}

export default async function OwnerVisitSchedulePage({ searchParams }: { searchParams: Promise<{ date?: string | string[] }> }) {
  const settings = visitRequestPilotSettings();
  if (!settings) notFound();
  const operator = await requireOperator();
  if (operator.id !== settings.ownerId) notFound();

  const { date } = await searchParams;
  const today = easternVisitDate(new Date().toISOString()) ?? '';
  const selected = date ?? today;
  const bounds = typeof selected === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(selected)
    ? easternDayBounds(selected) : null;
  const checkoutSettings = operationalOwnerCheckoutSettings();
  const checkoutScope = checkoutSettings?.ownerId === operator.id ? checkoutSettings : null;
  const clockEnabled = Boolean(operationalOwnerClockSettings());
  const changeEnabled = operationalVisitChangeSettings()?.ownerId === operator.id;
  const detailEnabled = changeEnabled || operationalVisitBookingSettings()?.ownerId === operator.id;
  const [schedule, pendingChanges] = await Promise.all([
    bounds ? daySchedule(bounds, checkoutScope) : null,
    changeEnabled ? readOwnerOperationalChangeQueue(operator.id, Date.now()) : null,
  ]);
  const readinessEnabled = process.env.CALMER_LIFECYCLE_DELIVERY_READINESS_ENABLED === 'true'
    && process.env.SKIP_EMAILS === 'true' && process.env.TRANSACTIONAL_RESEND_PROVIDER === 'disabled';
  const full = schedule && (schedule.windows.length >= MAX_VISITS_PER_DAY
    || schedule.bookedMinutes >= MAX_BOOKED_MINUTES_PER_DAY);

  return <main id="main-content" className="pf-wrap pf-feature-section">
    <Link className="pf-text-link" href="/admin/operations/visit-requests">Back to visit requests</Link>
    {changeEnabled && operationalOwnerInboxSettings()?.ownerId === operator.id
      && <p><Link className="pf-text-link" href="/admin/operations/visit-requests?queue=operational#recent-cancellations">Find recent cancellations</Link></p>}
    <h1>Visit schedule</h1>
    <p>Review saved reservations and daily limits before suggesting a time. This screen does not reserve time.</p>
    {changeEnabled && <section aria-label="Upcoming appointment changes" className="calmer-request-panel">
      <h2>Upcoming appointment changes</h2>
      {!pendingChanges ? <p role="alert">Could not load pending requests. Review the visit directly before making changes.</p>
        : pendingChanges.items.length === 0 ? <p>No upcoming changes are waiting for review.</p>
          : <>
            <p>These requests don’t change the original reservation.</p>
            <ul>{pendingChanges.items.map(item => <li key={item.reference}>
              <Link className="pf-text-link" href={`/admin/operations/visit-requests/${encodeURIComponent(item.reference)}`}>
                Review {item.kind === 'reschedule' ? 'reschedule' : 'cancellation'} request for {formatVisitStart(item.startsAt)} (Eastern)
              </Link>
            </li>)}</ul>
            {pendingChanges.hasMore && <p>Showing the first 10 by reserved time. More requests are waiting.</p>}
          </>}
    </section>}
    <form method="get" className="my-4">
      <label htmlFor="schedule-date">Service date (Eastern)</label>
      <input id="schedule-date" className="block min-h-11 rounded border p-2" type="date" name="date"
        defaultValue={bounds && typeof selected === 'string' ? selected : today} required />
      <button className="pf-button mt-2" type="submit">View date</button>
    </form>
    {!bounds ? <p role="alert">Choose a valid Eastern service date.</p>
      : !schedule ? <p role="alert">The saved schedule could not be verified. Don’t use this screen to confirm a time.</p>
        : <>
        <section aria-label="Saved reservations and capacity">
          <h2>Saved schedule for {selected}</h2>
          <p>{schedule.windows.length} of {MAX_VISITS_PER_DAY} visits reserved.</p>
          <p>{schedule.bookedMinutes} of {MAX_BOOKED_MINUTES_PER_DAY} booking minutes reserved.</p>
          {full && <p>This day is at its booking limit.</p>}
          {schedule.windows.length === 0 ? <p>No visits are reserved.</p>
            : <ul>{schedule.windows.map(({ start, end, reference, revision, showClock }) => <li key={reference}>{formatVisitStart(start)} to {formatVisitStart(end)}{clockEnabled && showClock && <>{' · '}<Link className="pf-text-link" href={`/admin/operations/clock/${encodeURIComponent(reference)}`}>Open visit timer</Link></>}{detailEnabled && showClock && <>{' · '}<Link className="pf-text-link" href={`/admin/operations/visit-requests/${encodeURIComponent(reference)}`}>Open visit details and history</Link></>}{readinessEnabled && <OwnerVisitDeliveryReadiness reference={reference} revision={revision} />}</li>)}</ul>}
          <p>Unused capacity is not an available slot. Confirm notice, daylight, drive time and the separate {VISIT_BREAK_MINUTES}-minute break before booking.</p>
        </section>
        {schedule.ordinaryCheckout && <section aria-label="Ordinary checkout evidence" className="mt-6">
          <h2>Ordinary visit checkout evidence</h2>
          <p>Only verified service payments are counted as collected. Tips are not included here.</p>
          {schedule.ordinaryCheckout.holdPaid.completed > 0 && <>
            <p>Visits with verified booking-hold payments: {schedule.ordinaryCheckout.holdPaid.completed}.</p>
            <p>Verified service payments collected: {formatVisitPrice(schedule.ordinaryCheckout.holdPaid.totalCents)}.</p>
          </>}
          {schedule.ordinaryCheckout.completed > 0 && <>
            <p>Verified completed visits: {schedule.ordinaryCheckout.completed}.</p>
            <p>Visit totals, not collected: {formatVisitPrice(schedule.ordinaryCheckout.totalCents)}
              {' '}({formatVisitPrice(schedule.ordinaryCheckout.travelCents)} travel + {formatVisitPrice(schedule.ordinaryCheckout.onSiteCents)} on site).</p>
          </>}
          {schedule.ordinaryCheckout.paymentReview.completed > 0 && <>
            <p>Completed visits with payment review: {schedule.ordinaryCheckout.paymentReview.completed}.</p>
            <p>Payment-review totals: {formatVisitPrice(schedule.ordinaryCheckout.paymentReview.totalCents)}
              {' '}({formatVisitPrice(schedule.ordinaryCheckout.paymentReview.travelCents)} travel + {formatVisitPrice(schedule.ordinaryCheckout.paymentReview.onSiteCents)} on site).
              {' '}These amounts don’t verify payment.</p>
          </>}
          {schedule.ordinaryCheckout.noAnswer > 0 && <p>No-answer visits excluded from totals: {schedule.ordinaryCheckout.noAnswer}.</p>}
          {schedule.ordinaryCheckout.needsReview > 0 && <p>Completed visits needing verification: {schedule.ordinaryCheckout.needsReview}. Excluded from totals.</p>}
          {schedule.ordinaryCheckout.completed + schedule.ordinaryCheckout.holdPaid.completed + schedule.ordinaryCheckout.paymentReview.completed + schedule.ordinaryCheckout.noAnswer + schedule.ordinaryCheckout.needsReview === 0
            && <p>No completed ordinary checkouts were found for these reservations.</p>}
        </section>}
        <section aria-label="Fictional checkout summary" className="mt-6">
          <h2>Fictional checkout evidence for this service date</h2>
          <p>Live revenue isn’t available here. There is no verified live settlement connection.</p>
          {schedule.checkout.notCollected > 0 && <>
            <p>Verified rehearsal totals, not collected: {formatVisitPrice(schedule.checkout.totalCents)}
              {' '}({formatVisitPrice(schedule.checkout.travelCents)} travel + {formatVisitPrice(schedule.checkout.workCents)} on-site).
            </p>
            <p>Fictional checkouts included: {schedule.checkout.notCollected}. No verified card setup evidence is connected.</p>
          </>}
          {schedule.checkout.nothingDue > 0 && <p>Verified fictional checkouts with nothing due: {schedule.checkout.nothingDue}.</p>}
          {schedule.checkout.noAnswer > 0 && <p>Fictional no-answer visits excluded from totals: {schedule.checkout.noAnswer}.</p>}
          {schedule.checkout.needsReview > 0 && <p>Saved checkout records needing verification: {schedule.checkout.needsReview}. Excluded from totals.</p>}
          {schedule.checkout.notCollected + schedule.checkout.nothingDue + schedule.checkout.noAnswer + schedule.checkout.needsReview === 0
            && <p>No checkout evidence was found for these reservations.</p>}
        </section>
        </>}
  </main>;
}
