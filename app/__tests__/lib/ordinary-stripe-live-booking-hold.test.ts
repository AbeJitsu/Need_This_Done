import { ordinaryPaidTipExecutionDispatchKey, executeOrdinaryPaidTip, prepareOrdinaryPaidTip } from '@/lib/ordinary-paid-tip-stripe-preparation';
import { planOrdinaryPaidTipAuthorization } from '@/lib/ordinary-paid-tip-authorization';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ordinaryBookedLiveCardKey } from '@/lib/ordinary-booked-live-card';
import {
  ordinaryLiveBookingHoldAttemptKey, ordinaryLiveBookingHoldConsentKey, ordinaryLiveBookingHoldDispatchKey,
} from '@/lib/ordinary-live-booking-hold-gate';
import type { ReceiptRow } from '@/lib/operational-visit-receipt';
import { ordinaryUnconfirmedStripeKey } from '@/lib/ordinary-visit-unconfirmed-stripe';
import { customerApprovedCheckoutMode, visitTotalReviewTermsKey, visitTotalReviewTermsVersion } from '@/lib/visit-payment-review';
import { captureOrdinaryStripeLiveBookingHold, ordinaryLiveHoldFinalCaptureKey, ordinaryLiveHoldPaidWitnessKey,
  ordinaryLiveHoldReplacementKey, startOrdinaryLiveHoldReplacement, releaseOrdinaryLiveHoldForReplacement,
  captureOrdinaryLiveHoldReplacement, readOrdinaryLiveHoldReplacementSettlement,
  planOrdinaryLiveHoldPaidWitness, readOrdinaryLiveHoldPaidCheckout, readOrdinaryStripeLiveBookingHoldCaptureWitness,
  readOrdinaryStripeLiveBookingHoldCapture, readOrdinaryStripeLiveBookingHold, recoverOrdinaryStripeLiveBookingHold, startOrdinaryStripeLiveBookingHold } from '@/lib/ordinary-stripe-live-booking-hold';
import { createOrdinaryBookingHoldConsent, planOrdinaryVisitBookingHold } from '@/lib/ordinary-visit-booking-hold';

