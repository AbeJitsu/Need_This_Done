import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { bindOrdinaryBookedLiveCard, ordinaryBookedLiveCardKey } from '@/lib/ordinary-booked-live-card';
import { ordinaryLiveBookingHoldAttemptKey as oldAttempt, ordinaryLiveBookingHoldConsentKey as oldConsent,
  ordinaryLiveBookingHoldDispatchKey as oldDispatch, ordinaryLiveBookingHoldAllowsDeparture } from '@/lib/ordinary-live-booking-hold-gate';
import {
  hasUnresolvedOrdinaryPaidReschedule, ordinaryPaidRescheduleHistoryKey as historyKey, readOrdinaryPaidRescheduleHoldSwap,
  planOrdinaryPaidRescheduleAcceptance, planOrdinaryPaidRescheduleHeldReadback, planOrdinaryPaidRescheduleNewHoldDispatch,
  planOrdinaryPaidRescheduleOldRelease, planOrdinaryPaidRescheduleReservation,
} from '@/lib/ordinary-paid-reschedule';
import { advanceOrdinaryPaidRescheduleSwap } from '@/lib/ordinary-paid-reschedule-saga';
import { operationalChangeRow } from '@/lib/operational-visit-change';
import { operationalBookingAgreement, planOperationalProposal, readOperationalBookingContext } from '@/lib/operational-visit-booking';
import { createOrdinaryBookingHoldConsent, planOrdinaryVisitBookingHold } from '@/lib/ordinary-visit-booking-hold';
import { prepareTestMeteredOffer } from '@/lib/visit-billing-consent';
import { customerApprovedCheckoutMode, visitTotalReviewTermsKey, visitTotalReviewTermsVersion } from '@/lib/visit-payment-review';
import { visitMeteredRates, visitBookingHoldPolicy } from '@/lib/visit-pricing';
import { initialVisitWorkflow } from '@/lib/visit-workflow';

vi.mock('server-only', () => ({}));
const stripe = vi.hoisted(() => ({ read: vi.fn(), release: vi.fn(), start: vi.fn(), recover: vi.fn(), issuer: vi.fn() }));
vi.mock('@/lib/ordinary-stripe-live-booking-hold', () => ({
  ordinaryLiveBookingHoldReleaseEnabled: () => true, readOrdinaryStripeLiveBookingHold: stripe.read,
  cancelExactOrdinaryStripeLiveBookingHold: stripe.release, startOrdinaryStripeLiveBookingHold: stripe.start,
  recoverOrdinaryStripeLiveBookingHold: stripe.recover, readOrdinaryLiveBookingHoldIssuer: stripe.issuer,
}));
beforeEach(() => { vi.resetAllMocks(); vi.useFakeTimers(); vi.setSystemTime(now); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });
const uuid = (n: number) => '00000000-0000-4000-8000-00000000000' + n;
const iso = (n: number) => new Date(n).toISOString();
const now = Date.parse('2026-12-12T18:00:00.000Z');
const originalStart = '2026-12-15T15:00:00.000Z', originalEnd = '2026-12-15T16:00:00.000Z';
const user = { ownerId: uuid(1), customerId: uuid(2) };
const card = { mode: 'live', stripeAccountId: 'acct_A', stripeCustomerId: 'cus_A', paymentMethodId: 'pm_A' };
const selected = { action: 'accept_paid_replacement', revision: 5, changeId: uuid(3), suggestionId: uuid(4),
  termsVersion: visitMeteredRates.version, reviewTermsVersion: visitTotalReviewTermsVersion, acceptTotalReviewTerms: true,
  holdConsent: { amountCents: visitBookingHoldPolicy.amountCents, policyVersion: visitBookingHoldPolicy.version, renewAfterExpiry: true } };
