import 'server-only';

import { isDeepStrictEqual } from 'node:util';
import { ordinaryLiveCardWitness, readOrdinaryBookedLiveCard } from '@/lib/ordinary-booked-live-card';
import {
  ordinaryBookingHoldAttemptKey, ordinaryBookingHoldConsentKey, planOrdinaryVisitBookingHold,
  readExactOrdinaryBookingHoldClaim,
} from '@/lib/ordinary-visit-booking-hold';
import { customerApprovedCheckoutMode, savedVisitTotalReviewTerms, visitTotalReviewTermsKey } from '@/lib/visit-payment-review';

// Separate from rehearsal keys. No setting can expose this gate without a live adapter.
export const ordinaryLiveBookingHoldConsentKey = 'operationalOrdinaryLiveHoldConsent';
export const ordinaryLiveBookingHoldAttemptKey = 'operationalOrdinaryLiveHoldAttempt';
export const ordinaryLiveBookingHoldDispatchKey = 'operationalOrdinaryLiveHoldDispatch';
export const ordinaryLiveCancelHoldReleaseKey = 'operationalOrdinaryLiveCancelHoldRelease';
export const ordinaryLiveHoldRenewalHistoryKey = 'operationalOrdinaryLiveHoldRenewalHistory';
export const ordinaryPaidRescheduleSwapKey = 'operationalOrdinaryPaidRescheduleHoldSwap';
export const ordinaryLivePendingHoldReleaseKey = 'operationalOrdinaryLivePendingHoldRelease';

/** A missing or malformed provider reference may still represent an active
 * authorization. Do not orphan it by changing the quoted booking or card. */
export function hasUnresolvedOrdinaryLiveBookingHold(context: Record<string, unknown>) {
  return [ordinaryLiveBookingHoldAttemptKey, ordinaryLiveBookingHoldDispatchKey, ordinaryLivePendingHoldReleaseKey]
    .some(key => Object.prototype.hasOwnProperty.call(context, key));
}

type LiveReservationHoldInput = {
  visitId: string;
  userId: string;
  proposalId: string;
  quoteRevision: number;
  startsAtMs: number;
  context: Record<string, unknown>;
  freshLiveCard: unknown;
  providerHold: unknown;
  now: number;
};

/**
 * The caller supplies the currently owned row and pending proposal, an independently
 * rechecked attached, unexpired live card and a fresh server-normalized provider
 * read (not browser evidence). The exact row must remain the compare-and-save
 * operand of the existing reservation write; rerun the gate after await points
 * using the current time, since the authorization and quote can expire.
 *
 * A positive result only means the hold requirement is met. It neither creates
 * nor changes a hold, reserves time, renews an expired hold, nor permits capture.
 */
export function readOrdinaryLiveBookingHoldForReservation({
  visitId, userId, proposalId, quoteRevision, startsAtMs, context, freshLiveCard, providerHold, now,
}: LiveReservationHoldInput) {
  const card = ordinaryLiveCardWitness.safeParse(freshLiveCard);
  if (!card.success || [ordinaryBookingHoldAttemptKey, ordinaryBookingHoldConsentKey].some(key => Object.prototype.hasOwnProperty.call(context, key))
    || context.operationalHostedCardTestFixture === true || context.operationalOrdinaryCardTestEligible === true
    || context.operationalBookingHoldCheckoutFixture === true) return null;
  const currentBooking = { visitId, userId, proposalId, quoteRevision, startsAtMs, card: card.data };
  const savedConsent = context[ordinaryLiveBookingHoldConsentKey];
  const savedAttempt = context[ordinaryLiveBookingHoldAttemptKey];
  const claim = readExactOrdinaryBookingHoldClaim(currentBooking, savedConsent, savedAttempt, now);
  if (!claim?.attempt.intentId || !claim.attempt.captureBeforeMs || claim.attempt.captureBeforeMs <= claim.attempt.claimedAtMs
    || !isDeepStrictEqual(context[ordinaryLiveBookingHoldDispatchKey], {
      bindingDigest: claim.digest, generation: claim.attempt.generation,
    })) return null;
  const result = planOrdinaryVisitBookingHold({ currentBooking, savedConsent, savedAttempt, providerHold,
    now, bookingState: 'pending' });
  return result.outcome === 'held' ? result : null;
}

/** Timer and renewal use the same row CAS. Never begin travel while the
 * accepted reservation has no stored, unexpired authorization to tie to its receipt. */
export function ordinaryLiveBookingHoldAllowsDeparture(row: {
  id: string; user_id: string; visit_scheduled_start: string; intake_context: Record<string, unknown>;
}, agreement: { agreementId: string; approvalRevision: number }, now: number) {
  const context = row.intake_context;
  if (Object.prototype.hasOwnProperty.call(context, ordinaryPaidRescheduleSwapKey)) return false;
  if (!hasUnresolvedOrdinaryLiveBookingHold(context)) return true;
  if (context.operationalBookingPaymentMode !== customerApprovedCheckoutMode
    || Object.prototype.hasOwnProperty.call(context, ordinaryLiveCancelHoldReleaseKey)) return false;
  const terms = savedVisitTotalReviewTerms.safeParse(context[visitTotalReviewTermsKey]);
  if (!terms.success || terms.data.visitId !== row.id || terms.data.userId !== row.user_id
    || terms.data.approvalRevision !== agreement.approvalRevision || terms.data.agreementId !== agreement.agreementId
    || terms.data.bookingId !== context.customerBookedSuggestionId) return false;
  const card = readOrdinaryBookedLiveCard(context, terms.data);
  const startsAtMs = Date.parse(row.visit_scheduled_start);
  const scope = { visitId: row.id, userId: row.user_id, proposalId: terms.data.bookingId,
    quoteRevision: terms.data.approvalRevision, startsAtMs, card };
  const claim = readExactOrdinaryBookingHoldClaim(scope, context[ordinaryLiveBookingHoldConsentKey],
    context[ordinaryLiveBookingHoldAttemptKey], now, now < startsAtMs ? 'booking' : 'checkout');
  return !!claim?.attempt.intentId && !!claim.attempt.captureBeforeMs && claim.attempt.captureBeforeMs > now
    && isDeepStrictEqual(context[ordinaryLiveBookingHoldDispatchKey], { bindingDigest: claim.digest, generation: claim.attempt.generation });
}
