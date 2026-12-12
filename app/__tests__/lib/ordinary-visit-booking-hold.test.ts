import { describe, expect, it, vi } from 'vitest';
import { planOrdinaryVisitBookingHold, planOrdinaryBookingHoldCheckout, stageOrdinaryTestHoldReplacement,
  readOrdinaryTestHoldReplacement, ordinaryTestHoldReplacementRequestKey, planOrdinaryTestHoldReplacementProgress } from '@/lib/ordinary-visit-booking-hold';

vi.mock('server-only', () => ({}));

const now = Date.parse('2026-12-12T01:30:00Z');
const uuid = (n: number) => '00000000-0000-4000-8000-00000000000' + n;
const card = { mode: 'live', stripeAccountId: 'acct_A', stripeCustomerId: 'cus_A', paymentMethodId: 'pm_A' };
const booking = { visitId: uuid(1), userId: uuid(2), proposalId: uuid(3), quoteRevision: 2, startsAtMs: now + 10 * 86_400_000, card };
const consent = { booking, policy: 'visit_booking_hold_v1', amountCents: 5000, currency: 'usd', acceptedAtMs: now - 500, renewAfterExpiry: true };
const base = { currentBooking: booking, savedConsent: consent, now, bookingState: 'pending', savedAttempt: undefined, providerHold: undefined } as const;
const initial = planOrdinaryVisitBookingHold(base);
if (initial.outcome !== 'claim_authorization') throw new Error('Invalid first hold fixture');
const expires = now + 1000;
const active = { ...initial.next, intentId: 'pi_A', captureBeforeMs: expires };
const provider = {
  bindingDigest: active.bindingDigest, generation: 1, card, intentId: 'pi_A', readAtMs: now,
  captureMethod: 'manual', amountCents: 5000, currency: 'usd', status: 'requires_capture', captureBeforeMs: expires,
  amountCapturable: 5000, amountReceived: 0, cancellationReason: null, canceledAtMs: null,
};
const seen = { ...base, bookingState: 'confirmed', savedAttempt: active, providerHold: provider } as const;
const expiredProvider = { ...provider, status: 'canceled', cancellationReason: 'automatic', canceledAtMs: expires, readAtMs: expires,
  captureBeforeMs: null, amountCapturable: 0 };
const expired = { ...seen, now: expires, providerHold: expiredProvider };

describe('one $50 booking authorization at a time', () => {
  it('plans the hold at booking even for distant visits, with a stable key and manual capture', () => {
    expect(initial).toMatchObject({ outcome: 'claim_authorization', amountCents: 5000, currency: 'usd', captureMethod: 'manual' });
    expect(planOrdinaryVisitBookingHold({ ...base, now: now + 5 })).toMatchObject({ idempotencyKey: initial.idempotencyKey });
    expect(planOrdinaryVisitBookingHold({ ...base, savedAttempt: initial.next })).toEqual({ outcome: 'awaiting_readback' });
    expect(planOrdinaryVisitBookingHold({ ...base, bookingState: 'confirmed' })).toEqual({ outcome: 'needs_review' });
  });

  it('reuses the exact active hold and never renews based on the clock alone', () => {
    expect(planOrdinaryVisitBookingHold(seen)).toEqual({ outcome: 'held', amountCents: 5000, captureBeforeMs: expires });
    expect(planOrdinaryVisitBookingHold({ ...seen, now: expires })).toEqual({ outcome: 'needs_review' });
    expect(planOrdinaryVisitBookingHold({ ...expired, providerHold: undefined })).toEqual({ outcome: 'needs_review' });
    expect(planOrdinaryVisitBookingHold({ ...seen, providerHold: { ...provider, status: 'requires_action', amountCapturable: 0 } }))
      .toEqual({ outcome: 'bank_verification_required' });
  });

  it('renews only when the exact old hold expired and Stripe confirms it cannot be captured', () => {
    const renewed = planOrdinaryVisitBookingHold(expired);
    expect(renewed).toMatchObject({ outcome: 'claim_authorization', next: { generation: 2, intentId: null }, captureMethod: 'manual' });
    if (renewed.outcome !== 'claim_authorization') throw new Error('Expected new hold');
    expect(renewed.idempotencyKey).not.toBe(initial.idempotencyKey);
    for (const wrong of [
      { cancellationReason: 'requested_by_customer' }, { cancellationReason: null }, { amountReceived: 1 },
      { generation: 2 }, { captureMethod: 'automatic' }, { amountCapturable: 100 }, { amountCents: 4999 },
      { intentId: 'pi_B' }, { card: { ...card, stripeAccountId: 'acct_B' } }, { captureBeforeMs: expires + 500 },
      { readAtMs: now }, { canceledAtMs: expires - 1 }, { canceledAtMs: null },
    ]) expect(planOrdinaryVisitBookingHold({ ...expired, providerHold: { ...expiredProvider, ...wrong } })).toEqual({ outcome: 'needs_review' });
    expect(planOrdinaryVisitBookingHold({ ...expired, now: expires + 60_001 })).toEqual({ outcome: 'needs_review' });
    expect(planOrdinaryVisitBookingHold({ ...expired, bookingState: 'closed' })).toEqual({ outcome: 'needs_review' });
    expect(planOrdinaryVisitBookingHold({ ...expired, currentBooking: { ...booking, quoteRevision: 3 } })).toEqual({ outcome: 'needs_review' });
    expect(planOrdinaryVisitBookingHold({ ...expired, savedConsent: { ...consent, renewAfterExpiry: false } })).toEqual({ outcome: 'needs_review' });
  });
});