const mocks = vi.hoisted(() => ({ confirm: vi.fn(), cancel: vi.fn(), list: vi.fn(), link: vi.fn(), create: vi.fn(), retrieve: vi.fn(), capture: vi.fn(), recheck: vi.fn(), booking: vi.fn(), enabled: vi.fn(), review: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('stripe', () => ({ default: class Stripe { paymentIntents = { confirm: mocks.confirm, cancel: mocks.cancel, list: mocks.list, create: mocks.create, retrieve: mocks.retrieve, capture: mocks.capture }; } }));
vi.mock('@/lib/ordinary-booking-stripe-customer-link-loader', () => ({ loadOrdinaryStripeCustomerLink: mocks.link }));
vi.mock('@/lib/operational-visit-booking', () => ({ operationalVisitBookingSettings: mocks.booking }));
vi.mock('@/lib/ordinary-visit-payment-approval', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/ordinary-visit-payment-approval')>(),
  ordinaryVisitPaymentReview: mocks.review,
}));
vi.mock('@/lib/ordinary-stripe-live-card-adapter', () => ({ ordinaryLiveCardSetupEnabled: mocks.enabled, recheckOrdinaryBookedLiveCard: mocks.recheck }));

const origin = 'https://example.invalid';
const now = Date.parse('2026-12-12T19:30:00Z');
const uuid = (n: number) => '00000000-0000-4000-8000-00000000000' + n;
const ownerId = uuid(1);
const card = { mode: 'live', stripeAccountId: 'acct_A', stripeCustomerId: 'cus_A', paymentMethodId: 'pm_A' };
const currentBooking = { visitId: uuid(2), userId: uuid(3), proposalId: uuid(4), quoteRevision: 2, startsAtMs: now + 86_400_000, card };
const savedConsent = createOrdinaryBookingHoldConsent(currentBooking, now - 3000);
const first = planOrdinaryVisitBookingHold({ currentBooking, savedConsent, savedAttempt: undefined, providerHold: undefined, now: now - 1000, bookingState: 'pending' });
if (first.outcome !== 'claim_authorization') throw Error('fixture');
const input = { origin, ownerId, currentBooking, savedConsent, savedAttempt: first.next };
const dispatch = { bindingDigest: first.next.bindingDigest, generation: 1 };
const captureBeforeMs = now + 600_000;
const raw = {
  id: 'pi_A', object: 'payment_intent', livemode: true, amount: 5000, amount_received: 0,
  currency: 'usd', capture_method: 'manual', confirmation_method: 'automatic', customer: 'cus_A',
  payment_method: 'pm_A', payment_method_types: ['card'], status: 'requires_capture', amount_capturable: 5000,
  cancellation_reason: null, canceled_at: null, metadata: {
    calmer_purpose: 'ordinary_booking_hold_live_v1', calmer_hold_digest: first.next.bindingDigest, calmer_hold_generation: '1',
  }, latest_charge: {
    object: 'charge', livemode: true, payment_intent: 'pi_A', customer: 'cus_A', payment_method: 'pm_A',
    amount: 5000, currency: 'usd', captured: false, amount_captured: 0, amount_refunded: 0,
    payment_method_details: { type: 'card', card: { capture_before: captureBeforeMs / 1000 } },
  },
};
const linked = { ...input, savedAttempt: { ...first.next, intentId: 'pi_A', captureBeforeMs }, savedDispatch: dispatch };

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(now);
  vi.stubEnv('CALMER_ORDINARY_STRIPE_LIVE_BOOKING_HOLD_ENABLED', 'true');
  vi.stubEnv('CALMER_ORDINARY_STRIPE_LIVE_BOOKING_HOLD_SECRET_KEY', 'rk_live_Fictional');
  vi.stubEnv('CALMER_ORDINARY_STRIPE_LIVE_BOOKING_HOLD_ORIGIN', origin);
  vi.stubEnv('CALMER_ORDINARY_STRIPE_LIVE_CARD_ACCOUNT_ID', 'acct_A');
  vi.stubEnv('CALMER_ORDINARY_STRIPE_TEST_BOOKING_HOLD_ENABLED', 'false');
  mocks.booking.mockReturnValue({ origin, ownerId });
  mocks.enabled.mockReturnValue(true);
  mocks.recheck.mockResolvedValue(true);
  mocks.create.mockResolvedValue(raw);
  mocks.retrieve.mockResolvedValue(raw);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });
