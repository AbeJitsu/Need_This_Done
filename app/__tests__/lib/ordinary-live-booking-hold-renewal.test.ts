import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ordinaryBookedLiveCardKey } from '@/lib/ordinary-booked-live-card';
import {
  ordinaryLiveBookingHoldAttemptKey as attemptKey, ordinaryLiveBookingHoldConsentKey as consentKey,
  ordinaryLiveBookingHoldDispatchKey as dispatchKey,
} from '@/lib/ordinary-live-booking-hold-gate';
import { advanceOrdinaryLiveBookedHoldRenewal, ordinaryLiveHoldRenewalHistoryKey as historyKey } from '@/lib/ordinary-live-booking-hold-renewal';
import type { ReceiptRow } from '@/lib/operational-visit-receipt';
import { createOrdinaryBookingHoldConsent, planOrdinaryVisitBookingHold } from '@/lib/ordinary-visit-booking-hold';
import { prepareTestMeteredOffer, snapshotTestMeteredConsent } from '@/lib/visit-billing-consent';
import { customerApprovedCheckoutMode, visitTotalReviewTermsKey, visitTotalReviewTermsVersion } from '@/lib/visit-payment-review';

const mocks = vi.hoisted(() => ({ read: vi.fn(), start: vi.fn(), recover: vi.fn(), issuer: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/ordinary-stripe-live-booking-hold', () => ({
  ordinaryLiveBookingHoldAvailable: () => true, readOrdinaryStripeLiveBookingHold: mocks.read,
  startOrdinaryStripeLiveBookingHold: mocks.start, recoverOrdinaryStripeLiveBookingHold: mocks.recover,
  readOrdinaryLiveBookingHoldIssuer: mocks.issuer,
}));

const uuid = (n: number) => '00000000-0000-4000-8000-00000000000' + n;
const ownerId = uuid(1), customerId = uuid(2), visitId = uuid(3), bookingId = uuid(4), agreementId = uuid(5);
const scope = { ownerId, customerId, origin: 'https://example.invalid' };
const now = Date.parse('2026-12-12T18:00:00.000Z');
const card = { mode: 'live', stripeAccountId: 'acct_A', stripeCustomerId: 'cus_A', paymentMethodId: 'pm_A' };
const booked = '2026-12-01T18:00:00.000Z';
const start = '2026-12-13T15:00:00.000Z', end = '2026-12-13T16:00:00.000Z';
function fixture() {
  const currentBooking = { visitId, userId: customerId, proposalId: bookingId, quoteRevision: 2, startsAtMs: Date.parse(start), card };
  const consent = createOrdinaryBookingHoldConsent(currentBooking, Date.parse(booked) - 1000);
  const plan = planOrdinaryVisitBookingHold({ currentBooking, savedConsent: consent, savedAttempt: undefined, providerHold: undefined,
    now: Date.parse(booked) - 500, bookingState: 'pending' });
  if (plan.outcome !== 'claim_authorization') throw Error('fixture hold');
  const attempt = { ...plan.next, intentId: 'pi_Original', captureBeforeMs: now - 60_000 };
  const expiry = {
    card, intentId: attempt.intentId, bindingDigest: attempt.bindingDigest, generation: 1, readAtMs: now, captureMethod: 'manual',
    amountCents: 5000, currency: 'usd', status: 'canceled', captureBeforeMs: null, amountCapturable: 0, amountReceived: 0,
    cancellationReason: 'automatic', canceledAtMs: now - 60_000,
  };
  const offer = prepareTestMeteredOffer({ estimateMinutes: { travel: 8, work: 30 }, capMinutes: { travel: 10, work: 40 } },
    { revision: 2, scope: 'Visit', start, end });
  const agreement = snapshotTestMeteredConsent(offer, { agreementId, userId: customerId, consentedAt: booked });
  const terms = { version: visitTotalReviewTermsVersion, visitId, userId: customerId, bookingId, agreementId, approvalRevision: 2,
    rateVersion: agreement?.rates.version, acceptedAt: booked };
  const row: ReceiptRow = {
    id: visitId, user_id: customerId, email: 'customer@example.org', updated_at: booked,
    visit_scheduled_start: start, visit_scheduled_end: end, visit_change_request: null,
    intake_context: {
      kind: 'visit_request', requestMode: 'operational_visit_v1', operationalBookingPaymentMode: customerApprovedCheckoutMode,
      workflow: { state: 'accepted', revision: 3, events: [{ state: 'accepted', at: booked, actor: customerId }] },
      timeSuggestion: { id: bookingId, start, end, date: '2026-12-13', time: '10:00', reply: 'works' },
      customerBookedSuggestionId: bookingId, billingApprovalRevision: 2, goals: 'Visit', meteredBillingOffer: offer, meteredBillingConsentHistory: [agreement],
      operationalBookingOffer: null, [visitTotalReviewTermsKey]: terms,
      [ordinaryBookedLiveCardKey]: { kind: 'ordinary_booked_live_card_v1', terms, card },
      [consentKey]: consent, [attemptKey]: attempt, [dispatchKey]: { bindingDigest: attempt.bindingDigest, generation: 1 },
    },
  };
  const fresh = { ...expiry, intentId: 'pi_Renewed', generation: 2, status: 'requires_capture', captureBeforeMs: now + 86_400_000,
    amountCapturable: 5000, cancellationReason: null, canceledAtMs: null };
  return { row, attempt, expiry, fresh };
}

