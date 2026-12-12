import { operationalVisitBookingSettings, readOperationalBookingAlternate, readOperationalBookingContext } from '@/lib/operational-visit-booking';
import { operationalVisitChangeSettings } from '@/lib/operational-visit-change';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { verifyAuth } from '@/lib/api-auth';
import { getSupabaseAdmin } from '@/lib/supabase';
import { TIMEOUT_LIMITS, withTimeout } from '@/lib/api-timeout';
import { operationalVisitAccessSettings, operationalVisitMode, verifiedOperationalVisitEmail } from '@/lib/operational-visit-access';
import { localOperationalTravelCancellationSettings } from '@/lib/operational-visit-clock';
import { projectOperationalSignedInVisitClock } from '@/lib/operational-signed-in-visit-clock';
import { readTimeSuggestion } from '@/lib/visit-time-suggestion';
import { workflowSchema } from '@/lib/visit-workflow';
import { activeVisitTracking, verifiedVisitTrackingEmail } from '@/lib/visit-tracking';
import { customerVisitLoginPath, visitReceiptPath, visitStatusPath } from '@/lib/visit-receipt-link';
import { visitPanelId } from '@/lib/visit-link';
import { formatVisitStart } from '@/lib/visit-scheduling';
import OperationalVisitBooking from './OperationalVisitBooking';
import OperationalBookedHold from './OperationalBookedHold';
import OperationalTravelCancellation from './OperationalTravelCancellation';
import { operationalTravelCancellationKey, operationalTravelCancellationSettings } from '@/lib/operational-travel-cancellation';
import { hasUnresolvedOrdinaryLiveBookingHold } from '@/lib/ordinary-live-booking-hold-gate';
import { ordinaryLiveBookedHoldRenewalEnabled } from '@/lib/ordinary-live-booking-hold-renewal';
import { customerApprovedCheckoutMode } from '@/lib/visit-payment-review';
import OperationalVisitChange from './OperationalVisitChange';
import OperationalVisitReceipt from './OperationalVisitReceipt';
import OperationalVisitClockStatus from './OperationalVisitClockStatus';
import RenewVisitStatusLink from './RenewVisitStatusLink';

