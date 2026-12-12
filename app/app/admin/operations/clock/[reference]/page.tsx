import { isDeepStrictEqual } from 'node:util';
import Link from 'next/link';
import OperationalLifecycleEmailPanel from '@/components/dashboard/OperationalLifecycleEmailPanel';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import OperationalGuestArrivalRehearsal from '@/components/dashboard/OperationalGuestArrivalRehearsal';
import OperationalOwnerRegisterTestPayment from '@/components/dashboard/OperationalOwnerRegisterTestPayment';
import { ownerTestSettlementRegistrationScope } from '@/lib/ordinary-visit-test-settlement-register';
import { loadOrdinaryVisitTestSettlementStatus, ordinaryTestSettlementSettings } from '@/lib/ordinary-visit-test-settlement-status';
import { closedOperationalVisitCheckoutScope } from '@/lib/operational-visit-booked-stripe-test-checkout';
import { checkRateLimit } from '@/lib/rate-limit';
import OperationalOwnerTestPayment from '@/components/dashboard/OperationalOwnerTestPayment';
import OperationalOwnerVisitClock from '@/components/dashboard/OperationalOwnerVisitClock';
import { TIMEOUT_LIMITS, withTimeout } from '@/lib/api-timeout';
import { requireOperator } from '@/lib/operator-access';
import { hostedOperationalOwnerClockSettings, projectHostedOperationalOwnerClock } from '@/lib/operational-hosted-visit-clock';
import { operationalVisitMode } from '@/lib/operational-visit-access';
import { localOperationalClockNoticeSettings, localOperationalTravelCancellationSettings, operationalClockFields, operationalClockRow, operationalGuestArrivalRehearsalEnabled, operationalOwnerClockSettings, projectOperationalOwnerClock } from '@/lib/operational-visit-clock';
import { readSavedTravelRehearsalForOwner, type TravelRehearsalPin } from '@/lib/operational-travel-cancellation-rehearsal';
import { operationalOwnerCheckoutSettings, projectOwnerOperationalCheckout } from '@/lib/owner-operational-checkout-summary';
import { formatVisitPrice } from '@/lib/visit-pricing';
import { getSupabaseAdmin } from '@/lib/supabase';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Private visit timer', robots: { index: false, follow: false }, referrer: 'no-referrer' } as const;

type HostedClockSettings = NonNullable<ReturnType<typeof hostedOperationalOwnerClockSettings>>;
const wrongClockLane = Symbol('wrong-clock-lane');
type TestSettlement = Awaited<ReturnType<typeof loadOrdinaryVisitTestSettlementStatus>>;
const testSettlementCopy: Record<TestSettlement, string> = {
  verified: 'Test payment verified for this saved total.',
  awaiting_confirmation: 'Test payment awaiting confirmation.',
  not_recorded: 'No test payment recorded.',
  needs_review: 'Test payment records do not match. Review needed.',
  unavailable: 'Test payment status unavailable.',
};
type ClockRead = {
  clock: ReturnType<typeof projectOperationalOwnerClock> | ReturnType<typeof projectHostedOperationalOwnerClock>;
  breakdown: ReturnType<typeof readSavedTravelRehearsalForOwner> | undefined;
  checkout: ReturnType<typeof projectOwnerOperationalCheckout>;
  testSettlement: TestSettlement | null;
};

