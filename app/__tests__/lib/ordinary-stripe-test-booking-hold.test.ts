import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { advanceOrdinaryStripeTestBookingHoldReplacement, readOrdinaryStripeTestBookingHoldReplacementCapture,
  type TestHoldReplacementStep, prepareOrdinaryStripeTestHoldTip, readPreparedOrdinaryStripeTestHoldTip,
  readOrdinaryStripeTestTipIssuerHandoff, executeOrdinaryStripeTestHoldTip, planOrdinaryStripeTestHoldTipConfirmation, readSettledOrdinaryStripeTestHoldTip, startOrdinaryStripeTestBookingHoldReplacement, recoverOrdinaryStripeTestBookingHoldReplacement, captureOrdinaryStripeTestBookingHold, readOrdinaryStripeTestBookingHoldCapture, startOrdinaryStripeTestBookingHold, readOrdinaryStripeTestBookingHold, recoverOrdinaryStripeTestBookingHold, readOrdinaryStripeTestBookingHoldIssuerHandoff } from '@/lib/ordinary-stripe-test-booking-hold';
import { planOrdinaryVisitBookingHold, stageOrdinaryTestHoldCapture, ordinaryTestHoldTipBase, ordinaryTestHoldCaptureDispatchSchema, type OrdinaryTestHoldCaptureDispatch } from '@/lib/ordinary-visit-booking-hold';