describe('ordinary live booking authorization adapter (SDK fully mocked)', () => {
  it('verifies the card and exact newly won dispatch before one manual hold; reads provider expiry separately', async () => {
    const claim = vi.fn().mockImplementation(() => { expect(mocks.create).not.toHaveBeenCalled(); return dispatch; });
    expect(await startOrdinaryStripeLiveBookingHold(input, claim)).toMatchObject({ status: 'requires_capture', captureBeforeMs, amountReceived: 0 });
    expect(mocks.recheck).toHaveBeenCalledWith(currentBooking.userId, origin, card);
    expect(claim).toHaveBeenCalledWith(dispatch);
    expect(mocks.create).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ amount: 5000, capture_method: 'manual', confirm: true }),
      { stripeAccount: 'acct_A', idempotencyKey: first.idempotencyKey });
    expect(await readOrdinaryStripeLiveBookingHold(linked)).toMatchObject({ intentId: 'pi_A', captureBeforeMs, amountReceived: 0 });
    expect(mocks.retrieve).toHaveBeenCalledWith('pi_A', { expand: ['latest_charge'] }, { stripeAccount: 'acct_A' });
  });

  it('does not call Stripe if disabled, already dispatched, card invalid, or exact CAS not won', async () => {
    const claim = vi.fn().mockResolvedValue(null);
    expect(await startOrdinaryStripeLiveBookingHold(input, claim)).toBeNull();
    expect(await startOrdinaryStripeLiveBookingHold({ ...input, savedDispatch: dispatch }, claim)).toBeNull();
    mocks.recheck.mockResolvedValue(false);
    expect(await startOrdinaryStripeLiveBookingHold(input, claim)).toBeNull();
    vi.stubEnv('CALMER_ORDINARY_STRIPE_LIVE_BOOKING_HOLD_ENABLED', 'false');
    expect(await readOrdinaryStripeLiveBookingHold(linked)).toBeNull();
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.retrieve).not.toHaveBeenCalled();
  });

  it('recovers a lost reply by exact customer, saved claim, and independent live provider read, never replaying', async () => {
    const candidate = { ...raw, created: now / 1000 };
    const results = { object: 'list', has_more: false, data: [candidate] };
    const launched = { ...input, savedDispatch: dispatch };
    mocks.link.mockResolvedValue({ customerId: card.stripeCustomerId });
    mocks.list.mockResolvedValue(results);
    mocks.retrieve.mockResolvedValue(candidate);
    expect(await recoverOrdinaryStripeLiveBookingHold(input)).toBeNull();
    expect(mocks.list).not.toHaveBeenCalled();
    expect(await recoverOrdinaryStripeLiveBookingHold(launched)).toMatchObject({ intentId: 'pi_A', captureBeforeMs });
    expect(mocks.list).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ customer: 'cus_A', limit: 20 }),
      { stripeAccount: 'acct_A' });
    for (const changed of [{ ...results, has_more: true }, { ...results, data: [candidate, { ...candidate, livemode: false }] }]) {
      mocks.list.mockResolvedValueOnce(changed);
      expect(await recoverOrdinaryStripeLiveBookingHold(launched)).toBeNull();
    }
    mocks.retrieve.mockResolvedValueOnce({ ...candidate, created: candidate.created - 1 });
    expect(await recoverOrdinaryStripeLiveBookingHold(launched)).toBeNull();
    mocks.link.mockResolvedValueOnce({ customerId: 'cus_Else' });
    expect(await recoverOrdinaryStripeLiveBookingHold(launched)).toBeNull();
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.capture).not.toHaveBeenCalled();
  });

  it('permits renewal only after a live read proves the prior exact generation expired without collection', async () => {
    const renewal = { ...input, savedAttempt: { ...first.next, generation: 2 } };
    const old = { ...linked, savedAttempt: { ...linked.savedAttempt, captureBeforeMs: now - 500 } };
    const nextDispatch = { ...dispatch, generation: 2 };
    const canceled = { ...raw, status: 'canceled', amount_capturable: 0, cancellation_reason: 'automatic',
      canceled_at: now / 1000, latest_charge: null };
    mocks.retrieve.mockResolvedValueOnce({ ...canceled, cancellation_reason: 'requested_by_customer' });
    expect(await startOrdinaryStripeLiveBookingHold(renewal, vi.fn(), old)).toBeNull();
    expect(mocks.create).not.toHaveBeenCalled();
    mocks.retrieve.mockResolvedValueOnce(canceled);
    mocks.create.mockResolvedValueOnce({ ...raw, id: 'pi_B', metadata: { ...raw.metadata, calmer_hold_generation: '2' },
      latest_charge: { ...raw.latest_charge, payment_intent: 'pi_B' } });
    const claim = vi.fn().mockResolvedValue(nextDispatch);
    expect(await startOrdinaryStripeLiveBookingHold(renewal, claim, old)).toMatchObject({ generation: 2, intentId: 'pi_B', captureBeforeMs });
    expect(claim).toHaveBeenCalledWith(nextDispatch);
    expect(mocks.create).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ off_session: true, capture_method: 'manual' }),
      expect.objectContaining({ idempotencyKey: expect.stringMatching(/:2$/) }));
  });

  it('rejects active old hold on attempted renewal and rejects test/captured/mismatched expanded provider evidence', async () => {
    const renewal = { ...input, savedAttempt: { ...first.next, generation: 2 } };
    expect(await startOrdinaryStripeLiveBookingHold(renewal, vi.fn(), linked)).toBeNull();
    expect(mocks.create).not.toHaveBeenCalled();
    for (const changed of [{ livemode: false }, { amount_received: 1 }, { customer: 'cus_B' },
      { latest_charge: { ...raw.latest_charge, payment_intent: 'pi_B' } }, { latest_charge: 'ch_A' }]) {
      mocks.retrieve.mockResolvedValueOnce({ ...raw, ...changed });
      expect(await readOrdinaryStripeLiveBookingHold(linked)).toBeNull();
    }
  });
});