function fixture() {
  const context = readOperationalBookingContext({ kind: 'visit_request', requestMode: 'operational_visit_v1',
    workflow: { ...initialVisitWorkflow(iso(now - 10_000)), state: 'under_review', revision: 4 }, goals: 'Visit', estimatedMinutes: 30 });
  if (!context) throw Error('context fixture');
  const replacement = planOperationalProposal(context, { action: 'propose', revision: 4, date: '2026-12-16', time: '10:00',
    quotedTravelMinutes: 8, caps: { travel: 10, work: 60 } }, selected.suggestionId, user.ownerId, now - 1000);
  if (!replacement) throw Error('replacement fixture');
  const offer = prepareTestMeteredOffer({ estimateMinutes: { travel: 5, work: 30 }, capMinutes: { travel: 5, work: 60 } },
    { revision: 2, scope: 'Visit', start: originalStart, end: originalEnd });
  if (!offer) throw Error('old offer fixture');
  const agreement = operationalBookingAgreement(offer, uuid(5), user.customerId, now - 5000);
  if (!agreement) throw Error('old agreement fixture');
  const oldBooking = { visitId: uuid(6), userId: user.customerId, proposalId: uuid(7), quoteRevision: 2,
    startsAtMs: Date.parse(originalStart), card };
  const terms = { version: visitTotalReviewTermsVersion, visitId: oldBooking.visitId, userId: oldBooking.userId,
    bookingId: oldBooking.proposalId, agreementId: agreement.agreementId, approvalRevision: agreement.approvalRevision,
    rateVersion: agreement.rates.version, acceptedAt: agreement.consentedAt };
  const consent = createOrdinaryBookingHoldConsent(oldBooking, now - 6000);
  const first = planOrdinaryVisitBookingHold({ currentBooking: oldBooking, savedConsent: consent, savedAttempt: undefined,
    providerHold: undefined, now: now - 5500, bookingState: 'pending' });
  if (first.outcome !== 'claim_authorization') throw Error('booking hold fixture');
  const attempt = { ...first.next, intentId: 'pi_Original', captureBeforeMs: now + 60_000 };
  const row = {
    id: oldBooking.visitId, user_id: user.customerId, email: 'customer@example.org', updated_at: iso(now - 1000),
    visit_scheduled_start: originalStart, visit_scheduled_end: originalEnd,
    visit_change_request: { id: selected.changeId, kind: 'reschedule', requestedAt: iso(now - 2000) },
    intake_context: {
      ...context, workflow: { ...replacement.workflow, state: 'accepted' }, operationalBookingPaymentMode: customerApprovedCheckoutMode,
      timeSuggestion: { id: oldBooking.proposalId, start: originalStart, end: originalEnd, date: '2026-12-15', time: '10:00', reply: 'works' },
      customerBookedSuggestionId: oldBooking.proposalId, billingApprovalRevision: 2, meteredBillingOffer: offer,
      meteredBillingConsentHistory: [agreement], [visitTotalReviewTermsKey]: terms, [ordinaryBookedLiveCardKey]: bindOrdinaryBookedLiveCard(terms, card),
      [oldConsent]: consent, [oldAttempt]: attempt, [oldDispatch]: { bindingDigest: attempt.bindingDigest, generation: 1 },
      operationalVisitReplacement: { changeId: selected.changeId, suggestion: replacement.suggestion, offer: replacement.offer, routeCheck: null },
    },
  };
  const release = { intentId: attempt.intentId, card, bindingDigest: attempt.bindingDigest, generation: 1,
    captureMethod: 'manual', currency: 'usd', status: 'canceled', amountCents: 5000, amountReceived: 0, amountCapturable: 0,
    canceledAtMs: now + 1000, readAtMs: now + 1000, captureBeforeMs: null, cancellationReason: 'requested_by_customer' };
  return { row, release, replacement, terms, attempt };
}

