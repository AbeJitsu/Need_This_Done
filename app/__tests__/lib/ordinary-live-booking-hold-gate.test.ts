import { describe, expect, it, vi } from 'vitest';
import {
  ordinaryLiveBookingHoldAttemptKey, ordinaryLiveBookingHoldConsentKey, ordinaryLiveBookingHoldDispatchKey,
  ordinaryLiveBookingHoldAllowsDeparture, readOrdinaryLiveBookingHoldForReservation,
} from '@/lib/ordinary-live-booking-hold-gate';
import {
  createOrdinaryBookingHoldConsent, ordinaryBookingHoldAttemptKey, planOrdinaryVisitBookingHold,
} from '@/lib/ordinary-visit-booking-hold';
import { visitBookingHoldPolicy as policy } from '@/lib/visit-pricing';
import { bindOrdinaryBookedLiveCard, ordinaryBookedLiveCardKey } from '@/lib/ordinary-booked-live-card';
import { customerApprovedCheckoutMode, visitTotalReviewTermsKey, visitTotalReviewTermsVersion } from '@/lib/visit-payment-review';

vi.mock('server-only', () => ({}));

const now = Date.parse('2026-12-12T19:30:00Z');
const captureBeforeMs = now + 900_000;
const uuid = (n: number) => '00000000-0000-4000-8000-00000000000' + n;
const quote = { visitId: uuid(1), userId: uuid(2), proposalId: uuid(3), quoteRevision: 2, startsAtMs: now + 86_400_000 };
const card = { mode: 'live', stripeAccountId: 'acct_A', stripeCustomerId: 'cus_A', paymentMethodId: 'pm_A' };
function fixture(currentCard = card) {
  const currentBooking = { ...quote, card: currentCard };
  const savedConsent = createOrdinaryBookingHoldConsent(currentBooking, now - 30_000);
  const planned = planOrdinaryVisitBookingHold({ currentBooking, savedConsent, savedAttempt: undefined,
    providerHold: undefined, now: now - 10_000, bookingState: 'pending' });
  if (planned.outcome !== 'claim_authorization') throw Error('Invalid fixture');
  const { bindingDigest, generation } = planned.next;
  const attempt = { ...planned.next, captureBeforeMs, intentId: 'pi_A' };
  const context = { [ordinaryLiveBookingHoldConsentKey]: savedConsent, [ordinaryLiveBookingHoldAttemptKey]: attempt,
    [ordinaryLiveBookingHoldDispatchKey]: { bindingDigest, generation } };
  const providerHold = {
    bindingDigest, generation, intentId: 'pi_A', card: currentCard, readAtMs: now, captureMethod: 'manual',
    amountCents: policy.amountCents, currency: policy.currency, status: 'requires_capture',
    captureBeforeMs, amountCapturable: policy.amountCents, amountReceived: 0, cancellationReason: null, canceledAtMs: null,
  };
  return { ...quote, context, providerHold, freshLiveCard: currentCard, now };
}

describe('ordinary live booking hold reservation gate', () => {
  it('reuses only exact persisted, current live authorization without reserving or charging', () => {
    expect(readOrdinaryLiveBookingHoldForReservation(fixture())).toEqual({ outcome: 'held', amountCents: 5000, captureBeforeMs });
  });

  it('rejects moved quotes, other customers/visits, missing or mismatched card and test evidence', () => {
    const input = fixture();
    for (const change of [
      { visitId: uuid(4) }, { userId: uuid(4) }, { proposalId: uuid(4) }, { quoteRevision: 3 }, { startsAtMs: quote.startsAtMs + 1 },
      { freshLiveCard: null }, { freshLiveCard: { ...card, paymentMethodId: 'pm_B' } },
      { context: { ...input.context, operationalHostedCardTestFixture: true } },
      { context: { ...input.context, [ordinaryBookingHoldAttemptKey]: input.context[ordinaryLiveBookingHoldAttemptKey] } },
      { providerHold: { ...input.providerHold, card: { ...card, mode: 'test' } } },
      fixture({ ...card, mode: 'test' }),
    ]) expect(readOrdinaryLiveBookingHoldForReservation({ ...input, ...change })).toBeNull();
  });

  it('fails closed for missing claim or dispatch, bank verification, expired, stale, captured and changed amounts', () => {
    const input = fixture();
    for (const change of [
      { context: {} }, { context: { ...input.context, [ordinaryLiveBookingHoldDispatchKey]: null } },
      { context: { ...input.context, [ordinaryLiveBookingHoldAttemptKey]: { ...input.context[ordinaryLiveBookingHoldAttemptKey], captureBeforeMs: null } } },
      { providerHold: undefined }, { providerHold: { ...input.providerHold, status: 'requires_action' } },
      { providerHold: { ...input.providerHold, amountReceived: 1 } }, { providerHold: { ...input.providerHold, amountCapturable: 4999 } },
      { providerHold: { ...input.providerHold, captureBeforeMs: captureBeforeMs + 1 } },
      { now: now + 60_001 }, { now: captureBeforeMs, providerHold: { ...input.providerHold, readAtMs: captureBeforeMs } },
    ]) expect(readOrdinaryLiveBookingHoldForReservation({ ...input, ...change })).toBeNull();
  });
});

it('blocks departure while a renewal has no independently recorded, unexpired hold', () => {
  const input = fixture();
  const agreement = { agreementId: uuid(4), approvalRevision: quote.quoteRevision };
  const terms = { ...agreement, version: visitTotalReviewTermsVersion, visitId: quote.visitId, userId: quote.userId,
    bookingId: quote.proposalId, rateVersion: 'rate', acceptedAt: new Date(now - 1000).toISOString() };
  const context = { ...input.context, customerBookedSuggestionId: quote.proposalId,
    operationalBookingPaymentMode: customerApprovedCheckoutMode,
    [visitTotalReviewTermsKey]: terms, [ordinaryBookedLiveCardKey]: bindOrdinaryBookedLiveCard(terms, card) };
  const row = { id: quote.visitId, user_id: quote.userId, visit_scheduled_start: new Date(quote.startsAtMs).toISOString(), intake_context: context };
  expect(ordinaryLiveBookingHoldAllowsDeparture(row, agreement, now)).toBe(true);
  expect(ordinaryLiveBookingHoldAllowsDeparture(row, agreement, captureBeforeMs)).toBe(false);
  expect(ordinaryLiveBookingHoldAllowsDeparture({ ...row, intake_context: { ...context,
    [ordinaryLiveBookingHoldAttemptKey]: { ...input.context[ordinaryLiveBookingHoldAttemptKey],
      generation: 2, intentId: null, captureBeforeMs: null },
  } }, agreement, now)).toBe(false);
});