describe('ordinary live hold final checkout (SDK fully mocked)', () => {
  function checkoutFixture(total = 2000) {
    const starts = now + 10_000;
    const ends = starts + 60_000;
    const clock = ends + 10_000;
    vi.setSystemTime(clock);
    const booking = { ...currentBooking, startsAtMs: starts };
    const consent = createOrdinaryBookingHoldConsent(booking, now - 30_000);
    const claim = planOrdinaryVisitBookingHold({ currentBooking: booking, savedConsent: consent, savedAttempt: undefined,
      providerHold: undefined, now, bookingState: 'pending' });
    if (claim.outcome !== 'claim_authorization') throw Error('fixture');
    const { bindingDigest, generation } = claim.next;
    const terms = { version: visitTotalReviewTermsVersion, visitId: booking.visitId, userId: booking.userId,
      bookingId: booking.proposalId, agreementId: uuid(5), approvalRevision: booking.quoteRevision, rateVersion: 'rate',
      acceptedAt: new Date(now).toISOString() };
    const basis = { ...terms, endedAtMs: ends, currency: 'usd', travelMinutes: 5, onSiteMinutes: 15,
      travelCents: 500, onSiteCents: total - 500, totalCents: total };
    const { version: _version, acceptedAt: _acceptedAt, ...basisFields } = basis;
    mocks.review.mockReturnValue({ approvedAt: new Date(ends + 500).toISOString(), basis: basisFields,
      view: { revision: 7, approval: 'approved' }, terms });
    vi.stubEnv('CALMER_ORDINARY_STRIPE_LIVE_BOOKING_HOLD_CAPTURE_ENABLED', 'true');
    const row: ReceiptRow = { id: booking.visitId, user_id: booking.userId, email: 'customer@example.invalid',
      updated_at: new Date(now).toISOString(), visit_scheduled_start: new Date(starts).toISOString(),
      visit_scheduled_end: new Date(ends).toISOString(), visit_change_request: null, intake_context: {
        operationalBookingPaymentMode: customerApprovedCheckoutMode, [visitTotalReviewTermsKey]: terms,
        [ordinaryBookedLiveCardKey]: { kind: 'ordinary_booked_live_card_v1', terms, card },
        [ordinaryLiveBookingHoldConsentKey]: consent,
        [ordinaryLiveBookingHoldAttemptKey]: { ...claim.next, intentId: 'pi_A', captureBeforeMs },
        [ordinaryLiveBookingHoldDispatchKey]: { bindingDigest, generation },
      } };
    const held = { ...raw, metadata: { ...raw.metadata, calmer_hold_digest: bindingDigest } };
    const paid = { ...held, status: 'succeeded', amount_capturable: 0, amount_received: 2000,
      latest_charge: { ...held.latest_charge, id: 'ch_A', captured: true, amount_captured: 2000,
        disputed: false, refunded: false, paid: true, status: 'succeeded' } };
    const request = { revision: 7, totalCents: total, authorizeExactCharge: true };
    return { row, held, paid, request };
  }

  it('captures once only after exact CAS and verifies independently; repeat only reads', async () => {
    const { row, held, paid, request } = checkoutFixture();
    mocks.retrieve.mockResolvedValueOnce(held).mockResolvedValue(paid);
    let saved = row;
    const claim = vi.fn(async expected => {
      expect(mocks.capture).not.toHaveBeenCalled();
      saved = { ...row, intake_context: { ...row.intake_context, [ordinaryLiveHoldFinalCaptureKey]: expected } };
      return saved;
    });
    expect(await captureOrdinaryStripeLiveBookingHold(row, ownerId, origin, request, claim)).toEqual({
      outcome: 'live_hold_capture_verified', totalCents: 2000, currency: 'usd',
    });
    expect(mocks.capture).toHaveBeenCalledExactlyOnceWith('pi_A', { amount_to_capture: 2000, final_capture: true },
      expect.objectContaining({ stripeAccount: 'acct_A', idempotencyKey: expect.stringMatching(/:live-final-capture$/) }));
    expect(mocks.retrieve).toHaveBeenCalledTimes(2);
    expect(await captureOrdinaryStripeLiveBookingHold(saved, ownerId, origin, request, claim)).toBeNull();
    expect(await readOrdinaryStripeLiveBookingHoldCapture(saved, ownerId, origin, request)).toMatchObject({ totalCents: 2000 });
    for (const unsafe of [{ ...paid, amount_received: 1999 },
      { ...paid, latest_charge: { ...paid.latest_charge, disputed: true } }]) {
      mocks.retrieve.mockResolvedValueOnce(unsafe);
      expect(await readOrdinaryStripeLiveBookingHoldCapture(saved, ownerId, origin, request)).toBeNull();
    }
    expect(mocks.capture).toHaveBeenCalledTimes(1);
  });

  it('stores only exact independently observed paid proof and recovers the safe receipt without a provider read', async () => {
    const { row, held, paid, request } = checkoutFixture();
    mocks.retrieve.mockResolvedValueOnce(held).mockResolvedValue(paid);
    let dispatched = row;
    await captureOrdinaryStripeLiveBookingHold(row, ownerId, origin, request, async expected => {
      dispatched = { ...row, intake_context: { ...row.intake_context, [ordinaryLiveHoldFinalCaptureKey]: expected } };
      return dispatched;
    });
    expect(readOrdinaryLiveHoldPaidCheckout(dispatched, ownerId, origin, Date.now())).toBeNull();
    const observed = await readOrdinaryStripeLiveBookingHoldCaptureWitness(dispatched, ownerId, origin, request);
    expect(observed).toMatchObject({ chargeId: 'ch_A', totalCents: 2000, stripeAccountId: 'acct_A' });
    for (const change of [{ totalCents: 1999 }, { generation: 2 }, { intentId: 'pi_B' }, { stripeAccountId: 'acct_B' },
      { verifiedAtMs: Date.now() + 1 }]) {
      expect(planOrdinaryLiveHoldPaidWitness(dispatched, ownerId, origin, { ...observed, ...change }, Date.now())).toBeNull();
    }
    const plan = planOrdinaryLiveHoldPaidWitness(dispatched, ownerId, origin, observed, Date.now());
    if (plan?.state !== 'new') throw Error('No saved witness plan');
    const saved = { ...dispatched, intake_context: plan.next };
    const callCount = mocks.retrieve.mock.calls.length;
    const receipt = readOrdinaryLiveHoldPaidCheckout(saved, ownerId, origin, Date.now());
    expect(receipt).toMatchObject({ revision: 7, basis: { totalCents: 2000 } });
    expect(JSON.stringify(receipt)).not.toMatch(/ch_A|pi_A|acct_A/);
    expect(mocks.retrieve).toHaveBeenCalledTimes(callCount);
    expect(planOrdinaryLiveHoldPaidWitness(saved, ownerId, origin, observed, Date.now())).toEqual({ state: 'unchanged' });
    const moved = { ...saved, visit_scheduled_start: new Date(Date.parse(saved.visit_scheduled_start) + 1).toISOString() };
    expect(readOrdinaryLiveHoldPaidCheckout(moved, ownerId, origin, Date.now())).toBeNull();
    expect(readOrdinaryLiveHoldPaidCheckout({ ...saved, intake_context: { ...saved.intake_context,
      [ordinaryLiveHoldPaidWitnessKey]: { ...observed, dispatchedAtMs: Date.now() - 999 } } }, ownerId, origin, Date.now())).toBeNull();
  });

  it('uses one exact settled hold for a separately authorized labor-only tip through one verified settlement', async () => {
    const { row, held, paid, request } = checkoutFixture();
    vi.stubEnv('CALMER_ORDINARY_PAID_TIP_PREPARATION_ENABLED', 'true');
    vi.stubEnv('CALMER_ORDINARY_PAID_TIP_EXECUTION_ENABLED', 'true');
    vi.stubEnv('CALMER_ORDINARY_STRIPE_LIVE_INTENT_SECRET_KEY', 'rk_live_FictionalTip');
    mocks.retrieve.mockResolvedValueOnce(held).mockResolvedValue(paid);
    let current = row;
    await captureOrdinaryStripeLiveBookingHold(row, ownerId, origin, request, async expected => {
      current = { ...row, intake_context: { ...row.intake_context, [ordinaryLiveHoldFinalCaptureKey]: expected } };
      return current;
    });
    const observed = await readOrdinaryStripeLiveBookingHoldCaptureWitness(current, ownerId, origin, request);
    const stored = planOrdinaryLiveHoldPaidWitness(current, ownerId, origin, observed, Date.now());
    if (stored?.state !== 'new') throw Error('No saved hold witness');
    const choice = { paymentRevision: 7, percent: 7, tipCents: 105 };
    const selectedAt = new Date().toISOString();
    current = { ...current, intake_context: { ...stored.next, operationalVisitTip: { percent: 7, cents: 105, selectedAt } } };
    const save = vi.fn(async intake_context => (current = { ...current, intake_context }));
    expect(await prepareOrdinaryPaidTip(current, ownerId, origin, save, () => true)).toBeNull();
    expect(mocks.create).not.toHaveBeenCalled();
    expect(planOrdinaryPaidTipAuthorization(current, ownerId, Date.now(), { ...choice, tipCents: 140, authorizeExactTip: true }, origin)).toBeNull();
    expect(planOrdinaryPaidTipAuthorization(current, ownerId, Date.now(), { ...choice, authorizeExactTip: true }, 'https://other.invalid')).toBeNull();
    const mixed = { ...current, intake_context: { ...current.intake_context, [ordinaryUnconfirmedStripeKey]: {} } };
    expect(planOrdinaryPaidTipAuthorization(mixed, ownerId, Date.now(), { ...choice, authorizeExactTip: true }, origin)).toBeNull();
    const auth = planOrdinaryPaidTipAuthorization(current, ownerId, Date.now(), { ...choice, authorizeExactTip: true }, origin);
    if (auth?.state !== 'new') throw Error('No tip authorization');
    await save(auth.next);
    mocks.retrieve.mockResolvedValueOnce({ ...paid, latest_charge: { ...paid.latest_charge, refunded: true, amount_refunded: 100 } });
    expect(await prepareOrdinaryPaidTip(current, ownerId, origin, save, () => true)).toBeNull();
    expect(mocks.create).not.toHaveBeenCalled();
    mocks.create.mockResolvedValue({ id: 'pi_Tip', livemode: true });
    const tip = () => ({ ...paid, id: 'pi_Tip', capture_method: 'automatic', amount: 105,
      status: 'requires_confirmation', amount_received: 0, latest_charge: null, metadata: mocks.create.mock.calls[0][0].metadata });
    mocks.retrieve.mockImplementation(async id => id === 'pi_A' ? paid
      : mocks.confirm.mock.calls.length ? { ...tip(), status: 'succeeded', amount_received: 105,
        latest_charge: { ...paid.latest_charge, id: 'ch_Tip', payment_intent: 'pi_Tip', amount: 105,
          amount_captured: 105, created: Math.floor(Date.now() / 1000) } } : tip());
    const link = await prepareOrdinaryPaidTip(current, ownerId, origin, save, () => true);
    expect(link).toMatchObject({ intentId: 'pi_Tip' });
    expect(mocks.create).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ amount: 105, confirm: false,
      customer: 'cus_A', payment_method: 'pm_A' }), expect.objectContaining({ stripeAccount: 'acct_A' }));
    expect(mocks.confirm).not.toHaveBeenCalled();
    expect(await executeOrdinaryPaidTip(current, ownerId, origin, link, { ...choice, confirmExactTip: true }, save, () => true))
      .toEqual({ status: 'paid', tipCents: 105 });
    expect(current.intake_context[ordinaryPaidTipExecutionDispatchKey]).toMatchObject({ intentId: 'pi_Tip', tipCents: 105 });
    expect(await executeOrdinaryPaidTip(current, ownerId, origin, link, { ...choice, confirmExactTip: true }, save, () => true)).toBeNull();
    expect(mocks.confirm).toHaveBeenCalledTimes(1);
    expect(mocks.capture).toHaveBeenCalledTimes(1);
  });

  it('authorizes the full larger amount only with consent, releases original with no funds taken, then separately captures once', async () => {
    const { row, held, request: quoted } = checkoutFixture(6200);
    const request = { ...quoted, acknowledgeHoldOverlap: true };
    vi.stubEnv('CALMER_ORDINARY_STRIPE_LIVE_BOOKING_HOLD_REPLACEMENT_ENABLED', 'true');
    let saved = row;
    const save = (record: unknown) => {
      saved = { ...saved, intake_context: { ...saved.intake_context, [ordinaryLiveHoldReplacementKey]: record } };
      return saved;
    };
    const claim = vi.fn(async expected => save(expected));
    const released = { ...held, status: 'canceled', amount_capturable: 0, canceled_at: Date.now() / 1000,
      cancellation_reason: 'requested_by_customer', latest_charge: null };
    let replacement: Record<string, unknown> = {};
    mocks.create.mockImplementationOnce(async input => {
      replacement = { ...held, id: 'pi_B', amount: 6200, amount_capturable: 6200, metadata: input.metadata,
        latest_charge: { ...held.latest_charge, payment_intent: 'pi_B', amount: 6200 } };
      return replacement;
    });
    mocks.retrieve.mockResolvedValue(held);
    expect(await startOrdinaryLiveHoldReplacement(row, ownerId, origin, quoted, claim)).toBeNull();
    expect(mocks.create).not.toHaveBeenCalled();
    const started = await startOrdinaryLiveHoldReplacement(row, ownerId, origin, request, claim);
    expect(started).toMatchObject({ replacementIntentId: 'pi_B', originalReleasedAtMs: null });
    expect(mocks.create).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ amount: 6200, capture_method: 'manual' }),
      expect.objectContaining({ stripeAccount: 'acct_A' }));
    save(started);
    expect(await captureOrdinaryLiveHoldReplacement(saved, ownerId, origin, request, claim)).toBeNull();
    expect(mocks.capture).not.toHaveBeenCalled();
    mocks.retrieve.mockResolvedValueOnce(replacement).mockResolvedValueOnce(held).mockResolvedValueOnce(released);
    mocks.cancel.mockImplementationOnce(async () => { throw Error('lost response'); });
    const release = await releaseOrdinaryLiveHoldForReplacement(saved, ownerId, origin, request, claim);
    expect(release).toMatchObject({ originalReleasedAtMs: Date.now() });
    expect(mocks.cancel).toHaveBeenCalledExactlyOnceWith('pi_A', { cancellation_reason: 'requested_by_customer' },
      expect.objectContaining({ stripeAccount: 'acct_A' }));
    save(release);
    mocks.retrieve.mockResolvedValueOnce({ ...released, amount_received: 1 }).mockResolvedValueOnce(replacement);
    expect(await captureOrdinaryLiveHoldReplacement(saved, ownerId, origin, request, claim)).toBeNull();
    expect(mocks.capture).not.toHaveBeenCalled();
    const paid = { ...replacement, status: 'succeeded', amount_capturable: 0, amount_received: 6200,
      latest_charge: { ...(replacement.latest_charge as object), id: 'ch_B', captured: true, amount_captured: 6200,
        disputed: false, refunded: false, paid: true, status: 'succeeded' } };
    mocks.retrieve.mockResolvedValueOnce(released).mockResolvedValueOnce(replacement).mockResolvedValueOnce(released).mockResolvedValueOnce(paid);
    expect(await captureOrdinaryLiveHoldReplacement(saved, ownerId, origin, request, claim)).toMatchObject({ totalCents: 6200, chargeId: 'ch_B' });
    expect(mocks.capture).toHaveBeenCalledExactlyOnceWith('pi_B', { amount_to_capture: 6200, final_capture: true },
      expect.objectContaining({ stripeAccount: 'acct_A' }));
    expect(await captureOrdinaryLiveHoldReplacement(saved, ownerId, origin, request, claim)).toBeNull();
    mocks.retrieve.mockResolvedValueOnce(released).mockResolvedValueOnce({ ...paid, amount_received: 6100 });
    expect(await readOrdinaryLiveHoldReplacementSettlement(saved, ownerId, origin, request)).toBeNull();
    expect(mocks.capture).toHaveBeenCalledTimes(1);
  });

  it('never captures wrong/over-policy totals, routes with competing intents, or unverified claims', async () => {
    const { row, held, request } = checkoutFixture();
    mocks.retrieve.mockResolvedValue(held);
    const claim = vi.fn().mockResolvedValue(null);
    for (const changed of [{ totalCents: 5001 }, { totalCents: 2100 }, { authorizeExactCharge: false }, { revision: 8 }])
      expect(await captureOrdinaryStripeLiveBookingHold(row, ownerId, origin, { ...request, ...changed }, claim)).toBeNull();
    expect(await captureOrdinaryStripeLiveBookingHold({ ...row, intake_context: { ...row.intake_context,
      [ordinaryUnconfirmedStripeKey]: {} } }, ownerId, origin, request, claim)).toBeNull();
    expect(mocks.retrieve).not.toHaveBeenCalled();
    expect(await captureOrdinaryStripeLiveBookingHold(row, ownerId, origin, request, claim)).toBeNull();
    expect(claim).toHaveBeenCalledTimes(1);
    expect(mocks.capture).not.toHaveBeenCalled();
  });
});