function memory(original: ReceiptRow) {
  let saved = original;
  const readCurrent = vi.fn(async () => saved);
  const compareAndSave = vi.fn(async (expected, next) => {
    if (expected !== saved) return false;
    saved = { ...saved, intake_context: next, updated_at: new Date(now).toISOString() };
    return true;
  });
  return { readCurrent, compareAndSave, saved: () => saved };
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(now);
  vi.stubEnv('CALMER_ORDINARY_STRIPE_LIVE_BOOKING_HOLD_RENEWAL_ENABLED', 'true');
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

describe('booked live hold renewal, mocked provider ports', () => {
  it('checks expiry, preserves the old proof and slot, and confirms only one new generation', async () => {
    const { row, attempt, expiry, fresh } = fixture();
    const db = memory(row);
    mocks.read.mockResolvedValue(expiry);
    expect(await advanceOrdinaryLiveBookedHoldRenewal(row, scope, 'check', db)).toMatchObject({ outcome: 'hold_expired', generation: 1 });
    expect(db.compareAndSave).not.toHaveBeenCalled();
    mocks.start.mockImplementation(async (input, claim, previous) => {
      expect(previous.savedAttempt).toEqual(attempt);
      expect(db.saved().intake_context[dispatchKey]).toBeUndefined();
      expect(await claim({ bindingDigest: input.savedAttempt.bindingDigest, generation: 2 })).toMatchObject({ generation: 2 });
      return fresh;
    });
    expect(await advanceOrdinaryLiveBookedHoldRenewal(row, scope, 'renew', db)).toEqual({
      outcome: 'hold_active', generation: 2, revision: 3, reservationUnchanged: true,
    });
    expect(db.saved()).toMatchObject({ visit_scheduled_start: start, visit_scheduled_end: end });
    expect(db.saved().intake_context[consentKey]).toEqual(row.intake_context[consentKey]);
    expect(db.saved().intake_context.workflow).toEqual(row.intake_context.workflow);
    expect(db.saved().intake_context[historyKey]).toEqual([{ attempt, canceledAtMs: now - 60_000, verifiedAtMs: now }]);
    expect(db.saved().intake_context[attemptKey]).toMatchObject({ intentId: 'pi_Renewed', generation: 2 });
    mocks.read.mockResolvedValue(fresh);
    expect(await advanceOrdinaryLiveBookedHoldRenewal(db.saved(), scope, 'renew', db)).toMatchObject({ outcome: 'hold_active' });
    expect(mocks.start).toHaveBeenCalledOnce();
  });

  it('refuses cross-customer, started, changed, manual or captured holds before claiming', async () => {
    const { row, expiry } = fixture();
    for (const target of [row, { ...row, intake_context: { ...row.intake_context, operationalVisitClock: {} } },
      { ...row, visit_scheduled_start: '2026-12-13T15:05:00.000Z' }]) {
      const db = memory(target);
      expect(await advanceOrdinaryLiveBookedHoldRenewal(target, target === row ? { ...scope, customerId: uuid(9) } : scope, 'renew', db))
        .toMatchObject({ outcome: 'renewal_unavailable' });
      expect(db.compareAndSave).not.toHaveBeenCalled();
    }
    const db = memory(row);
    for (const unsafe of [{ ...expiry, cancellationReason: 'requested_by_customer' }, { ...expiry, amountReceived: 1 }]) {
      mocks.read.mockResolvedValueOnce(unsafe);
      expect(await advanceOrdinaryLiveBookedHoldRenewal(row, scope, 'renew', db)).toMatchObject({ outcome: 'hold_needs_review' });
    }
    expect(mocks.start).not.toHaveBeenCalled();
    expect(db.compareAndSave).not.toHaveBeenCalled();
  });

  it('does not invoke Stripe mutation when the saved booking changes between expiry proof and claim', async () => {
    const { row, expiry } = fixture();
    const db = memory(row);
    mocks.read.mockResolvedValue(expiry);
    db.compareAndSave.mockResolvedValueOnce(false);
    expect(await advanceOrdinaryLiveBookedHoldRenewal(row, scope, 'renew', db))
      .toMatchObject({ outcome: 'renewal_record_changed' });
    expect(mocks.start).not.toHaveBeenCalled();
    expect(db.saved()).toEqual(row);
  });

  it('never repeats a saved dispatch, recovering a lost reply and offering only exact issuer verification', async () => {
    const { row, expiry, fresh } = fixture();
    const db = memory(row);
    mocks.read.mockResolvedValue(expiry);
    mocks.start.mockImplementationOnce(async (input, claim) => {
      await claim({ bindingDigest: input.savedAttempt.bindingDigest, generation: 2 });
      return null;
    });
    expect(await advanceOrdinaryLiveBookedHoldRenewal(row, scope, 'renew', db)).toMatchObject({ outcome: 'hold_needs_review', generation: 2 });
    mocks.recover.mockResolvedValue({ ...fresh, status: 'requires_action', amountCapturable: 0, captureBeforeMs: null });
    expect(await advanceOrdinaryLiveBookedHoldRenewal(db.saved(), scope, 'renew', db)).toMatchObject({ outcome: 'hold_bank_verification_required' });
    expect(mocks.start).toHaveBeenCalledOnce();
    expect(mocks.recover).toHaveBeenCalledOnce();
    const handoff = { outcome: 'verify_live_hold_with_bank', revision: 3, amountCents: 5000 };
    mocks.issuer.mockResolvedValue(handoff);
    expect(await advanceOrdinaryLiveBookedHoldRenewal(db.saved(), scope, 'verify_with_bank', db)).toEqual(handoff);
  });
});