async function readClock(reference: string, ownerId: string, pinnedCustomerId?: string, hosted?: HostedClockSettings,
  travel?: TravelRehearsalPin, checkoutOrigin?: string): Promise<ClockRead | null | typeof wrongClockLane> {
  const readVisit = () => {
    const query = getSupabaseAdmin().from('projects').select(travel || checkoutOrigin ? `${operationalClockFields},email` as const : operationalClockFields)
      .eq('id', reference).eq('service', 'visit-request').eq('intake_context->>requestMode', operationalVisitMode);
    if (pinnedCustomerId) query.eq('user_id', pinnedCustomerId);
    if (hosted) query.eq('intake_context->>operationalHostedCardTestFixture', 'true');
    return withTimeout(Promise.resolve(query.maybeSingle()), TIMEOUT_LIMITS.DATABASE, 'Read private ordinary visit timer');
  };
  try {
    const visit = await readVisit();
    if (visit.error) return null;
    const saved = operationalClockRow.safeParse(visit.data);
    if (!saved.success || saved.data.id !== reference || (pinnedCustomerId && saved.data.user_id !== pinnedCustomerId)) return null;
    if ((saved.data.intake_context.operationalHostedCardTestFixture === true) !== Boolean(hosted)) return wrongClockLane;
    const now = Date.now();
    const clock = hosted ? projectHostedOperationalOwnerClock(saved.data, hosted, now)
      : projectOperationalOwnerClock(saved.data, ownerId, now);
    const email = visit.data && 'email' in visit.data ? visit.data.email : null;
    const breakdown = travel ? readSavedTravelRehearsalForOwner({ ...saved.data, email }, travel, now) : null;
    const checkout = checkoutOrigin && !clock ? projectOwnerOperationalCheckout({ ...saved.data, email }, ownerId, now, checkoutOrigin) : null;
    let testSettlement: TestSettlement | null = null;
    if (checkout?.outcome === 'completed' && checkout.totalCents > 0
      && ordinaryTestSettlementSettings()?.ownerId === ownerId) {
      const scope = closedOperationalVisitCheckoutScope(saved.data, ownerId, now);
      if (scope) {
        testSettlement = 'unavailable';
        try {
          const quota = await checkRateLimit('owner-ordinary-test-settlement-read:' + ownerId,
            { maxAttempts: 8, windowSeconds: 60 }, 'read owner ordinary test settlement', { denyWhenUnavailable: true });
          if (quota.allowed && !quota.unavailable) {
            const result = await loadOrdinaryVisitTestSettlementStatus(scope);
            if (result === 'verified') {
              const fresh = await readVisit();
              const latest = operationalClockRow.safeParse(fresh.data);
              if (!fresh.error && latest.success && isDeepStrictEqual(latest.data, saved.data)) testSettlement = result;
            } else testSettlement = result;
          }
        } catch {
          // Keep the saved checkout visible if the separate evidence read fails.
        }
      }
    }
    return { clock, breakdown, checkout, testSettlement };
  } catch { return null; }
}