describe('checkout using the verified booking hold', () => {
  const endedAtMs = booking.startsAtMs + 60_000;
  const checkoutAt = endedAtMs + 500;
  const deadline = checkoutAt + 60_000;
  const hold = { ...active, captureBeforeMs: deadline };
  const fresh = { ...provider, readAtMs: checkoutAt, captureBeforeMs: deadline };
  const basis = { visitId: booking.visitId, userId: booking.userId, bookingId: booking.proposalId, agreementId: uuid(4),
    approvalRevision: booking.quoteRevision, rateVersion: 'visit-travel-work-v2', endedAtMs, currency: 'usd',
    travelMinutes: 5, onSiteMinutes: 20, travelCents: 500, onSiteCents: 2000, totalCents: 2500 };
  const args = { currentBooking: booking, savedConsent: consent, savedAttempt: hold, providerHold: fresh, now: checkoutAt,
    checkout: { approvedBasis: basis, approvedAtMs: endedAtMs, authorizedTotalCents: 2500, settlementState: 'none' } } as const;

  it('plans one exact capture against the existing hold, releasing only the unused balance', () => {
    expect(planOrdinaryBookingHoldCheckout(args)).toMatchObject({ outcome: 'capture_existing_hold',
      intentId: 'pi_A', generation: 1, totalCents: 2500, releaseRemainderCents: 2500 });
    expect(planOrdinaryBookingHoldCheckout({ ...args, checkout: { ...args.checkout, authorizedTotalCents: 5000,
      approvedBasis: { ...basis, onSiteCents: 4500, totalCents: 5000 } } })).toMatchObject({
      outcome: 'capture_existing_hold', totalCents: 5000, releaseRemainderCents: 0,
    });
  });

  it('requires the exact higher total and plans to release the original before capturing the replacement', () => {
    const approvedBasis = { ...basis, onSiteCents: 5000, totalCents: 5500 };
    expect(planOrdinaryBookingHoldCheckout({ ...args, checkout: { ...args.checkout, approvedBasis } })).toEqual({ outcome: 'needs_review' });
    expect(planOrdinaryBookingHoldCheckout({ ...args, checkout: { ...args.checkout, approvedBasis, authorizedTotalCents: 5500 } }))
      .toMatchObject({ outcome: 'authorize_replacement', totalCents: 5500, replacementCaptureMethod: 'manual', releaseOriginalBeforeCapture: true });
  });

  it('binds a higher test total to one replacement and only permits capture after verified release', () => {
    const testCard = { ...card, mode: 'test' };
    const testBooking = { ...booking, card: testCard };
    const testConsent = { ...consent, booking: testBooking };
    const testStart = planOrdinaryVisitBookingHold({ ...base, currentBooking: testBooking, savedConsent: testConsent });
    if (testStart.outcome !== 'claim_authorization') throw new Error('Missing test hold');
    const testHold = { ...hold, bindingDigest: testStart.next.bindingDigest };
    const testProvider = { ...fresh, bindingDigest: testStart.next.bindingDigest, card: testCard };
    const input = { ...args, currentBooking: testBooking, savedConsent: testConsent, savedAttempt: testHold, providerHold: testProvider,
      checkout: { ...args.checkout, approvedBasis: { ...basis, onSiteCents: 5000, totalCents: 5500 }, authorizedTotalCents: 5500 } };
    const dispatch = stageOrdinaryTestHoldReplacement(input);
    expect(dispatch).toMatchObject({ intentId: 'pi_A', replacementIntentId: null, basis: { totalCents: 5500 } });
    if (!dispatch) throw new Error('Missing replacement claim');
    expect(stageOrdinaryTestHoldReplacement({ ...input, checkout: { ...input.checkout, settlementState: 'started' } })).toBeNull();
    expect(stageOrdinaryTestHoldReplacement({ ...input, currentBooking: booking, savedConsent: consent,
      savedAttempt: hold, providerHold: fresh })).toBeNull();
    expect(stageOrdinaryTestHoldReplacement({ ...input, checkout: args.checkout })).toBeNull();
    const next = { ...input, now: checkoutAt + 1000, checkout: { ...input.checkout, settlementState: 'started' as const } };
    expect(readOrdinaryTestHoldReplacement(next, { ...dispatch, generation: 2 })).toBeNull();
    const replacement = { intentId: 'pi_Replacement', requestKey: ordinaryTestHoldReplacementRequestKey(dispatch),
      card: testCard, readAtMs: next.now, status: 'requires_capture', captureMethod: 'manual', currency: 'usd',
      amountCents: 5500, amountCapturable: 5500, amountReceived: 0, captureBeforeMs: deadline + 1000 };
    const progress = { ...next, storedDispatch: dispatch, providerReplacement: replacement };
    const recorded = planOrdinaryTestHoldReplacementProgress(progress);
    expect(recorded).toMatchObject({ outcome: 'record_replacement', next: { replacementIntentId: 'pi_Replacement' } });
    if (recorded.outcome !== 'record_replacement') throw new Error('Replacement not recorded');
    const persisted = { ...progress, storedDispatch: recorded.next };
    expect(planOrdinaryTestHoldReplacementProgress(persisted)).toEqual({ outcome: 'release_original', intentId: 'pi_A' });
    const released = { ...testProvider, status: 'canceled', canceledAtMs: checkoutAt, readAtMs: next.now,
      cancellationReason: 'requested_by_customer', captureBeforeMs: null, amountCapturable: 0 };
    expect(planOrdinaryTestHoldReplacementProgress({ ...persisted, providerHold: released })).toMatchObject({
      outcome: 'capture_replacement', intentId: 'pi_Replacement', totalCents: 5500,
    });
    for (const wrong of [
      { providerHold: null },
      { providerHold: { ...released, amountReceived: 1 } },
      { providerHold: { ...released, intentId: 'pi_Unrelated' } },
      { providerReplacement: { ...replacement, amountCents: 500 } },
      { providerReplacement: { ...replacement, intentId: 'pi_Unrelated' } },
      { providerReplacement: { ...replacement, requestKey: 'another_attempt' } },
      { providerReplacement: { ...replacement, card } },
      { providerReplacement: { ...replacement, captureBeforeMs: next.now } },
    ]) expect(planOrdinaryTestHoldReplacementProgress({ ...persisted, providerHold: released, ...wrong })).toEqual({ outcome: 'needs_review' });
  });

  it('never plans another settlement for expired, mismatched, previously used, or unverifiable evidence', () => {
    for (const change of [
      { now: deadline }, { providerHold: { ...fresh, status: 'canceled' } },
      { providerHold: { ...fresh, amountReceived: 2500 } }, { providerHold: { ...fresh, readAtMs: endedAtMs - 1 } },
      { providerHold: { ...fresh, intentId: 'pi_Another' } }, { providerHold: { ...fresh, captureBeforeMs: deadline + 1 } },
      { savedAttempt: { ...hold, captureBeforeMs: null } },
      { checkout: { ...args.checkout, settlementState: 'started' } },
      { checkout: { ...args.checkout, settlementState: 'unknown' } },
      { checkout: { ...args.checkout, approvedBasis: { ...basis, bookingId: uuid(5) } } },
    ] as const) expect(planOrdinaryBookingHoldCheckout({ ...args, ...change })).toEqual({ outcome: 'needs_review' });
  });
});