export default async function OperationalCustomerVisits({ ownerId, receiptReference, visitReference, fixture, noticeFixture, hostedCardFixture, ordinaryCardTest = false }: {
  ownerId: string; receiptReference?: string; visitReference?: string; fixture?: { reference: string; userId: string; testCheckout?: boolean };
  noticeFixture?: { reference: string; userId: string; view: 'visit' | 'receipt' };
  ordinaryCardTest?: boolean;
  hostedCardFixture?: { reference: string; userId: string; receiptEnabled?: boolean; receiptFollowupEnabled?: boolean };
}) {
  const isReceipt = Boolean(receiptReference) || noticeFixture?.view === 'receipt';
  const destination = noticeFixture
    ? (isReceipt ? visitReceiptPath(noticeFixture.reference) : visitStatusPath(noticeFixture.reference))
    : visitReceiptPath(receiptReference) ?? visitStatusPath(visitReference);
  const auth = await verifyAuth();
  if (auth.error) redirect(customerVisitLoginPath(destination ?? '/my-visits'));
  const email = noticeFixture ? verifiedVisitTrackingEmail(auth.user) : verifiedOperationalVisitEmail(auth.user);
  const pinned = hostedCardFixture ?? noticeFixture ?? fixture;
  const specificReference = pinned?.reference ?? receiptReference ?? visitReference;
  const query = email && auth.user.id !== ownerId && (!pinned || auth.user.id === pinned.userId)
    ? getSupabaseAdmin().from('projects')
      .select('id,user_id,email,intake_context,visit_scheduled_start,visit_scheduled_end').eq('service', 'visit-request')
      .eq('user_id', auth.user.id).eq('email', email).eq('intake_context->>requestMode', operationalVisitMode)
    : null;
  if (query && ordinaryCardTest) query.eq('intake_context->>operationalOrdinaryCardTestEligible', 'true');
  if (query && hostedCardFixture) query.eq('intake_context->>operationalHostedCardTestFixture', 'true');
  const result = query
    ? await withTimeout(Promise.resolve(specificReference
      ? query.eq('id', specificReference).limit(1)
      : query.order('created_at', { ascending: false }).limit(100)), TIMEOUT_LIMITS.DATABASE, 'Read linked ordinary visits').catch(() => null)
    : undefined;
  const bookingEnabled = !noticeFixture && (Boolean(fixture || hostedCardFixture || ordinaryCardTest) || operationalVisitBookingSettings()?.ownerId === ownerId);
  const statusRenewal = !ordinaryCardTest && !pinned && !isReceipt && operationalVisitAccessSettings()?.ownerId === ownerId;
  const bookingSettings = !pinned && !ordinaryCardTest && !isReceipt ? operationalVisitBookingSettings() : null;
  const bookedHoldEnabled = bookingSettings?.ownerId === ownerId && ordinaryLiveBookedHoldRenewalEnabled(bookingSettings.origin);
  const changeEnabled = !ordinaryCardTest && !pinned && Boolean(operationalVisitChangeSettings());
  const receiptEnabled = !ordinaryCardTest && (hostedCardFixture ? hostedCardFixture.receiptEnabled === true
    : (!fixture || fixture.testCheckout === true) && process.env.CALMER_OPERATIONAL_VISIT_RECEIPT_ENABLED === 'true');
  const clockEnabled = !ordinaryCardTest && (Boolean(noticeFixture)
    || (!fixture && !hostedCardFixture && process.env.CALMER_OPERATIONAL_VISIT_ARRIVAL_STATUS_ENABLED === 'true'));
  const travelCancellationEnabled = !pinned && !ordinaryCardTest && !isReceipt
    && operationalTravelCancellationSettings()?.ownerId === ownerId;
  const cancellationPreview = !noticeFixture && !isReceipt
    && process.env.CALMER_OPERATIONAL_TRAVEL_CANCELLATION_PREVIEW_ENABLED === 'true';
  const cancellationRehearsal = noticeFixture?.view === 'visit' ? localOperationalTravelCancellationSettings() : null;
  const rehearsalMatches = cancellationRehearsal && email?.endsWith('.invalid') && cancellationRehearsal.ownerId === ownerId
    && cancellationRehearsal.visitId === noticeFixture?.reference && cancellationRehearsal.userId === auth.user.id;
  const now = Date.now();
  const visits = result?.data?.flatMap(row => {
    const c = row.intake_context;
    const state = workflowSchema.safeParse(c?.workflow);
    const canceledReceipt = !pinned && receiptEnabled
      && process.env.CALMER_OPERATIONAL_TRAVEL_CANCEL_CHECKOUT_ENABLED === 'true'
      && operationalTravelCancellationSettings()?.ownerId === ownerId
      && state.success && state.data.state === 'canceled'
      && row.visit_scheduled_start === null && row.visit_scheduled_end === null
      && c?.[operationalTravelCancellationKey] !== undefined;
    if (!state.success || c?.kind !== 'visit_request' || c.requestMode !== operationalVisitMode || row.email !== email
      || row.user_id !== auth.user.id || typeof c.goals !== 'string'
      || (specificReference && row.id !== specificReference)
      || (c.operationalOrdinaryCardTestEligible === true) !== ordinaryCardTest
      || (ordinaryCardTest && (state.data.state !== 'under_review' || row.visit_scheduled_start !== null || row.visit_scheduled_end !== null))
      || (visitReference && c.operationalHostedCardTestFixture === true)
      || (isReceipt && state.data.state !== 'completed' && !canceledReceipt)
      || (hostedCardFixture && (c.operationalHostedCardTestFixture !== true
        || (isReceipt && (!receiptEnabled || receiptReference !== specificReference))))) return [];
    const clock = clockEnabled ? projectOperationalSignedInVisitClock(c, row, auth.user.id, ownerId, now, { cancellationPreview }) : null;
    if (noticeFixture && (!clock || (isReceipt && clock.status !== 'visit_ended' && clock.status !== 'no_answer'))) return [];
    const quoteContext = bookingEnabled && row.visit_scheduled_start === null && row.visit_scheduled_end === null
      ? readOperationalBookingContext(c) : null;
    const booked = hostedCardFixture && state.data.state === 'accepted' ? readTimeSuggestion(c.timeSuggestion) : null;
    const hostedReservation = Boolean(booked?.reply === 'works' && c.customerBookedSuggestionId === booked.id
      && row.visit_scheduled_start && row.visit_scheduled_end
      && Date.parse(row.visit_scheduled_start) === Date.parse(booked.start)
      && Date.parse(row.visit_scheduled_end) === Date.parse(booked.end));
    const hostedCompletion = Boolean(hostedCardFixture && receiptEnabled && state.data.state === 'completed');
    if (hostedCardFixture && !quoteContext && !hostedReservation && !hostedCompletion) return [];
    const alternateRequested = !!(quoteContext && readOperationalBookingAlternate(quoteContext));
    return [{ id: row.id, revision: state.data.revision, state: state.data.state, goals: c.goals,
      alternateRequested, startsAt: row.visit_scheduled_start, endsAt: row.visit_scheduled_end,
      clock, hostedReservation, hostedCompletion, canceledReceipt,
      canCancelWhileTraveling: travelCancellationEnabled && c.operationalBookingPaymentMode === customerApprovedCheckoutMode
        && clock?.status === 'on_my_way',
      bookedHold: bookedHoldEnabled && state.data.state === 'accepted' && row.visit_scheduled_start !== null
        && Date.parse(row.visit_scheduled_start) > now && c.operationalVisitClock === undefined
        && c.operationalBookingPaymentMode === customerApprovedCheckoutMode && hasUnresolvedOrdinaryLiveBookingHold(c),
      canRenewStatus: statusRenewal && c.operationalHostedCardTestFixture !== true
        && c.billingArrivalClaim === undefined && !activeVisitTracking(c.tracking, now) }];
  }) ?? [];
  return <main id="main-content" className="pf-wrap pf-feature-section">
    <h1>{ordinaryCardTest ? 'Private test card setup' : hostedCardFixture ? (isReceipt || visits.some(visit => visit.hostedCompletion) ? 'Stripe test visit summary' : 'Stripe card setup preview') : fixture ? 'Fictional booking rehearsal' : isReceipt ? 'Visit summary' : noticeFixture || visitReference ? 'Visit status' : 'My appointments'}</h1>
    {ordinaryCardTest ? <p>Use test card details only. This preview cannot reserve a time or charge a card.</p>
      : hostedCardFixture ? (isReceipt || visits.some(visit => visit.hostedCompletion)
      ? <p>Private test receipt. No real payment was taken.</p>
      : <p>Use Stripe test card details. Card setup alone won’t reserve the visit. You can reserve the test visit separately after verification, without paying.</p>)
      : pinned && <p>No real card, payment, or customer appointment.</p>}
    {(receiptReference || visitReference) && !hostedCardFixture && <Link href="/my-visits">See all appointments</Link>}
    {result === null || result?.error ? <p role="alert">Appointments could not be loaded.</p>
      : visits.length === 0 ? <p>{isReceipt ? 'This visit summary isn’t available.' : hostedCardFixture ? 'Card setup isn’t available for this account or visit.' : noticeFixture ? 'This fictional visit link isn’t available.' : visitReference ? 'This appointment link isn’t available.' : 'No visits have been linked to this account.'}</p>
      : visits.map(visit => <article key={visit.id} id={visitPanelId(visit.id)} className="calmer-request-panel">
        <h2 className="whitespace-pre-wrap break-words">{visit.goals}</h2>
        {visit.state === 'declined' && <p>We couldn’t confirm this request. No appointment was booked.</p>}
        {visit.state === 'canceled' && <p>This visit was canceled. You’re welcome to request another visit when you’re ready.</p>}
        {visit.canceledReceipt && !isReceipt && <Link href={visitReceiptPath(visit.id)!}>Review travel amount</Link>}
        {visit.startsAt && visit.endsAt && <p>Reserved: {formatVisitStart(visit.startsAt)} to {formatVisitStart(visit.endsAt)} (Eastern).</p>}
        {visit.hostedReservation && <p role="status">Test visit reserved. No payment was taken.</p>}
        {visit.clock && <OperationalVisitClockStatus status={visit.clock.status} elapsedMinutes={visit.clock.elapsedMinutes}
          cancellationPreview={visit.clock.cancellationPreview}
          cancellationRehearsalReference={rehearsalMatches && visit.clock.status === 'on_my_way' ? visit.id : undefined} />}
        {visit.canCancelWhileTraveling && <OperationalTravelCancellation reference={visit.id} />}
        {visit.alternateRequested && <p>Your preferred time was saved for review. No appointment was booked.</p>}
        {!noticeFixture && !visit.alternateRequested && !visit.startsAt && (visit.state === 'received' || visit.state === 'under_review')
          && <OperationalVisitBooking key={visit.revision} reference={visit.id} hostedTestCard={Boolean(hostedCardFixture)} />}
        {changeEnabled && visit.state === 'accepted' && visit.startsAt && Date.parse(visit.startsAt) > Date.now()
          && <OperationalVisitChange reference={visit.id} />}
        {visit.bookedHold && <OperationalBookedHold key={visit.revision} reference={visit.id} revision={visit.revision} />}
        {visit.canRenewStatus && <RenewVisitStatusLink key={visit.revision} reference={visit.id} operational />}
        {receiptEnabled && (visit.state === 'completed' || (visit.canceledReceipt && isReceipt)) && (!noticeFixture || isReceipt)
          && <OperationalVisitReceipt reference={visit.id} readOnly={Boolean(noticeFixture || hostedCardFixture)}
            hostedPreview={Boolean(hostedCardFixture)}
            hostedFollowup={hostedCardFixture?.receiptFollowupEnabled === true} />}
      </article>)}
    {!ordinaryCardTest && !pinned && <Link href="/booking">Request another visit</Link>}
  </main>;
}