export default async function OwnerClockPage({ params }: { params: Promise<{ reference: string }> }) {
  const hosted = hostedOperationalOwnerClockSettings();
  const hostedRequested = process.env.CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_ENABLED === 'true'
    || process.env.CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_OWNER_CLOCK_ENABLED === 'true';
  if (hostedRequested && !hosted) notFound();
  if (hosted && (await headers()).get('host') !== new URL(hosted.origin).host) notFound();
  const cloud = hosted ? null : operationalOwnerClockSettings();
  const local = hosted || cloud ? null : localOperationalClockNoticeSettings();
  const settings = hosted ?? cloud ?? local;
  if (!settings) notFound();
  const reference = z.uuid().safeParse((await params).reference);
  const pinned = hosted ?? local;
  if (!reference.success || (pinned && reference.data !== pinned.visitId)) notFound();
  const operator = await requireOperator();
  if (operator.id !== settings.ownerId) notFound();
  const travel = local ? localOperationalTravelCancellationSettings() : null;
  const scopedTravel = local && travel?.visitId === reference.data && travel.ownerId === operator.id
    && travel.userId === local.userId && travel.origin === local.origin ? travel : undefined;
  const checkoutSettings = cloud ? operationalOwnerCheckoutSettings() : null;
  const checkoutOrigin = checkoutSettings?.ownerId === operator.id ? checkoutSettings.origin : undefined;
  const loaded = await readClock(reference.data, operator.id, pinned?.userId, hosted ?? undefined, scopedTravel, checkoutOrigin);
  if (loaded === wrongClockLane) notFound();
  const clock = loaded?.clock;
  const breakdown = loaded?.breakdown;
  const checkout = loaded?.checkout;
  const guestArrivalRehearsal = local && operationalGuestArrivalRehearsalEnabled()
    && (clock?.stage === 'waiting' || clock?.stage === 'with_customer');
  const registration = cloud && checkout?.outcome === 'completed' && checkout.totalCents > 0
    ? ownerTestSettlementRegistrationScope() : null;
  const canRegister = registration?.visitId === reference.data && registration.ownerId === operator.id;
  return <main id="main-content" className="pf-wrap pf-feature-section">
    {hosted && <Link className="pf-text-link" href="/admin/operations">Back to private operations</Link>}
    {!local && !hosted && <Link className="pf-text-link" href="/admin/operations/schedule">Back to visit schedule</Link>}
    <h1>{hosted ? 'Private test visit timer' : 'Visit timer'}</h1>
    {hosted ? <p>For this test appointment only. Timer actions don’t charge a card or send a message.</p>
      : local ? <p>Local rehearsal. Supported steps create test notices only. No real email or payment.</p>
      : <p>These controls record time only. They don’t charge a card or send a message.</p>}
    {clock ? <OperationalOwnerVisitClock key={clock.revision} reference={reference.data} sample={clock} />
      : !checkout && <p role="status">No timer actions are available. The visit may be closed or its saved agreement is not ready.</p>}
    {checkout && <section aria-label="Saved visit wrap-up" className="space-y-2">
      <h2>{checkout.outcome === 'no_answer' ? 'Visit ended without contact'
        : checkout.outcome === 'payment_review' ? 'Saved total for payment review'
          : checkout.outcome === 'hold_payment_verified' ? 'Visit payment verified' : 'Saved checkout'}</h2>
      {checkout.outcome !== 'no_answer' && <dl>
        <dt>Travel</dt><dd>{checkout.travelMinutes} min · {formatVisitPrice(checkout.travelCents)}</dd>
        <dt>On-site time</dt><dd>{checkout.onSiteMinutes} min · {formatVisitPrice(checkout.onSiteCents)}</dd>
        <dt>Recorded visit total</dt><dd>{formatVisitPrice(checkout.totalCents)}</dd>
      </dl>}
      {checkout.outcome === 'payment_review'
        ? <p>This shows the recorded visit amount, not payment approval or collection.</p>
        : checkout.outcome === 'hold_payment_verified'
          ? <p>Verified service payment collected against the booking hold. A separate tip is not included.</p>
          : <p>The timer did not collect a payment.</p>}
      {loaded?.testSettlement && <div>
        <h3>Test payment status</h3>
        <p role="status">{testSettlementCopy[loaded.testSettlement]}</p>
        <p>Test only. This does not confirm a real charge.</p>
        <form method="get">
          <button className="pf-button" type="submit">Refresh test payment status</button>
        </form>
      </div>}
    </section>}
    {hosted && clock?.stage === 'checked_out'
      && process.env.CALMER_OPERATIONAL_VISIT_RECEIPT_ENABLED === 'true'
      && process.env.CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_RECEIPT_ENABLED === 'true'
      && process.env.CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_OWNER_PAYMENT_STATUS_ENABLED === 'true'
      && <OperationalOwnerTestPayment key={'test-payment-' + clock.revision} reference={reference.data} />}
    {scopedTravel && (clock?.stage === 'travel' || breakdown) && <section aria-label="Fictional cancellation result" className="space-y-2">
      <h2>Fictional cancellation result</h2>
      {breakdown ? <>
        <p>{breakdown.travelMinutes} completed travel {breakdown.travelMinutes === 1 ? 'minute' : 'minutes'} · {formatVisitPrice(breakdown.travelCents)}</p>
        <p>The appointment was not canceled and no payment was taken.</p>
      </> : <p>No matching test cancellation is recorded.</p>}
      <form method="get">
        <button className="pf-button" type="submit">Refresh test cancellation result</button>
      </form>
    </section>}
    {canRegister && <OperationalOwnerRegisterTestPayment reference={reference.data} />}
    {guestArrivalRehearsal && <OperationalGuestArrivalRehearsal reference={reference.data} />}
    {!local && !hosted && <OperationalLifecycleEmailPanel reference={reference.data} owner={operator.id} section="clock" />}
  </main>;
}
