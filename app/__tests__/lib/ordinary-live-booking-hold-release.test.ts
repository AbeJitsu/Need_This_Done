import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ordinaryBookedLiveCardKey } from '@/lib/ordinary-booked-live-card';
import {
  ordinaryLiveBookingHoldAttemptKey as attemptKey, ordinaryLiveBookingHoldConsentKey as consentKey,
  ordinaryLiveBookingHoldDispatchKey as dispatchKey,
} from '@/lib/ordinary-live-booking-hold-gate';
import { releaseOrdinaryUnusedBookingHoldForCancellation, readOrdinaryCancellationHoldRelease, ordinaryLiveCancelHoldReleaseKey as releaseKey } from '@/lib/ordinary-live-booking-hold-release';
import type { ReceiptRow } from '@/lib/operational-visit-receipt';
import { createOrdinaryBookingHoldConsent, planOrdinaryVisitBookingHold } from '@/lib/ordinary-visit-booking-hold';
import { prepareTestMeteredOffer, snapshotTestMeteredConsent } from '@/lib/visit-billing-consent';
import { customerApprovedCheckoutMode, visitTotalReviewTermsKey, visitTotalReviewTermsVersion } from '@/lib/visit-payment-review';

const mocks = vi.hoisted(() => ({ read: vi.fn(), cancel: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/ordinary-stripe-live-booking-hold', () => ({
  ordinaryLiveBookingHoldReleaseEnabled: () => true, readOrdinaryStripeLiveBookingHold: mocks.read,
  cancelExactOrdinaryStripeLiveBookingHold: mocks.cancel,
}));

const uuid = (n: number) => '00000000-0000-4000-8000-00000000000' + n;
const ownerId = uuid(1), customerId = uuid(2), visitId = uuid(3), bookingId = uuid(4), agreementId = uuid(5);
const owner = { ownerId, authenticatedOwnerId: ownerId, origin: 'https://example.invalid' };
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
  const attempt = { ...plan.next, intentId: 'pi_Original', captureBeforeMs: now + 60_000 };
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
  const active = { ...expiry, status: 'requires_capture', captureBeforeMs: now + 60_000,
    amountCapturable: 5000, cancellationReason: null, canceledAtMs: null };
  const canceled = { ...expiry, cancellationReason: 'requested_by_customer', canceledAtMs: now };
  return { row, active, canceled };
}

function memory(original: Parameters<typeof releaseOrdinaryUnusedBookingHoldForCancellation>[0]) {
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
  vi.stubEnv('CALMER_ORDINARY_STRIPE_LIVE_BOOKING_HOLD_RELEASE_ENABLED', 'true');
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

const request = { action: 'cancel_before_departure', revision: 3, confirmCancellation: true };

describe('unused booked hold cancellation prerequisite, mocked provider', () => {
  it('durably records independent zero payment proof before the usual slot release', async () => {
    const { row, active, canceled } = fixture();
    const db = memory(row);
    mocks.read.mockResolvedValue(active);
    mocks.cancel.mockImplementation(async (_input, claim) => {
      expect(db.saved().intake_context[releaseKey]).toBeUndefined();
      expect(await claim()).toBe(true);
      expect(db.saved().intake_context[releaseKey]).toMatchObject({ startedAtMs: now, verified: null });
      return canceled;
    });
    expect(await releaseOrdinaryUnusedBookingHoldForCancellation(row, owner, request, db)).toMatchObject({
      outcome: 'released_without_charge', row: { visit_scheduled_start: start, visit_scheduled_end: end },
    });
    expect(db.saved().intake_context.workflow).toEqual(row.intake_context.workflow);
    expect(db.saved().intake_context[attemptKey]).toEqual(row.intake_context[attemptKey]);
    expect(readOrdinaryCancellationHoldRelease(db.saved(), owner, request, now)).toEqual({ releasedWithoutCharge: true, revision: 3 });
    expect(await releaseOrdinaryUnusedBookingHoldForCancellation(db.saved(), owner, request, db)).toMatchObject({ outcome: 'released_without_charge' });
    expect(mocks.cancel).toHaveBeenCalledOnce();
  });

  it('does not replay a lost dispatch and cannot verify a captured or mismatched hold', async () => {
    const { row, active, canceled } = fixture();
    const db = memory(row);
    mocks.read.mockResolvedValue(active);
    mocks.cancel.mockImplementation(async (_input, claim) => { await claim(); return null; });
    expect(await releaseOrdinaryUnusedBookingHoldForCancellation(row, owner, request, db)).toMatchObject({ outcome: 'hold_needs_review' });
    for (const bad of [{ ...canceled, amountReceived: 1 }, { ...canceled, intentId: 'pi_Other' }]) {
      mocks.read.mockResolvedValueOnce(bad);
      expect(await releaseOrdinaryUnusedBookingHoldForCancellation(db.saved(), owner, request, db)).toMatchObject({ outcome: 'hold_needs_review' });
    }
    mocks.read.mockResolvedValueOnce(canceled);
    expect(await releaseOrdinaryUnusedBookingHoldForCancellation(db.saved(), owner, request, db)).toMatchObject({ outcome: 'released_without_charge' });
    expect(mocks.cancel).toHaveBeenCalledOnce();
  });

  it('rejects wrong owner, started visit, pending renewal and different change ID', async () => {
    const { row, canceled } = fixture();
    const requestedRow = { ...row, visit_change_request: { id: uuid(9), kind: 'cancel', requestedAt: booked } };
    for (const changed of [{ ...row, intake_context: { ...row.intake_context, operationalVisitClock: {} } },
      { ...row, intake_context: { ...row.intake_context, [attemptKey]: { ...(row.intake_context[attemptKey] as object), intentId: null } } },
      requestedRow]) {
      expect(await releaseOrdinaryUnusedBookingHoldForCancellation(changed, owner, request, memory(changed))).toMatchObject({ outcome: 'hold_needs_review' });
    }
    expect(await releaseOrdinaryUnusedBookingHoldForCancellation(row, { ...owner, authenticatedOwnerId: customerId }, request, memory(row)))
      .toMatchObject({ outcome: 'hold_needs_review' });
    const db = memory(requestedRow);
    expect(await releaseOrdinaryUnusedBookingHoldForCancellation(requestedRow, owner, { action: 'cancel', changeId: uuid(8), revision: 3 }, db))
      .toMatchObject({ outcome: 'hold_needs_review' });
    expect(mocks.read).not.toHaveBeenCalled();
    mocks.read.mockResolvedValue(canceled);
    expect(await releaseOrdinaryUnusedBookingHoldForCancellation(requestedRow, owner, { action: 'cancel', changeId: uuid(9), revision: 3 }, db))
      .toMatchObject({ outcome: 'released_without_charge' });
    expect(mocks.cancel).not.toHaveBeenCalled();
  });
});