it('holds the original slot and blocks dispatch until fresh old zero-release, then atomically plans the exact new booking', () => {
  const { row, release, replacement, terms, attempt } = fixture();
  const accepted = planOrdinaryPaidRescheduleAcceptance(row, user, selected, now);
  if (accepted?.state !== 'new') throw Error('acceptance blocked');
  const staged = { ...row, intake_context: accepted.next };
  expect(hasUnresolvedOrdinaryPaidReschedule(staged.intake_context)).toBe(true);
  expect(ordinaryLiveBookingHoldAllowsDeparture(staged, terms, now)).toBe(false);
  expect(staged.visit_scheduled_start).toBe(originalStart);
  expect(planOrdinaryPaidRescheduleNewHoldDispatch(staged, user, selected, now)).toBeNull();
  for (const change of [{ amountReceived: 1 }, { intentId: 'pi_Other' }, { status: 'processing' }, { readAtMs: now - 1 }])
    expect(planOrdinaryPaidRescheduleOldRelease(staged, user, selected, { ...release, ...change }, now + 1000)).toBeNull();
  const released = planOrdinaryPaidRescheduleOldRelease(staged, user, selected, release, now + 1000);
  if (!released) throw Error('release blocked');
  const ready = { ...staged, intake_context: released };
  const dispatch = planOrdinaryPaidRescheduleNewHoldDispatch(ready, user, selected, now + 2000);
  if (!dispatch) throw Error('dispatch blocked');
  const dispatched = { ...ready, intake_context: dispatch.next };
  expect(dispatch.attempt.claimedAtMs).toBeGreaterThan(release.readAtMs);
  expect(planOrdinaryPaidRescheduleNewHoldDispatch(dispatched, user, selected, now + 2000)).toBeNull();
  const newHold = { ...release, intentId: 'pi_New', bindingDigest: dispatch.attempt.bindingDigest, canceledAtMs: null,
    cancellationReason: null, amountCapturable: 5000, captureBeforeMs: now + 60_000, status: 'requires_capture', readAtMs: now + 3000 };
  expect(planOrdinaryPaidRescheduleHeldReadback(dispatched, user, selected, { ...newHold, intentId: attempt.intentId }, now + 3000)).toBeNull();
  const linked = planOrdinaryPaidRescheduleHeldReadback(dispatched, user, selected, newHold, now + 3000);
  if (!linked) throw Error('linked hold blocked');
  const verified = { ...dispatched, intake_context: linked };
  expect(planOrdinaryPaidRescheduleReservation(verified, user, selected, now + 3000, { ...newHold, amountCapturable: 100 }, null, uuid(8))).toBeNull();
  expect(planOrdinaryPaidRescheduleReservation(verified, user, selected, now + 3000, newHold,
    { neighborId: uuid(9), start: originalStart, end: originalEnd, driveMinutes: 8 }, uuid(8))).toBeNull();
  const plan = planOrdinaryPaidRescheduleReservation(verified, user, selected, now + 3000, newHold, null, uuid(8));
  expect(plan).toMatchObject({ visit_scheduled_start: replacement.suggestion.start, visit_scheduled_end: replacement.suggestion.end,
    visit_change_request: null, intake_context: { [visitTotalReviewTermsKey]: { bookingId: selected.suggestionId, agreementId: uuid(8) },
      [oldAttempt]: { intentId: 'pi_New' }, [historyKey]: [{ oldTerms: terms, oldAttempt: attempt }] } });
  expect(hasUnresolvedOrdinaryPaidReschedule(plan!.intake_context)).toBe(false);
  expect(verified.visit_scheduled_start).toBe(originalStart);
});

it('rejects missing exact consent, changed owner quote, crossed customer, or an existing timer before any swap', () => {
  const { row } = fixture();
  for (const changed of [{ acceptTotalReviewTerms: false }, { suggestionId: uuid(9) }, { revision: 4 },
    { holdConsent: { ...selected.holdConsent, amountCents: 1 } }])
    expect(planOrdinaryPaidRescheduleAcceptance(row, user, { ...selected, ...changed }, now)).toBeNull();
  expect(planOrdinaryPaidRescheduleAcceptance(row, { ...user, customerId: uuid(9) }, selected, now)).toBeNull();
  const started = { ...row, intake_context: { ...row.intake_context, operationalVisitClock: {} } };
  expect(planOrdinaryPaidRescheduleAcceptance(started, user, selected, now)).toBeNull();
  expect(planOrdinaryPaidRescheduleAcceptance(row, user, selected, Date.parse(originalStart))).toBeNull();
});


type SavedRow = Parameters<typeof advanceOrdinaryPaidRescheduleSwap>[0];
const scopedUser = { ...user, origin: 'https://example.invalid' };
function fakeRow(original: SavedRow) {
  let row = original;
  return { saved: () => row, readCurrent: vi.fn(async () => row),
    compareAndSave: vi.fn(async (expected, next) => {
      if (row !== expected) return false;
      row = operationalChangeRow.parse({ ...row, intake_context: next, updated_at: iso(Date.now()) });
      return true;
    }) };
}
function activeEvidence(provider: { savedAttempt: { bindingDigest: string; generation: number }; currentBooking: { card: unknown } },
  intentId: string) {
  return { bindingDigest: provider.savedAttempt.bindingDigest, generation: provider.savedAttempt.generation,
    card: provider.currentBooking.card, intentId, amountCents: 5000, currency: 'usd', amountReceived: 0,
    amountCapturable: 5000, captureMethod: 'manual', captureBeforeMs: now + 90_000, status: 'requires_capture',
    readAtMs: Date.now(), cancellationReason: null, canceledAtMs: null };
}
it('starts only from exact consent, claims old release, verifies $0, and independently rereads new authorization before emitting reserved-ready evidence', async () => {
  const { row: original, release } = fixture();
  const row = operationalChangeRow.parse(original);
  const db = fakeRow(row);
  expect(await advanceOrdinaryPaidRescheduleSwap(row, scopedUser, selected, 'continue', db)).toMatchObject({ outcome: 'swap_unavailable' });
  vi.stubEnv('CALMER_ORDINARY_PAID_RESCHEDULE_HOLD_SWAP_ENABLED', 'true');
  expect(await advanceOrdinaryPaidRescheduleSwap(row, scopedUser, selected, 'check', db)).toMatchObject({ outcome: 'swap_unavailable' });
  stripe.read.mockImplementation(async provider => provider.savedAttempt.intentId === 'pi_Original' ? {
    ...release, status: 'requires_capture', amountCapturable: 5000, captureBeforeMs: now + 60_000,
    canceledAtMs: null, cancellationReason: null, readAtMs: Date.now(),
  } : activeEvidence(provider, 'pi_New'));
  stripe.release.mockImplementation(async (_provider, dispatch) => {
    expect(readOrdinaryPaidRescheduleHoldSwap(db.saved(), user, selected, Date.now())?.oldReleased).toBe(false);
    expect(await dispatch()).toBe(true);
    vi.setSystemTime(now + 1000);
    return release;
  });
  stripe.start.mockImplementation(async (provider, dispatch) => {
    expect(readOrdinaryPaidRescheduleHoldSwap(db.saved(), user, selected, Date.now())?.oldReleased).toBe(true);
    expect(db.saved().visit_scheduled_start).toBe(originalStart);
    const exact = { bindingDigest: provider.savedAttempt.bindingDigest, generation: 1 };
    expect(await dispatch(exact)).toEqual(exact);
    return activeEvidence(provider, 'pi_New');
  });
  expect(await advanceOrdinaryPaidRescheduleSwap(row, scopedUser, selected, 'continue', db)).toMatchObject({
    outcome: 'ready_to_reserve', row: { visit_scheduled_start: originalStart }, providerHold: { intentId: 'pi_New' },
  });
  expect(stripe.release).toHaveBeenCalledOnce();
  expect(stripe.start).toHaveBeenCalledOnce();
  expect(stripe.read).toHaveBeenCalledTimes(2);
});