const mocks = vi.hoisted(() => ({ settings: vi.fn(), link: vi.fn(), method: vi.fn(), read: vi.fn(),
  create: vi.fn(), capture: vi.fn(), confirm: vi.fn(), list: vi.fn(), cancel: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('stripe', () => ({ default: class {
  customers = { retrievePaymentMethod: mocks.method };
  paymentIntents = { create: mocks.create, retrieve: mocks.read, capture: mocks.capture, confirm: mocks.confirm, list: mocks.list, cancel: mocks.cancel };
} }));
vi.mock('@/lib/ordinary-stripe-test-card-setup-settings', () => ({ readOrdinaryStripeTestCardSetupSettings: mocks.settings }));
vi.mock('@/lib/ordinary-booking-stripe-customer-link-loader', () => ({ loadOrdinaryStripeCustomerLink: mocks.link }));

const now = Date.parse('2026-12-12T02:20:00Z');
const uuid = (n: number) => '00000000-0000-4000-8000-00000000000' + n;
const ownerId = uuid(4);
const origin = 'https://feature.example.test';
const card = { mode: 'test', stripeAccountId: 'acct_A', stripeCustomerId: 'cus_A', paymentMethodId: 'pm_A' };
const currentBooking = { visitId: uuid(1), userId: uuid(2), proposalId: uuid(3), quoteRevision: 2, startsAtMs: now + 10 * 86_400_000, card };
const savedConsent = { booking: currentBooking, policy: 'visit_booking_hold_v1', amountCents: 5000, currency: 'usd', acceptedAtMs: now - 500, renewAfterExpiry: true };
const first = planOrdinaryVisitBookingHold({ currentBooking, savedConsent, now, bookingState: 'pending', savedAttempt: undefined, providerHold: undefined });
if (first.outcome !== 'claim_authorization') throw Error('Invalid booking hold fixture');
const input = { origin, ownerId, currentBooking, savedConsent, savedAttempt: first.next };
const expiry = now + 6 * 86_400_000;
const metadata = { calmer_purpose: 'ordinary_booking_hold_test_v1', calmer_hold_digest: first.next.bindingDigest, calmer_hold_generation: '1' };
const stripe = {
  id: 'pi_Hold', object: 'payment_intent', livemode: false, amount: 5000, amount_received: 0, currency: 'usd',
  capture_method: 'manual', confirmation_method: 'automatic', customer: 'cus_A', payment_method: 'pm_A', payment_method_types: ['card'],
  status: 'requires_capture', amount_capturable: 5000, cancellation_reason: null, canceled_at: null, metadata,
  client_secret: 'never-return-this',
  latest_charge: { object: 'charge', livemode: false, payment_intent: 'pi_Hold', payment_method: 'pm_A', amount: 5000,
    currency: 'usd', captured: false, amount_captured: 0, payment_method_details: { type: 'card', card: { capture_before: expiry / 1000 } } },
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(now);
  vi.stubEnv('CALMER_ORDINARY_STRIPE_TEST_BOOKING_HOLD_ENABLED', 'true');
  vi.stubEnv('CALMER_ORDINARY_STRIPE_TEST_BOOKING_HOLD_SECRET_KEY', 'rk_test_Fictional');
  mocks.settings.mockReturnValue({ origin, ownerId, stripeAccountId: 'acct_A' });
  mocks.link.mockResolvedValue({ customerId: 'cus_A' });
  mocks.method.mockResolvedValue({ id: 'pm_A', object: 'payment_method', livemode: false, type: 'card', customer: 'cus_A',
    card: { exp_month: 12, exp_year: 2028 } });
  mocks.create.mockResolvedValue(stripe);
  mocks.read.mockResolvedValue(stripe);
});
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

it('authorizes only the saved test hold claim, and returns only normalized uncaptured evidence', async () => {
  const guard = vi.fn(async () => true);
  const saved = await startOrdinaryStripeTestBookingHold(input, guard);
  expect(saved).toMatchObject({ intentId: 'pi_Hold', status: 'requires_capture', captureBeforeMs: expiry, amountReceived: 0 });
  expect(JSON.stringify(saved)).not.toContain('never-return-this');
  expect(mocks.link).toHaveBeenCalledWith({ userId: uuid(2), stripeAccountId: 'acct_A', mode: 'test' }, 'ordinary-test-preview');
  expect(mocks.method).toHaveBeenCalledWith('cus_A', 'pm_A', { stripeAccount: 'acct_A' });
  expect(mocks.create).toHaveBeenCalledOnce();
  expect(guard).toHaveBeenCalledOnce();
  expect(mocks.create).toHaveBeenCalledWith({
    amount: 5000, currency: 'usd', capture_method: 'manual', confirmation_method: 'automatic',
    customer: 'cus_A', payment_method: 'pm_A', payment_method_types: ['card'], confirm: true, metadata,
    expand: ['latest_charge'], use_stripe_sdk: true, return_url: origin + '/my-visits?visit=' + uuid(1),
  }, { stripeAccount: 'acct_A', idempotencyKey: first.idempotencyKey });
  expect(mocks.capture).not.toHaveBeenCalled();
});

it('never submits without the test flags, correct account/card, and fresh write permission', async () => {
  const can = vi.fn(async () => false);
  vi.stubEnv('CALMER_ORDINARY_STRIPE_TEST_BOOKING_HOLD_ENABLED', 'false');
  expect(await startOrdinaryStripeTestBookingHold(input, can)).toBeNull();
  vi.stubEnv('CALMER_ORDINARY_STRIPE_TEST_BOOKING_HOLD_ENABLED', 'true');
  vi.stubEnv('CALMER_ORDINARY_STRIPE_TEST_BOOKING_HOLD_SECRET_KEY', 'rk_live_NotAllowed');
  expect(await startOrdinaryStripeTestBookingHold(input, can)).toBeNull();
  vi.stubEnv('CALMER_ORDINARY_STRIPE_TEST_BOOKING_HOLD_SECRET_KEY', 'rk_test_Fictional');
  expect(await startOrdinaryStripeTestBookingHold({ ...input, origin: 'https://other.example.test' }, can)).toBeNull();
  expect(mocks.link).not.toHaveBeenCalled();
  mocks.method.mockResolvedValueOnce({ type: 'card', customer: 'cus_B' });
  expect(await startOrdinaryStripeTestBookingHold(input, can)).toBeNull();
  expect(can).not.toHaveBeenCalled();
  expect(await startOrdinaryStripeTestBookingHold(input, can)).toBeNull();
  expect(mocks.create).not.toHaveBeenCalled();
  vi.setSystemTime(now + 21 * 60 * 60 * 1000);
  expect(await startOrdinaryStripeTestBookingHold(input, async () => true)).toBeNull();
  expect(mocks.create).not.toHaveBeenCalled();
});

it('uses an exact linked read for bank checks and expiration, never to submit again', async () => {
  const old = { ...input, savedAttempt: { ...first.next, intentId: 'pi_Hold', captureBeforeMs: expiry } };
  mocks.read.mockResolvedValueOnce({ ...stripe, status: 'requires_action', amount_capturable: 0, latest_charge: null });
  expect(await readOrdinaryStripeTestBookingHold(old)).toMatchObject({ status: 'requires_action', captureBeforeMs: null });
  expect(mocks.read).toHaveBeenCalledWith('pi_Hold', { expand: ['latest_charge'] }, { stripeAccount: 'acct_A' });
  for (const bad of [{ livemode: true }, { id: 'pi_Other' }, { amount_received: 5000 }, { capture_method: 'automatic' },
    { latest_charge: { ...stripe.latest_charge, captured: true } }, { latest_charge: null }]) {
    mocks.read.mockResolvedValueOnce({ ...stripe, ...bad });
    expect(await readOrdinaryStripeTestBookingHold(old)).toBeNull();
  }
  vi.setSystemTime(expiry);
  mocks.read.mockResolvedValueOnce({ ...stripe, status: 'canceled', amount_capturable: 0,
    cancellation_reason: 'automatic', canceled_at: expiry / 1000, latest_charge: null });
  const canceled = await readOrdinaryStripeTestBookingHold(old);
  const renewal = planOrdinaryVisitBookingHold({ currentBooking, savedConsent, bookingState: 'confirmed',
    savedAttempt: old.savedAttempt, providerHold: canceled, now: expiry });
  expect(renewal).toMatchObject({ outcome: 'claim_authorization', next: { generation: 2 } });
  expect(mocks.create).not.toHaveBeenCalled();
  if (renewal.outcome !== 'claim_authorization') throw Error('Expected renewal');
  mocks.create.mockRejectedValueOnce(new Error('issuer requested a customer present'));
  expect(await startOrdinaryStripeTestBookingHold({ ...input, savedAttempt: renewal.next }, async () => true)).toBeNull();
  expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({ off_session: true, capture_method: 'manual' }),
    { stripeAccount: 'acct_A', idempotencyKey: renewal.idempotencyKey });
  expect(mocks.create).toHaveBeenCalledOnce();
  expect(mocks.capture).not.toHaveBeenCalled();
});

it('recovers an interrupted hold only from one exact generation and a separate Stripe test read', async () => {
  const listed = { id: stripe.id, created: now / 1000, livemode: false, metadata };
  const older = { ...listed, id: 'pi_Older', metadata: { ...metadata, calmer_hold_generation: '0' } };
  mocks.list.mockResolvedValue({ object: 'list', has_more: false, data: [listed, older] });
  mocks.read.mockResolvedValue({ ...stripe, created: listed.created });
  const observed = await recoverOrdinaryStripeTestBookingHold(input);
  expect(observed).toMatchObject({ intentId: stripe.id, status: 'requires_capture', captureBeforeMs: expiry });
  expect(JSON.stringify(observed)).not.toContain('never-return-this');
  expect(mocks.list).toHaveBeenCalledWith({ customer: 'cus_A', limit: 20,
    created: { gte: listed.created, lte: listed.created } }, { stripeAccount: 'acct_A' });
  expect(mocks.read).toHaveBeenCalledExactlyOnceWith(stripe.id, { expand: ['latest_charge'] }, { stripeAccount: 'acct_A' });
  for (const page of [
    { object: 'list', has_more: true, data: [listed] },
    { object: 'list', has_more: false, data: [listed, { ...listed, id: 'pi_Duplicate', livemode: true }] },
    { object: 'list', has_more: false, data: [{ ...listed, created: listed.created - 1 }] },
    { object: 'list', has_more: false, data: [older] },
  ]) {
    mocks.list.mockResolvedValueOnce(page);
    expect(await recoverOrdinaryStripeTestBookingHold(input)).toBeNull();
  }
  expect(mocks.read).toHaveBeenCalledOnce();
  mocks.read.mockResolvedValueOnce({ ...stripe, created: listed.created, customer: 'cus_Other' });
  expect(await recoverOrdinaryStripeTestBookingHold(input)).toBeNull();
  mocks.link.mockResolvedValueOnce({ customerId: 'cus_Other' });
  const calls = mocks.list.mock.calls.length;
  expect(await recoverOrdinaryStripeTestBookingHold(input)).toBeNull();
  expect(mocks.list).toHaveBeenCalledTimes(calls);
  expect(mocks.create).not.toHaveBeenCalled();
  expect(mocks.capture).not.toHaveBeenCalled();
  expect(mocks.cancel).not.toHaveBeenCalled();
});

it('hands only the exact pending test challenge to Stripe.js, without creating or capturing', async () => {
  const linked = { ...input, savedAttempt: { ...first.next, intentId: 'pi_Hold' } };
  const challenge = { ...stripe, status: 'requires_action', amount_capturable: 0, latest_charge: null,
    next_action: { type: 'use_stripe_sdk' }, client_secret: 'pi_Hold_secret_Fictional' };
  vi.stubEnv('CALMER_ORDINARY_STRIPE_TEST_BOOKING_HOLD_PUBLISHABLE_KEY', 'pk_live_NotAllowed');
  expect(await readOrdinaryStripeTestBookingHoldIssuerHandoff(linked, 2)).toBeNull();
  expect(mocks.read).not.toHaveBeenCalled();
  vi.stubEnv('CALMER_ORDINARY_STRIPE_TEST_BOOKING_HOLD_PUBLISHABLE_KEY', 'pk_test_Fictional');
  mocks.read.mockResolvedValueOnce(challenge);
  expect(await readOrdinaryStripeTestBookingHoldIssuerHandoff(linked, 2)).toEqual({
    outcome: 'verify_test_hold_with_bank', revision: 2, amountCents: 5000,
    account: 'acct_A', publishableKey: 'pk_test_Fictional', clientSecret: 'pi_Hold_secret_Fictional',
  });
  for (const changed of [{ livemode: true }, { customer: 'cus_Other' }, { amount: 5100 },
    { client_secret: 'pi_Other_secret_Fictional' }, { next_action: { type: 'redirect_to_url' } }]) {
    mocks.read.mockResolvedValueOnce({ ...challenge, ...changed });
    expect(await readOrdinaryStripeTestBookingHoldIssuerHandoff(linked, 2)).toBeNull();
  }
  expect(await readOrdinaryStripeTestBookingHoldIssuerHandoff(linked, 2)).toBeNull();
  expect(mocks.create).not.toHaveBeenCalled();
  expect(mocks.capture).not.toHaveBeenCalled();
});


describe('test-only capture of the exact booking hold', () => {
  const checkoutAt = currentBooking.startsAtMs + 60_000;
  const deadline = checkoutAt + 30 * 60_000;
  const linked = { ...input, savedAttempt: { ...first.next, intentId: 'pi_Hold', captureBeforeMs: deadline } };
  const checkout = { approvedBasis: {
    visitId: currentBooking.visitId, userId: currentBooking.userId, bookingId: currentBooking.proposalId,
    agreementId: uuid(5), approvalRevision: 2, currency: 'usd', rateVersion: 'visit-travel-work-v2',
    endedAtMs: checkoutAt, travelMinutes: 5, onSiteMinutes: 20, travelCents: 500, onSiteCents: 2000, totalCents: 2500,
  }, approvedAtMs: checkoutAt, authorizedTotalCents: 2500, settlementState: 'none' } as const;
  const active = { ...stripe, latest_charge: { ...stripe.latest_charge,
    payment_method_details: { type: 'card', card: { capture_before: deadline / 1000 } } } };
  const captured = { ...stripe, status: 'succeeded', amount_received: 2500, amount_capturable: 0,
    latest_charge: { ...stripe.latest_charge, captured: true, amount_captured: 2500, refunded: false, amount_refunded: 0 } };

  beforeEach(() => {
    vi.setSystemTime(checkoutAt);
    vi.stubEnv('CALMER_ORDINARY_STRIPE_TEST_BOOKING_HOLD_CAPTURE_ENABLED', 'true');
    mocks.read.mockResolvedValueOnce(active).mockResolvedValueOnce(captured);
  });

  it('captures the approved amount once only after winning dispatch, then checks a fresh read for success', async () => {
    const dispatch = vi.fn(async () => true);
    expect(await captureOrdinaryStripeTestBookingHold(linked, checkout, dispatch)).toEqual({
      outcome: 'test_hold_capture_verified', totalCents: 2500, releasedRemainderCents: 2500,
    });
    expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ intentId: 'pi_Hold', generation: 1, totalCents: 2500 }),
      expect.objectContaining({ intentId: 'pi_Hold', generation: 1, basis: checkout.approvedBasis }));
    expect(mocks.capture).toHaveBeenCalledExactlyOnceWith('pi_Hold', { amount_to_capture: 2500, final_capture: true },
      { stripeAccount: 'acct_A', idempotencyKey: first.idempotencyKey + ':final-capture' });
    expect(mocks.read).toHaveBeenCalledTimes(2);
    expect(mocks.create).not.toHaveBeenCalled();
    expect(await captureOrdinaryStripeTestBookingHold(linked, { ...checkout, settlementState: 'started' }, dispatch)).toBeNull();
    expect(mocks.capture).toHaveBeenCalledOnce();
  });

  it('does not capture when disabled, the dispatch was already claimed, or the read goes stale', async () => {
    const dispatch = vi.fn(async () => false);
    vi.stubEnv('CALMER_ORDINARY_STRIPE_TEST_BOOKING_HOLD_CAPTURE_ENABLED', 'false');
    expect(await captureOrdinaryStripeTestBookingHold(linked, checkout, dispatch)).toBeNull();
    expect(mocks.read).not.toHaveBeenCalled();
    vi.stubEnv('CALMER_ORDINARY_STRIPE_TEST_BOOKING_HOLD_CAPTURE_ENABLED', 'true');
    expect(await captureOrdinaryStripeTestBookingHold(linked, checkout, dispatch)).toBeNull();
    mocks.read.mockReset().mockResolvedValue(active);
    dispatch.mockImplementationOnce(async () => { vi.setSystemTime(checkoutAt + 60_000); return true; });
    expect(await captureOrdinaryStripeTestBookingHold(linked, checkout, dispatch)).toBeNull();
    expect(mocks.capture).not.toHaveBeenCalled();
  });

  it('recovers a lost capture reply by reading only the exact saved dispatch, even after expiry', async () => {
    let dispatch: OrdinaryTestHoldCaptureDispatch | undefined;
    mocks.capture.mockRejectedValueOnce(new Error('connection was interrupted'));
    expect(await captureOrdinaryStripeTestBookingHold(linked, checkout, async (_plan, record) => {
      dispatch = record;
      return true;
    })).toBeNull();
    if (!dispatch) throw Error('Expected a dispatch to be staged');
    vi.setSystemTime(deadline + 10);
    const started = { ...checkout, settlementState: 'started' } as const;
    expect(await readOrdinaryStripeTestBookingHoldCapture(linked, started, { ...dispatch, generation: 2 })).toBeNull();
    expect(await readOrdinaryStripeTestBookingHoldCapture(linked, checkout, dispatch)).toBeNull();
    expect(await readOrdinaryStripeTestBookingHoldCapture(linked, {
      ...started, approvedBasis: { ...checkout.approvedBasis, agreementId: uuid(6) },
    }, dispatch)).toBeNull();
    expect(mocks.read).toHaveBeenCalledOnce();
    expect(await readOrdinaryStripeTestBookingHoldCapture(linked, started, dispatch)).toEqual({
      outcome: 'test_hold_capture_verified', totalCents: 2500, releasedRemainderCents: 2500,
    });
    expect(mocks.read).toHaveBeenLastCalledWith('pi_Hold', { expand: ['latest_charge'] }, { stripeAccount: 'acct_A' });
    expect(mocks.capture).toHaveBeenCalledOnce();
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it('prepares a separate test tip and verifies settlement only with an exact confirmation claim and paid charge', async () => {
    vi.stubEnv('CALMER_ORDINARY_STRIPE_TEST_BOOKING_HOLD_TIP_ENABLED', 'true');
    vi.stubEnv('CALMER_ORDINARY_STRIPE_TEST_BOOKING_HOLD_TIP_PAYMENT_ENABLED', 'true');
    const baseDispatch = stageOrdinaryTestHoldCapture({ ...linked, checkout, now: Date.now() });
    if (!baseDispatch) throw new Error('Missing checkout dispatch');
    const started = { ...checkout, settlementState: 'started' } as const;
    const verifiedBase = { kind: 'original', capture: baseDispatch } as const;
    const base = ordinaryTestHoldTipBase(checkout.approvedBasis, checkout.approvedAtMs, ordinaryTestHoldCaptureDispatchSchema.parse(baseDispatch));
    const choice = { base, percent: 7, cents: 140 };
    const durable = vi.fn(async (_dispatch: unknown) => true);
    expect(await prepareOrdinaryStripeTestHoldTip(linked, started, verifiedBase, { ...choice, percent: 0, cents: 0 }, durable)).toBeNull();
    expect(await prepareOrdinaryStripeTestHoldTip(linked, started, verifiedBase, { ...choice, cents: 175 }, durable)).toBeNull();
    expect(mocks.read).not.toHaveBeenCalled();
    mocks.read.mockReset().mockResolvedValue(captured);
    expect(await prepareOrdinaryStripeTestHoldTip(linked, started, verifiedBase, choice, async () => false)).toBeNull();
    expect(mocks.create).not.toHaveBeenCalled();
    mocks.create.mockImplementationOnce(async request => {
      mocks.read.mockResolvedValueOnce({ ...stripe, id: 'pi_Tip', amount: 140, amount_capturable: 0, status: 'requires_confirmation',
        capture_method: 'automatic', latest_charge: null, metadata: request.metadata });
      return { id: 'pi_Tip', livemode: false };
    });
    expect(await prepareOrdinaryStripeTestHoldTip(linked, started, verifiedBase, choice, durable))
      .toMatchObject({ dispatch: { ...choice, baseIntentId: 'pi_Hold' }, tipIntentId: 'pi_Tip' });
    expect(durable).toHaveBeenCalledOnce();
    expect(mocks.create).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      amount: 140, confirm: false, capture_method: 'automatic', payment_method: 'pm_A', customer: 'cus_A',
    }), { stripeAccount: 'acct_A', idempotencyKey: expect.stringMatching(/^calmer-test-hold-tip-v1:[a-f0-9]{64}$/) });
    expect(mocks.read).toHaveBeenLastCalledWith('pi_Tip', { stripeAccount: 'acct_A' });
    expect(mocks.capture).not.toHaveBeenCalled();
    expect(mocks.cancel).not.toHaveBeenCalled();
    const dispatch = durable.mock.calls[0][0];
    const metadata = mocks.create.mock.calls[0][0].metadata;
    const created = checkoutAt / 1000;
    const candidate = { id: 'pi_Tip', created, metadata, livemode: false };
    const pending = { ...stripe, ...candidate, amount: 140, amount_capturable: 0, status: 'requires_confirmation',
      capture_method: 'automatic', latest_charge: null };
    mocks.list.mockResolvedValueOnce({ object: 'list', has_more: false, data: [candidate, { ...candidate, id: 'pi_Ambiguous' }] });
    expect(await readPreparedOrdinaryStripeTestHoldTip(linked, started, verifiedBase, choice, { dispatch, tipIntentId: null })).toBeNull();
    mocks.list.mockResolvedValueOnce({ object: 'list', has_more: false, data: [candidate] });
    mocks.read.mockImplementation(async id => id === 'pi_Tip' ? pending : captured);
    expect(await readPreparedOrdinaryStripeTestHoldTip(linked, started, verifiedBase, choice, { dispatch, tipIntentId: null }))
      .toMatchObject({ tipIntentId: 'pi_Tip' });
    expect(mocks.list).toHaveBeenLastCalledWith({ customer: 'cus_A', created: { gte: created, lte: created + 60 }, limit: 20 },
      { stripeAccount: 'acct_A' });
    expect(mocks.create).toHaveBeenCalledOnce();
    const stored = { dispatch, tipIntentId: 'pi_Tip' };
    const explicit = { confirmExactTestTip: true, percent: 7, tipCents: 140 };
    const plan = (request: unknown, prepared: unknown = stored) =>
      planOrdinaryStripeTestHoldTipConfirmation(linked, started, verifiedBase, choice, prepared, request);
    expect(plan(explicit)).toBeNull(); // Separate switch is off by default.
    vi.stubEnv('CALMER_ORDINARY_STRIPE_TEST_BOOKING_HOLD_TIP_CONFIRMATION_ENABLED', 'true');
    expect(plan({ ...explicit, confirmExactTestTip: false })).toBeNull();
    expect(plan({ ...explicit, tipCents: 141 })).toBeNull();
    expect(plan(explicit, { ...stored, tipIntentId: 'pi_Hold' })).toBeNull();
    const claim = plan(explicit);
    if (!claim) throw new Error('Missing exact confirmation claim');
    expect(claim).toMatchObject({ tipCents: 140, tipIntentId: 'pi_Tip', preparationKey: metadata.calmer_hold_tip_key });
    const verify = (evidence: unknown = claim) => readSettledOrdinaryStripeTestHoldTip(linked, started, verifiedBase, choice, stored, evidence);
    mocks.read.mockClear();
    expect(await verify({ ...claim, tipIntentId: 'pi_Other' })).toBeNull();
    expect(mocks.read).not.toHaveBeenCalled();
    expect(await verify()).toBeNull(); // Still needs confirmation at the provider.
    const paid = { ...pending, status: 'succeeded', amount_received: 140, latest_charge: {
      id: 'ch_Tip', object: 'charge', livemode: false, payment_intent: 'pi_Tip', payment_method: 'pm_A', customer: 'cus_A',
      amount: 140, amount_captured: 140, currency: 'usd', captured: true, paid: true, refunded: false, amount_refunded: 0,
      status: 'succeeded', disputed: false, created,
    } };
    for (const patch of [{ amount_captured: 100 }, { amount_refunded: 1 }, { disputed: true },
      { livemode: true }, { customer: 'cus_Foreign' }, { created: created - 1 }]) {
      mocks.read.mockImplementation(async id => id === 'pi_Tip' ? { ...paid, latest_charge: { ...paid.latest_charge, ...patch } } : captured);
      expect(await verify()).toBeNull();
    }
    const settle = (lock: () => Promise<boolean>) => executeOrdinaryStripeTestHoldTip(linked, started, verifiedBase, choice, stored, claim, lock);
    const lock = vi.fn(async () => false);
    mocks.read.mockImplementation(async id => id === 'pi_Tip' ? pending : captured);
    expect(await settle(lock)).toBeNull();
    expect(lock).not.toHaveBeenCalled();
    vi.stubEnv('CALMER_ORDINARY_STRIPE_TEST_BOOKING_HOLD_TIP_EXECUTION_ENABLED', 'true');
    expect(await settle(lock)).toBeNull();
    expect(lock).toHaveBeenCalledOnce();
    expect(mocks.confirm).not.toHaveBeenCalled();
    lock.mockResolvedValueOnce(true);
    mocks.confirm.mockResolvedValueOnce(paid); // Response alone must not mark it paid.
    expect(await settle(lock)).toBeNull();
    expect(mocks.confirm).toHaveBeenCalledExactlyOnceWith('pi_Tip', { error_on_requires_action: true },
      { stripeAccount: 'acct_A', idempotencyKey: metadata.calmer_hold_tip_key + ':confirm' });
    lock.mockResolvedValueOnce(true);
    mocks.confirm.mockImplementationOnce(async () => {
      mocks.read.mockImplementation(async id => id === 'pi_Tip' ? paid : captured);
      throw Error('lost response');
    });
    expect(await settle(lock)).toBeNull();
    expect(await settle(lock)).toBeNull();
    expect(mocks.confirm).toHaveBeenCalledTimes(2);
    mocks.read.mockImplementation(async id => id === 'pi_Tip' ? paid : captured);
    expect(await verify()).toEqual({ outcome: 'test_hold_tip_settlement_verified', tipCents: 140 });
    expect(mocks.read).toHaveBeenLastCalledWith('pi_Tip', { expand: ['latest_charge'] }, { stripeAccount: 'acct_A' });
    expect(mocks.create).toHaveBeenCalledOnce();
    expect(mocks.capture).not.toHaveBeenCalled();
    expect(mocks.cancel).not.toHaveBeenCalled();

    const marker = { ...claim, kind: 'ordinary_test_hold_tip_execution_v1', startedAtMs: checkoutAt };
    const readHandoff = (saved: unknown = marker) => readOrdinaryStripeTestTipIssuerHandoff(linked, started, verifiedBase, choice, stored, claim, saved, 7);
    expect(await readHandoff()).toBeNull();
    vi.stubEnv('CALMER_ORDINARY_STRIPE_TEST_BOOKING_HOLD_TIP_ISSUER_ENABLED', 'true');
    vi.stubEnv('CALMER_ORDINARY_STRIPE_TEST_BOOKING_HOLD_PUBLISHABLE_KEY', 'pk_test_Stub');
    expect(await readHandoff()).toBeNull(); // Already paid.
    expect(await readHandoff({ ...marker, startedAtMs: checkoutAt - 1 })).toBeNull();
    const challenge = { ...pending, status: 'requires_action', next_action: { type: 'use_stripe_sdk' },
      client_secret: 'pi_Tip_secret_Stub' };
    mocks.read.mockImplementation(async id => id === 'pi_Tip' ? pending : captured);
    mocks.confirm.mockImplementationOnce(async () => {
      mocks.read.mockImplementation(async id => id === 'pi_Tip' ? challenge : captured);
      return challenge;
    });
    expect(await settle(async () => true)).toBeNull();
    expect(mocks.confirm).toHaveBeenLastCalledWith('pi_Tip', { use_stripe_sdk: true,
      return_url: origin + '/my-visits?receipt=' + currentBooking.visitId },
    { stripeAccount: 'acct_A', idempotencyKey: metadata.calmer_hold_tip_key + ':confirm' });
    expect(await readHandoff()).toEqual({ outcome: 'verify_test_tip_with_bank', revision: 7, totalCents: 2500,
      tipCents: 140, publishableKey: 'pk_test_Stub', account: 'acct_A', clientSecret: 'pi_Tip_secret_Stub' });
    for (const patch of [{ customer: 'cus_Other' }, { payment_method: 'pm_Other' }, { livemode: true },
      { amount: 141 }, { client_secret: 'pi_Hold_secret_Stub' }, { next_action: { type: 'redirect_to_url' } }]) {
      mocks.read.mockImplementation(async id => id === 'pi_Tip' ? { ...challenge, ...patch } : captured);
      expect(await readHandoff()).toBeNull();
    }
    expect(mocks.confirm).toHaveBeenCalledTimes(3);

  });

  it('does not trust a capture response or a partial/mismatched settled amount', async () => {
    mocks.capture.mockResolvedValue(captured);
    mocks.read.mockReset().mockResolvedValueOnce(active).mockResolvedValueOnce({
      ...captured, latest_charge: { ...captured.latest_charge, amount_captured: 2400 },
    });
    expect(await captureOrdinaryStripeTestBookingHold(linked, checkout, async () => true)).toBeNull();
    expect(mocks.capture).toHaveBeenCalledOnce();
    expect(mocks.create).not.toHaveBeenCalled();
  });
});


