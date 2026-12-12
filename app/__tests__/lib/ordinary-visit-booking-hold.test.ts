import { describe, expect, it, vi } from 'vitest';
import { planOrdinaryVisitBookingHold } from '@/lib/ordinary-visit-booking-hold';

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