it('never replays lost release/authorization writes, resolves exact bank challenge, and does not create in check mode', async () => {
  vi.stubEnv('CALMER_ORDINARY_PAID_RESCHEDULE_HOLD_SWAP_ENABLED', 'true');
  const { row: original, release } = fixture();
  const row = operationalChangeRow.parse(original);
  const db = fakeRow(row);
  const originalActive = { ...release, status: 'requires_capture', amountCapturable: 5000, captureBeforeMs: now + 60_000,
    canceledAtMs: null, cancellationReason: null, readAtMs: now };
  stripe.read.mockResolvedValueOnce(originalActive);
  stripe.release.mockImplementationOnce(async (_scope, claim) => { expect(await claim()).toBe(true); return null; });
  expect(await advanceOrdinaryPaidRescheduleSwap(row, scopedUser, selected, 'continue', db)).toMatchObject({ outcome: 'hold_needs_review' });
  vi.setSystemTime(now + 1000);
  stripe.read.mockResolvedValueOnce(release);
  expect(await advanceOrdinaryPaidRescheduleSwap(db.saved(), scopedUser, selected, 'check', db)).toMatchObject({ outcome: 'hold_needs_review' });
  expect(stripe.release).toHaveBeenCalledOnce();
  expect(stripe.start).not.toHaveBeenCalled();
  stripe.start.mockImplementationOnce(async (provider, claim) => {
    expect(await claim({ bindingDigest: provider.savedAttempt.bindingDigest, generation: 1 })).not.toBeNull();
    return null;
  });
  expect(await advanceOrdinaryPaidRescheduleSwap(db.saved(), scopedUser, selected, 'continue', db)).toMatchObject({ outcome: 'hold_needs_review' });
  stripe.recover.mockImplementationOnce(async provider => ({ ...activeEvidence(provider, 'pi_Challenge'), status: 'requires_action',
    amountCapturable: 0, captureBeforeMs: null }));
  expect(await advanceOrdinaryPaidRescheduleSwap(db.saved(), scopedUser, selected, 'check', db)).toEqual({ outcome: 'hold_bank_verification_required' });
  const issuer = { outcome: 'verify_live_hold_with_bank', revision: selected.revision, amountCents: 5000 };
  stripe.issuer.mockResolvedValueOnce(issuer);
  expect(await advanceOrdinaryPaidRescheduleSwap(db.saved(), scopedUser, selected, 'verify_with_bank', db)).toEqual(issuer);
  stripe.read.mockImplementation(async provider => activeEvidence(provider, 'pi_Challenge'));
  expect(await advanceOrdinaryPaidRescheduleSwap(db.saved(), scopedUser, selected, 'check', db)).toMatchObject({ outcome: 'ready_to_reserve' });
  expect(stripe.release).toHaveBeenCalledOnce();
  expect(stripe.start).toHaveBeenCalledOnce();
  expect(stripe.recover).toHaveBeenCalledOnce();
});