describe('test checkout above the original hold', () => {
  const checkoutAt = currentBooking.startsAtMs + 120_000;
  const deadline = checkoutAt + 60_000;
  const total = 5500;
  const linked = { ...input, savedAttempt: { ...first.next, intentId: 'pi_Hold', captureBeforeMs: deadline } };
  const checkout = { approvedBasis: { visitId: currentBooking.visitId, userId: currentBooking.userId, bookingId: currentBooking.proposalId,
    agreementId: uuid(5), approvalRevision: 2, currency: 'usd', rateVersion: 'visit-travel-work-v2', endedAtMs: checkoutAt,
    travelMinutes: 5, onSiteMinutes: 50, travelCents: 500, onSiteCents: 5000, totalCents: total },
    approvedAtMs: checkoutAt, authorizedTotalCents: total, settlementState: 'none' } as const;
  const freshCharge = { ...stripe.latest_charge, payment_method_details: { type: 'card', card: { capture_before: deadline / 1000 } } };
  const freshHold = { ...stripe, latest_charge: freshCharge };

  beforeEach(() => {
    vi.setSystemTime(checkoutAt);
    vi.stubEnv('CALMER_ORDINARY_STRIPE_TEST_BOOKING_HOLD_REPLACEMENT_ENABLED', 'true');
    mocks.read.mockReset().mockResolvedValue(freshHold);
  });

  const replace = (different: object = {}) => {
    mocks.create.mockImplementationOnce(async data => {
      mocks.read.mockResolvedValueOnce({ ...stripe, id: 'pi_Replacement', amount: total, amount_capturable: total, metadata: data.metadata,
        latest_charge: { ...freshCharge, payment_intent: 'pi_Replacement', amount: total }, ...different });
      return { id: 'pi_Replacement', livemode: false };
    });
  };

  it('authorizes the exact larger total once and records only an independently read uncaptured test hold', async () => {
    replace();
    const claim = vi.fn(async () => true);
    const saved = await startOrdinaryStripeTestBookingHoldReplacement(linked, checkout, claim);
    expect(claim).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      intentId: 'pi_Hold', replacementIntentId: null, basis: checkout.approvedBasis,
    }));
    expect(saved).toMatchObject({ intentId: 'pi_Hold', replacementIntentId: 'pi_Replacement' });
    expect(JSON.stringify(saved)).not.toContain('never-return-this');
    const requestKey = expect.stringMatching(/^calmer-test-hold-replacement-v1:[a-f0-9]{64}$/);
    expect(mocks.create).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ amount: total, capture_method: 'manual',
      customer: 'cus_A', payment_method: 'pm_A', confirm: true, return_url: origin + '/my-visits?receipt=' + uuid(1),
      metadata: { calmer_purpose: 'ordinary_booking_hold_replacement_test_v1', calmer_hold_replacement_key: requestKey } }),
    { stripeAccount: 'acct_A', idempotencyKey: requestKey });
    expect(mocks.read).toHaveBeenLastCalledWith('pi_Replacement', { expand: ['latest_charge'] }, { stripeAccount: 'acct_A' });
    expect(mocks.capture).not.toHaveBeenCalled();
  });

  it('never creates without a durable claim, when disabled, or when the old authorization is stale', async () => {
    vi.stubEnv('CALMER_ORDINARY_STRIPE_TEST_BOOKING_HOLD_REPLACEMENT_ENABLED', 'false');
    const claim = vi.fn(async () => false);
    expect(await startOrdinaryStripeTestBookingHoldReplacement(linked, checkout, claim)).toBeNull();
    expect(mocks.read).not.toHaveBeenCalled();
    vi.stubEnv('CALMER_ORDINARY_STRIPE_TEST_BOOKING_HOLD_REPLACEMENT_ENABLED', 'true');
    expect(await startOrdinaryStripeTestBookingHoldReplacement(linked, checkout, claim)).toBeNull();
    expect(await startOrdinaryStripeTestBookingHoldReplacement(linked, checkout, async () => {
      vi.setSystemTime(deadline);
      return true;
    })).toBeNull();
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it('only reconciles one exact intent in the saved customer and time window', async () => {
    const authorize = vi.fn(async (_dispatch: unknown) => true);
    mocks.create.mockRejectedValueOnce(new Error('Reply lost'));
    expect(await startOrdinaryStripeTestBookingHoldReplacement(linked, checkout, authorize)).toBeNull();
    const dispatch = authorize.mock.calls[0][0];
    const request = mocks.create.mock.calls[0][0];
    const candidate = { id: 'pi_Replacement', created: checkoutAt / 1000, livemode: false, metadata: request.metadata };
    const readback = { ...stripe, ...candidate, amount: total, amount_capturable: total,
      latest_charge: { ...freshCharge, payment_intent: candidate.id, amount: total } };
    const started = { ...checkout, settlementState: 'started' } as const;
    mocks.list.mockResolvedValueOnce({ object: 'list', has_more: false, data: [candidate, { ...candidate, id: 'pi_Ambiguous' }] });
    expect(await recoverOrdinaryStripeTestBookingHoldReplacement(linked, started, dispatch)).toBeNull();
    expect(mocks.read).toHaveBeenCalledOnce();
    mocks.list.mockResolvedValueOnce({ object: 'list', has_more: false, data: [candidate] });
    mocks.read.mockResolvedValueOnce(readback);
    expect(await recoverOrdinaryStripeTestBookingHoldReplacement(linked, started, dispatch))
      .toMatchObject({ replacementIntentId: candidate.id });
    expect(mocks.list).toHaveBeenLastCalledWith({ customer: 'cus_A',
      created: { gte: checkoutAt / 1000, lte: deadline / 1000 }, limit: 20 }, { stripeAccount: 'acct_A' });
    expect(mocks.create).toHaveBeenCalledOnce();
    expect(mocks.capture).not.toHaveBeenCalled();
  });

  it('releases only the original, captures only the replacement after a provider read, and recovers without replay', async () => {
    replace();
    const stored = await startOrdinaryStripeTestBookingHoldReplacement(linked, checkout, async () => true);
    if (!stored) throw new Error('Missing replacement record');
    const state = { ...checkout, settlementState: 'started' } as const;
    const replacementMetadata = mocks.create.mock.calls[0][0].metadata;
    const authorized = { ...stripe, id: 'pi_Replacement', amount: total, amount_capturable: total, metadata: replacementMetadata,
      latest_charge: { ...freshCharge, payment_intent: 'pi_Replacement', amount: total } };
    const released = { ...freshHold, status: 'canceled', amount_capturable: 0,
      canceled_at: checkoutAt / 1000, cancellation_reason: 'requested_by_customer', latest_charge: null };
    const settled = { ...authorized, status: 'succeeded', amount_capturable: 0, amount_received: total,
      latest_charge: { ...authorized.latest_charge, captured: true, amount_captured: total, refunded: false, amount_refunded: 0 } };
    let original: object = freshHold;
    let replacement: object = authorized;
    mocks.read.mockReset().mockImplementation(async id => id === 'pi_Hold' ? original : replacement);
    mocks.cancel.mockImplementation(async () => { original = released; return released; });
    const gate = vi.fn(async (_step: TestHoldReplacementStep) => true);
    expect(await advanceOrdinaryStripeTestBookingHoldReplacement(linked, state, stored, 'release', gate)).toBeNull();
    expect(gate).not.toHaveBeenCalled();
    vi.stubEnv('CALMER_ORDINARY_STRIPE_TEST_BOOKING_HOLD_REPLACEMENT_SETTLEMENT_ENABLED', 'true');
    expect(await advanceOrdinaryStripeTestBookingHoldReplacement(linked, state, stored, 'capture', gate)).toBeNull();
    expect(gate).not.toHaveBeenCalled();
    expect(mocks.capture).not.toHaveBeenCalled();
    expect(await advanceOrdinaryStripeTestBookingHoldReplacement(linked, state, stored, 'release', gate))
      .toEqual({ outcome: 'test_original_hold_release_verified', totalCents: total });
    expect(mocks.cancel).toHaveBeenCalledExactlyOnceWith('pi_Hold', { cancellation_reason: 'requested_by_customer' },
      { stripeAccount: 'acct_A', idempotencyKey: replacementMetadata.calmer_hold_replacement_key + ':release' });
    expect(mocks.capture).not.toHaveBeenCalled();
    expect(await advanceOrdinaryStripeTestBookingHoldReplacement(linked, state, stored, 'release', gate))
      .toEqual({ outcome: 'test_original_hold_release_verified', totalCents: total });
    expect(mocks.cancel).toHaveBeenCalledOnce();
    mocks.capture.mockImplementationOnce(async () => { replacement = settled; throw new Error('Reply lost'); });
    expect(await advanceOrdinaryStripeTestBookingHoldReplacement(linked, state, stored, 'capture', gate)).toBeNull();
    expect(mocks.capture).toHaveBeenCalledExactlyOnceWith('pi_Replacement', { amount_to_capture: total, final_capture: true },
      { stripeAccount: 'acct_A', idempotencyKey: replacementMetadata.calmer_hold_replacement_key + ':capture' });
    const witness = gate.mock.calls[1]?.[0];
    expect(witness).toMatchObject({ phase: 'capture', originalIntentId: 'pi_Hold', replacementIntentId: 'pi_Replacement' });
    expect(await readOrdinaryStripeTestBookingHoldReplacementCapture(linked, state, stored, { ...witness, totalCents: total + 1 })).toBeNull();
    expect(await readOrdinaryStripeTestBookingHoldReplacementCapture(linked, state, stored, witness))
      .toEqual({ outcome: 'test_hold_replacement_capture_verified', totalCents: total });
    original = { ...released, amount_received: 5000 };
    expect(await readOrdinaryStripeTestBookingHoldReplacementCapture(linked, state, stored, witness)).toBeNull();
    expect(mocks.capture).toHaveBeenCalledOnce();
    expect(mocks.create).toHaveBeenCalledOnce();
  });

  it('leaves an unknown reply for reconciliation and rejects mismatched readback', async () => {
    mocks.create.mockRejectedValueOnce(new Error('Network reply lost'));
    expect(await startOrdinaryStripeTestBookingHoldReplacement(linked, checkout, async () => true)).toBeNull();
    expect(await startOrdinaryStripeTestBookingHoldReplacement(linked, { ...checkout, settlementState: 'started' }, async () => true)).toBeNull();
    expect(mocks.create).toHaveBeenCalledOnce();
    for (const changed of [{ livemode: true }, { customer: 'cus_Other' }, { amount_capturable: 500 }, { amount_received: total }]) {
      replace(changed);
      expect(await startOrdinaryStripeTestBookingHoldReplacement(linked, checkout, async () => true)).toBeNull();
    }
    expect(mocks.capture).not.toHaveBeenCalled();
  });
});
