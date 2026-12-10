import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const create = vi.fn(), retrieveSession = vi.fn(), retrieveSetup = vi.fn(), retrieveMethod = vi.fn();
  const createIntent = vi.fn(), retrieveIntent = vi.fn(), confirmIntent = vi.fn(), capture = vi.fn(), listIntents = vi.fn();
  return { create, retrieveSession, retrieveSetup, retrieveMethod, createIntent, retrieveIntent, confirmIntent, capture, listIntents,
    Stripe: vi.fn(function () {
    return { checkout: { sessions: { create, retrieve: retrieveSession } },
      setupIntents: { retrieve: retrieveSetup }, paymentMethods: { retrieve: retrieveMethod },
      paymentIntents: { create: createIntent, retrieve: retrieveIntent, confirm: confirmIntent, capture, list: listIntents } };
  }) };
});
vi.mock('server-only', () => ({}));
vi.mock('stripe', () => ({ default: mocks.Stripe }));
import { APPROVED_CLOUD_SUPABASE_URL } from '@/lib/request-only-staging-profile.mjs';
import { associateOperationalBookedStripeTestCard, hostedStripeTestPreBookingCardSettings, readOperationalBookedStripeTestCard, readHostedPreviewBookedStripeTestPayment, stagedOperationalPreBookingStripeTest, verifiedOperationalPreBookingStripeTest, confirmOperationalBookedStripeTestIntent, createOperationalBookedStripeTestIntent, findOperationalBookedStripeTestIntent, readOperationalPreBookingStripeTest, reconcileOperationalBookedStripeTestIntent, startOperationalPreBookingStripeTest } from '@/lib/operational-pre-booking-stripe-test';

const binding = {
  visitId: '00000000-0000-4000-8000-000000000001', userId: '00000000-0000-4000-8000-000000000002',
  suggestionId: '00000000-0000-4000-8000-000000000003', revision: 4,
};
const ownerId = '00000000-0000-4000-8000-000000000004';
const customer = 'cus_FictionalSetup';
const site = 'http://127.0.0.1:3100';
const sessionId = 'cs_test_FictionalSetup';
const setupId = 'seti_FictionalSetup';
const checkoutUrl = 'https://checkout.stripe.com/c/pay/' + sessionId;
const metadata = {
  visit_id: binding.visitId, visit_customer_account_id: binding.userId, visit_proposal_id: binding.suggestionId,
  visit_approval_revision: '4', visit_payment_purpose: 'pre_booking_card_setup_v1',
};
const open = {
  id: sessionId, object: 'checkout.session', livemode: false, status: 'open', mode: 'setup',
  customer, client_reference_id: binding.visitId, payment_status: 'no_payment_required',
  amount_total: null, payment_intent: null, metadata, url: checkoutUrl, setup_intent: null,
};
const complete = { ...open, status: 'complete', url: null, setup_intent: setupId };
const savedSetup = {
  id: setupId, object: 'setup_intent', livemode: false, status: 'succeeded', usage: 'off_session',
  customer, payment_method: 'pm_FictionalSetup', metadata,
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.create.mockReset().mockResolvedValue(open);
  mocks.retrieveSession.mockReset().mockResolvedValue(complete);
  mocks.retrieveSetup.mockReset().mockResolvedValue(savedSetup);
  for (const [key, value] of Object.entries({
    ENV_TARGET: 'local', VERCEL_ENV: undefined, NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321',
    NEXT_PUBLIC_SITE_URL: site, VISIT_REQUEST_TEST_MODE: 'true',
    CALMER_OPERATIONAL_VISIT_BOOKING_ENABLED: 'true', CALMER_OPERATIONAL_VISIT_REQUIRE_CARD_SETUP: 'true',
    CALMER_PRE_BOOKING_STRIPE_TEST_ENABLED: 'true', CALMER_PRE_BOOKING_STRIPE_TEST_CUSTOMER_ID: customer,
    CALMER_LOCAL_TEST_CARD_EVIDENCE_VISIT_ID: binding.visitId, CALMER_LOCAL_TEST_CARD_EVIDENCE_USER_ID: binding.userId,
    CALMER_REQUEST_PILOT_OWNER_ID: ownerId, OFFLINE_ASSEMBLY_PROOF: 'false',
    VISIT_STRIPE_SANDBOX_SECRET_KEY: 'rk_test_FictionalFixture', VISIT_STRIPE_SANDBOX_MODE: undefined,
    VISIT_STRIPE_SANDBOX_ARRIVAL_EXECUTION: undefined, VISIT_STRIPE_SANDBOX_CHECKOUT_EXECUTION: undefined,
    STRIPE_INVOICE_PROVIDER: 'disabled', TRANSACTIONAL_RESEND_PROVIDER: 'disabled', SKIP_EMAILS: 'true',
  })) vi.stubEnv(key, value);
});

afterEach(() => {
  vi.unstubAllEnvs();
  expect(mocks.capture).not.toHaveBeenCalled();
});

describe('protected pre-booking Stripe test card setup', () => {
  afterEach(() => expect(mocks.confirmIntent).not.toHaveBeenCalled());

  it.each([
    ['CALMER_PRE_BOOKING_STRIPE_TEST_ENABLED', undefined],
    ['CALMER_OPERATIONAL_VISIT_REQUIRE_CARD_SETUP', 'false'],
    ['ENV_TARGET', 'cloud'],
    ['VERCEL_ENV', 'production'],
    ['NEXT_PUBLIC_SUPABASE_URL', 'http://127.0.0.1:54322'],
    ['NEXT_PUBLIC_SITE_URL', 'https://outside.invalid'],
    ['VISIT_REQUEST_TEST_MODE', 'false'],
    ['OFFLINE_ASSEMBLY_PROOF', 'true'],
    ['VISIT_STRIPE_SANDBOX_SECRET_KEY', 'rk_live_FictionalFixture'],
    ['VISIT_STRIPE_SANDBOX_SECRET_KEY', 'sk_test_FictionalFixture'],
    ['VISIT_STRIPE_SANDBOX_MODE', 'approved-test'],
    ['CALMER_PRE_BOOKING_STRIPE_TEST_CUSTOMER_ID', 'other_account'],
    ['CALMER_LOCAL_TEST_CARD_EVIDENCE_VISIT_ID', ownerId],
    ['CALMER_LOCAL_TEST_CARD_EVIDENCE_USER_ID', ownerId],
    ['CALMER_REQUEST_PILOT_OWNER_ID', binding.userId],
    ['STRIPE_INVOICE_PROVIDER', 'sandbox'],
    ['TRANSACTIONAL_RESEND_PROVIDER', 'fake'],
    ['SKIP_EMAILS', 'false'],
  ])('refuses %s=%s before calling Stripe', async (key, value) => {
    vi.stubEnv(key, value);
    expect(await startOperationalPreBookingStripeTest(binding)).toEqual({ outcome: 'unavailable' });
    expect(await readOperationalPreBookingStripeTest(binding, sessionId)).toEqual({ outcome: 'unavailable' });
    expect(mocks.Stripe).not.toHaveBeenCalled();
  });

  it('creates one no-charge setup session with exact booking/customer metadata and a nonauthoritative return', async () => {
    expect(await startOperationalPreBookingStripeTest(binding)).toEqual({ outcome: 'started', sessionId, checkoutUrl });
    expect(mocks.create).toHaveBeenCalledOnce();
    const [parameters, options] = mocks.create.mock.calls[0];
    expect(parameters).toMatchObject({ mode: 'setup', customer, currency: 'usd', payment_method_types: ['card'],
      client_reference_id: binding.visitId, metadata, setup_intent_data: { metadata },
      success_url: site + '/my-visits', cancel_url: site + '/my-visits' });
    for (const field of ['amount', 'amount_total', 'line_items', 'payment_intent_data']) {
      expect(parameters).not.toHaveProperty(field);
    }
    expect(options).toMatchObject({ idempotencyKey: ['calmer-test', 'pre-booking-setup', binding.visitId,
      binding.userId, binding.suggestionId, binding.revision, customer].join(':') });
    expect(mocks.retrieveSession).not.toHaveBeenCalled();
    expect(mocks.retrieveSetup).not.toHaveBeenCalled();
  });

  it.each([
    { livemode: true }, { mode: 'payment' }, { customer: 'cus_Other' }, { payment_intent: 'pi_Unexpected' },
    { url: 'https://checkout.stripe.com.outside.invalid/c/pay/x' },
    { metadata: { ...metadata, visit_proposal_id: ownerId } },
  ])('rejects an unmatched create response: %o', async patch => {
    mocks.create.mockResolvedValueOnce({ ...open, ...patch });
    expect(await startOperationalPreBookingStripeTest(binding)).toEqual({ outcome: 'unverified' });
  });

  it('only verifies separately retrieved saved test evidence and returns no provider/card IDs', async () => {
    expect(await readOperationalPreBookingStripeTest(binding, sessionId))
      .toEqual({ outcome: 'verified', witness: { ...binding, kind: 'booking_card_test_v1' } });
    expect(mocks.retrieveSession).toHaveBeenCalledExactlyOnceWith(sessionId);
    expect(mocks.retrieveSetup).toHaveBeenCalledExactlyOnceWith(setupId);
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it('does not read Stripe when the return is a browser URL instead of a saved test session ID', async () => {
    expect(await readOperationalPreBookingStripeTest(binding, site + '/my-visits?session=' + sessionId))
      .toEqual({ outcome: 'unavailable' });
    expect(mocks.Stripe).not.toHaveBeenCalled();
  });

  it('keeps open test sessions pending without accepting an incomplete setup', async () => {
    mocks.retrieveSession.mockResolvedValueOnce(open);
    expect(await readOperationalPreBookingStripeTest(binding, sessionId)).toEqual({ outcome: 'pending' });
    expect(mocks.retrieveSetup).not.toHaveBeenCalled();
  });

  it.each([
    { id: 'cs_test_Other' }, { customer: 'cus_Other' }, { livemode: true }, { amount_total: 500 },
    { metadata: { ...metadata, visit_approval_revision: '5' } }, { metadata: { ...metadata, visit_customer_account_id: ownerId } },
  ])('never retrieves evidence from a mismatched saved session: %o', async patch => {
    mocks.retrieveSession.mockResolvedValueOnce({ ...complete, ...patch });
    expect(await readOperationalPreBookingStripeTest(binding, sessionId)).toEqual({ outcome: 'unverified' });
    expect(mocks.retrieveSetup).not.toHaveBeenCalled();
  });

  it.each([
    { id: 'seti_Other' }, { customer: 'cus_Other' }, { livemode: true }, { status: 'requires_action' },
    { metadata: { ...metadata, visit_proposal_id: ownerId } },
  ])('does not verify an unrelated or incomplete setup: %o', async patch => {
    mocks.retrieveSetup.mockResolvedValueOnce({ ...savedSetup, ...patch });
    expect(await readOperationalPreBookingStripeTest(binding, sessionId)).toEqual({ outcome: 'unverified' });
  });

  it('does not expose provider error details or retry retrieval', async () => {
    mocks.retrieveSession.mockRejectedValueOnce(new Error('Private provider details'));
    expect(await readOperationalPreBookingStripeTest(binding, sessionId)).toEqual({ outcome: 'unverified' });
    expect(mocks.retrieveSession).toHaveBeenCalledOnce();
    expect(mocks.retrieveSetup).not.toHaveBeenCalled();
  });
});


describe('unconfirmed operational Stripe test checkout intent preparation', () => {
  const scope = {
    visitId: binding.visitId, userId: binding.userId, bookingId: binding.suggestionId, agreementId: ownerId,
    approvalRevision: binding.revision, rateVersion: 'test-v1', endedAtMs: 1796916240000,
    currency: 'usd' as const, travelCents: 900, onSiteCents: 1400, totalCents: 2300,
  };
  const prepared = { scope, sessionId };
  const attemptId = 'b'.repeat(64);
  const checkoutMetadata = {
    visit_id: scope.visitId, visit_booking_id: scope.bookingId, visit_agreement_id: scope.agreementId,
    visit_approval_revision: '4', visit_rate_version: 'test-v1', visit_checkout_ended_at_ms: '1796916240000',
    visit_payment_purpose: 'operational_test_checkout', visit_checkout_attempt_id: attemptId,
  };
  const result = {
    id: 'pi_FictionalCheckout', object: 'payment_intent', livemode: false, status: 'requires_confirmation',
    amount: 2300, amount_received: 0, currency: 'usd', customer, payment_method: savedSetup.payment_method,
    metadata: checkoutMetadata, client_secret: 'never-returned',
  };

  beforeEach(() => {
    vi.stubEnv('CALMER_OPERATIONAL_TEST_STRIPE_INTENT_CREATE_ENABLED', 'true');
    mocks.createIntent.mockReset().mockResolvedValue(result);
  });

  it.each([
    ['CALMER_OPERATIONAL_TEST_STRIPE_INTENT_CREATE_ENABLED', undefined],
    ['OFFLINE_ASSEMBLY_PROOF', 'true'],
    ['VERCEL_ENV', 'production'],
    ['VISIT_STRIPE_SANDBOX_SECRET_KEY', 'rk_live_Fictional'],
    ['CALMER_LOCAL_TEST_CARD_EVIDENCE_USER_ID', ownerId],
    ['VISIT_STRIPE_SANDBOX_MODE', 'approved-test'],
  ])('denies %s=%s before SDK access', async (key, value) => {
    vi.stubEnv(key, value);
    expect(await createOperationalBookedStripeTestIntent(prepared, attemptId)).toEqual({ outcome: 'unavailable' });
    expect(mocks.Stripe).not.toHaveBeenCalled();
  });

  it('refuses invalid attempt IDs, test session IDs and non-itemized amounts before SDK access', async () => {
    expect(await createOperationalBookedStripeTestIntent(prepared, ownerId)).toEqual({ outcome: 'unavailable' });
    expect(await createOperationalBookedStripeTestIntent({ ...prepared, sessionId: 'cs_live_Other' }, attemptId))
      .toEqual({ outcome: 'unavailable' });
    expect(await createOperationalBookedStripeTestIntent({ ...prepared, scope: { ...scope, onSiteCents: 1 } }, attemptId))
      .toEqual({ outcome: 'unavailable' });
    expect(mocks.Stripe).not.toHaveBeenCalled();
  });

  it('rechecks saved setup then prepares one exact test intent without confirmation or client secret', async () => {
    expect(await createOperationalBookedStripeTestIntent(prepared, attemptId))
      .toEqual({ outcome: 'intent_prepared', intentId: result.id });
    expect(mocks.retrieveSession).toHaveBeenCalledExactlyOnceWith(sessionId);
    expect(mocks.retrieveSetup).toHaveBeenCalledExactlyOnceWith(setupId);
    expect(mocks.createIntent).toHaveBeenCalledExactlyOnceWith({
      amount: 2300, currency: 'usd', customer, payment_method: savedSetup.payment_method,
      payment_method_types: ['card'], confirm: false, metadata: checkoutMetadata,
    }, { idempotencyKey: 'calmer-test:operational-checkout:' + scope.visitId + ':' + attemptId });
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.confirmIntent).not.toHaveBeenCalled();
    expect(mocks.retrieveSetup.mock.invocationCallOrder[0]).toBeLessThan(mocks.createIntent.mock.invocationCallOrder[0]);
  });

  it('does not create a PaymentIntent from open or mismatched saved card setup', async () => {
    mocks.retrieveSession.mockResolvedValueOnce(open);
    expect(await createOperationalBookedStripeTestIntent(prepared, attemptId)).toEqual({ outcome: 'unverified' });
    expect(mocks.retrieveSetup).not.toHaveBeenCalled();
    mocks.retrieveSetup.mockResolvedValueOnce({ ...savedSetup, metadata: { ...metadata, visit_proposal_id: ownerId } });
    expect(await createOperationalBookedStripeTestIntent(prepared, attemptId)).toEqual({ outcome: 'unverified' });
    expect(mocks.createIntent).not.toHaveBeenCalled();
  });

  it.each([
    { livemode: true }, { status: 'succeeded' }, { amount: 2301 }, { amount_received: 2300 }, { currency: 'eur' },
    { customer: 'cus_Other' }, { payment_method: 'pm_Other' },
    { metadata: { ...checkoutMetadata, visit_checkout_attempt_id: 'a'.repeat(64) } },
  ])('rejects a nonmatching intent response without retrying: %o', async patch => {
    mocks.createIntent.mockResolvedValueOnce({ ...result, ...patch });
    expect(await createOperationalBookedStripeTestIntent(prepared, attemptId)).toEqual({ outcome: 'unverified' });
    expect(mocks.createIntent).toHaveBeenCalledOnce();
  });

  it('does not leak SDK errors or retry an uncertain create', async () => {
    mocks.createIntent.mockRejectedValueOnce(new Error('Private provider response'));
    expect(await createOperationalBookedStripeTestIntent(prepared, attemptId)).toEqual({ outcome: 'unverified' });
    expect(mocks.createIntent).toHaveBeenCalledOnce();
  });

  describe('independent confirmation of an existing test intent', () => {
    const succeeded = { ...result, status: 'succeeded', amount_received: 2300 };
    beforeEach(() => {
      vi.stubEnv('CALMER_OPERATIONAL_TEST_STRIPE_INTENT_CONFIRM_ENABLED', 'true');
      mocks.retrieveIntent.mockReset().mockResolvedValue(result);
      mocks.confirmIntent.mockReset().mockResolvedValue(succeeded);
    });

    it.each([
      ['CALMER_OPERATIONAL_TEST_STRIPE_INTENT_CONFIRM_ENABLED', undefined],
      ['CALMER_OPERATIONAL_TEST_STRIPE_INTENT_CREATE_ENABLED', undefined],
      ['VERCEL_ENV', 'production'],
      ['OFFLINE_ASSEMBLY_PROOF', 'true'],
      ['VISIT_STRIPE_SANDBOX_SECRET_KEY', 'rk_live_Fictional'],
      ['CALMER_LOCAL_TEST_CARD_EVIDENCE_USER_ID', ownerId],
    ])('refuses %s=%s without SDK access', async (key, value) => {
      vi.stubEnv(key, value);
      expect(await confirmOperationalBookedStripeTestIntent(prepared, attemptId, result.id))
        .toEqual({ outcome: 'unavailable' });
      expect(mocks.Stripe).not.toHaveBeenCalled();
    });

    it('rechecks saved card and linked intent, confirms once, and verifies exact succeeded evidence', async () => {
      expect(await confirmOperationalBookedStripeTestIntent(prepared, attemptId, result.id))
        .toEqual({ outcome: 'test_payment_verified' });
      expect(mocks.Stripe).toHaveBeenCalledExactlyOnceWith('rk_test_FictionalFixture', { timeout: 8_000, maxNetworkRetries: 0 });
      expect(mocks.retrieveSession).toHaveBeenCalledExactlyOnceWith(sessionId);
      expect(mocks.retrieveSetup).toHaveBeenCalledExactlyOnceWith(setupId);
      expect(mocks.retrieveIntent).toHaveBeenCalledExactlyOnceWith(result.id);
      expect(mocks.confirmIntent).toHaveBeenCalledExactlyOnceWith(result.id, { off_session: true }, {
        idempotencyKey: 'calmer-test:operational-checkout-confirm:' + scope.visitId + ':' + attemptId,
      });
      expect(mocks.retrieveIntent.mock.invocationCallOrder[0]).toBeLessThan(mocks.confirmIntent.mock.invocationCallOrder[0]);
      expect(mocks.createIntent).not.toHaveBeenCalled();
    });

    it('recognizes exact already-succeeded evidence without confirming or recreating', async () => {
      mocks.retrieveIntent.mockResolvedValueOnce(succeeded);
      expect(await confirmOperationalBookedStripeTestIntent(prepared, attemptId, result.id))
        .toEqual({ outcome: 'test_payment_verified' });
      expect(mocks.confirmIntent).not.toHaveBeenCalled();
      expect(mocks.createIntent).not.toHaveBeenCalled();
    });

    it.each([
      { id: 'pi_Other' }, { livemode: true }, { status: 'processing' }, { amount: 2299 },
      { amount_received: 1 }, { customer: 'cus_Other' }, { payment_method: 'pm_Other' }, { currency: 'eur' },
      { metadata: { ...checkoutMetadata, visit_checkout_attempt_id: 'c'.repeat(64) } },
      { status: 'succeeded', amount_received: 2299 },
    ])('does not confirm mismatched retrieval evidence: %o', async patch => {
      mocks.retrieveIntent.mockResolvedValueOnce({ ...result, ...patch });
      expect(await confirmOperationalBookedStripeTestIntent(prepared, attemptId, result.id)).toEqual({ outcome: 'unverified' });
      expect(mocks.confirmIntent).not.toHaveBeenCalled();
    });

    it('fails closed when the linked saved setup does not verify', async () => {
      mocks.retrieveSetup.mockResolvedValueOnce({ ...savedSetup, customer: 'cus_Other' });
      expect(await confirmOperationalBookedStripeTestIntent(prepared, attemptId, result.id)).toEqual({ outcome: 'unverified' });
      expect(mocks.retrieveIntent).not.toHaveBeenCalled();
      expect(mocks.confirmIntent).not.toHaveBeenCalled();
    });

    it.each([
      { status: 'processing' }, { livemode: true }, { amount_received: 2299 },
      { metadata: { ...checkoutMetadata, visit_checkout_attempt_id: 'c'.repeat(64) } },
    ])('does not verify or repeat a mismatched confirmation result: %o', async patch => {
      mocks.confirmIntent.mockResolvedValueOnce({ ...succeeded, ...patch });
      expect(await confirmOperationalBookedStripeTestIntent(prepared, attemptId, result.id)).toEqual({ outcome: 'unverified' });
      expect(mocks.confirmIntent).toHaveBeenCalledOnce();
    });

    it('does not retry or leak provider details after an uncertain SDK confirmation', async () => {
      mocks.confirmIntent.mockRejectedValueOnce(new Error('Private provider details'));
      expect(await confirmOperationalBookedStripeTestIntent(prepared, attemptId, result.id)).toEqual({ outcome: 'unverified' });
      expect(mocks.confirmIntent).toHaveBeenCalledOnce();
    });
  });

  describe('read-only reconciliation of a linked test intent', () => {
    const succeeded = { ...result, status: 'succeeded', amount_received: 2300 };
    beforeEach(() => {
      vi.stubEnv('CALMER_OPERATIONAL_TEST_STRIPE_INTENT_CONFIRM_ENABLED', 'true');
      mocks.retrieveIntent.mockReset().mockResolvedValue(succeeded);
    });

    afterEach(() => {
      expect(mocks.create).not.toHaveBeenCalled();
      expect(mocks.createIntent).not.toHaveBeenCalled();
      expect(mocks.confirmIntent).not.toHaveBeenCalled();
      expect(mocks.capture).not.toHaveBeenCalled();
    });

    it('verifies exact success from only the saved setup and linked intent, with no retries', async () => {
      expect(await reconcileOperationalBookedStripeTestIntent(prepared, attemptId, result.id))
        .toEqual({ outcome: 'test_payment_verified' });
      expect(mocks.Stripe).toHaveBeenCalledExactlyOnceWith('rk_test_FictionalFixture', { timeout: 8_000, maxNetworkRetries: 0 });
      expect(mocks.retrieveSession).toHaveBeenCalledExactlyOnceWith(sessionId);
      expect(mocks.retrieveSetup).toHaveBeenCalledExactlyOnceWith(setupId);
      expect(mocks.retrieveIntent).toHaveBeenCalledExactlyOnceWith(result.id);
    });

    it.each([
      ['CALMER_OPERATIONAL_TEST_STRIPE_INTENT_CONFIRM_ENABLED', undefined],
      ['CALMER_OPERATIONAL_TEST_STRIPE_INTENT_CREATE_ENABLED', undefined],
      ['VERCEL_ENV', 'production'],
      ['VISIT_STRIPE_SANDBOX_SECRET_KEY', 'rk_live_Fictional'],
      ['CALMER_LOCAL_TEST_CARD_EVIDENCE_USER_ID', ownerId],
    ])('returns unavailable before SDK access with %s=%s', async (key, value) => {
      vi.stubEnv(key, value);
      expect(await reconcileOperationalBookedStripeTestIntent(prepared, attemptId, result.id))
        .toEqual({ outcome: 'unavailable' });
      expect(mocks.Stripe).not.toHaveBeenCalled();
    });

    it.each([
      { status: 'requires_confirmation', amount_received: 0 },
      { status: 'processing' }, { status: 'canceled' }, { id: 'pi_Other' }, { livemode: true },
      { amount_received: 2299 }, { amount: 2301 }, { customer: 'cus_Other' }, { payment_method: 'pm_Other' },
      { metadata: { ...checkoutMetadata, visit_checkout_attempt_id: 'c'.repeat(64) } },
    ])('returns unverified for non-success or mismatched evidence: %o', async patch => {
      mocks.retrieveIntent.mockResolvedValueOnce({ ...succeeded, ...patch });
      expect(await reconcileOperationalBookedStripeTestIntent(prepared, attemptId, result.id))
        .toEqual({ outcome: 'unverified' });
      expect(mocks.retrieveIntent).toHaveBeenCalledOnce();
    });

    it('does not retrieve a PaymentIntent if the saved card fails exact verification', async () => {
      mocks.retrieveSetup.mockResolvedValueOnce({ ...savedSetup, customer: 'cus_Other' });
      expect(await reconcileOperationalBookedStripeTestIntent(prepared, attemptId, result.id))
        .toEqual({ outcome: 'unverified' });
      expect(mocks.retrieveIntent).not.toHaveBeenCalled();
    });

    it('reports a timeout as unverified without leaking provider details or repeating the read', async () => {
      mocks.retrieveIntent.mockRejectedValueOnce(new Error('ETIMEDOUT with private provider details'));
      expect(await reconcileOperationalBookedStripeTestIntent(prepared, attemptId, result.id))
        .toEqual({ outcome: 'unverified' });
      expect(mocks.retrieveIntent).toHaveBeenCalledOnce();
    });
  });

  describe('read-only recovery of an unlinked unconfirmed test intent', () => {
    const completeList = { object: 'list', has_more: false, data: [result] };
    beforeEach(() => {
      vi.stubEnv('CALMER_OPERATIONAL_TEST_STRIPE_INTENT_LINK_RECOVERY_ENABLED', 'true');
      mocks.listIntents.mockReset().mockResolvedValue(completeList);
      mocks.retrieveIntent.mockReset().mockResolvedValue(result);
    });

    afterEach(() => {
      expect(mocks.create).not.toHaveBeenCalled();
      expect(mocks.createIntent).not.toHaveBeenCalled();
      expect(mocks.confirmIntent).not.toHaveBeenCalled();
      expect(mocks.capture).not.toHaveBeenCalled();
    });

    it('matches the exact attempt once in a complete customer-scoped time-bounded list, then reads it afresh', async () => {
      mocks.listIntents.mockResolvedValueOnce({ ...completeList, data: [{ ...result, id: 'pi_Other', metadata: {} }, result] });
      expect(await findOperationalBookedStripeTestIntent(prepared, attemptId))
        .toEqual({ outcome: 'intent_prepared', intentId: result.id });
      expect(mocks.retrieveSession).toHaveBeenCalledExactlyOnceWith(sessionId);
      expect(mocks.retrieveSetup).toHaveBeenCalledExactlyOnceWith(setupId);
      expect(mocks.listIntents).toHaveBeenCalledExactlyOnceWith({
        customer, created: { gte: Math.floor(scope.endedAtMs / 1000) }, limit: 20,
      });
      expect(mocks.retrieveIntent).toHaveBeenCalledExactlyOnceWith(result.id);
      expect(mocks.listIntents.mock.invocationCallOrder[0]).toBeLessThan(mocks.retrieveIntent.mock.invocationCallOrder[0]);
    });

    it.each([
      ['CALMER_OPERATIONAL_TEST_STRIPE_INTENT_LINK_RECOVERY_ENABLED', undefined],
      ['CALMER_OPERATIONAL_TEST_STRIPE_INTENT_CREATE_ENABLED', undefined],
      ['VERCEL_ENV', 'production'],
      ['VISIT_STRIPE_SANDBOX_SECRET_KEY', 'rk_live_Fictional'],
    ])('rejects %s=%s before reading from Stripe', async (key, value) => {
      vi.stubEnv(key, value);
      expect(await findOperationalBookedStripeTestIntent(prepared, attemptId)).toEqual({ outcome: 'unavailable' });
      expect(mocks.Stripe).not.toHaveBeenCalled();
    });

    it.each([
      { ...completeList, data: [] },
      { ...completeList, has_more: true },
      { ...completeList, has_more: undefined },
      { ...completeList, object: 'other' },
      { ...completeList, data: Array.from({ length: 21 }, () => result) },
      { ...completeList, data: [result, { ...result, id: 'pi_Other', amount: 10 }] },
      { ...completeList, data: [{ ...result, status: 'succeeded', amount_received: 2300 }] },
      { ...completeList, data: [{ ...result, metadata: { ...checkoutMetadata, visit_payment_purpose: 'other' } }] },
    ])('denies incomplete, ambiguous, missing or invalid list evidence: %o', async list => {
      mocks.listIntents.mockResolvedValueOnce(list);
      expect(await findOperationalBookedStripeTestIntent(prepared, attemptId)).toEqual({ outcome: 'unverified' });
      expect(mocks.retrieveIntent).not.toHaveBeenCalled();
    });

    it.each([
      { status: 'succeeded', amount_received: 2300 }, { status: 'processing' }, { id: 'pi_Other' },
      { livemode: true }, { amount_received: 1 }, { amount: 2301 }, { customer: 'cus_Other' },
      { payment_method: 'pm_Other' }, { metadata: { ...checkoutMetadata, visit_checkout_attempt_id: 'a'.repeat(64) } },
    ])('denies fresh intent evidence that no longer matches: %o', async patch => {
      mocks.retrieveIntent.mockResolvedValueOnce({ ...result, ...patch });
      expect(await findOperationalBookedStripeTestIntent(prepared, attemptId)).toEqual({ outcome: 'unverified' });
      expect(mocks.retrieveIntent).toHaveBeenCalledOnce();
    });

    it('does not scan when the saved card does not verify', async () => {
      mocks.retrieveSetup.mockResolvedValueOnce({ ...savedSetup, customer: 'cus_Other' });
      expect(await findOperationalBookedStripeTestIntent(prepared, attemptId)).toEqual({ outcome: 'unverified' });
      expect(mocks.listIntents).not.toHaveBeenCalled();
    });

    it('does not retry or reveal provider error details', async () => {
      mocks.listIntents.mockRejectedValueOnce(new Error('Private timeout details'));
      expect(await findOperationalBookedStripeTestIntent(prepared, attemptId)).toEqual({ outcome: 'unverified' });
      expect(mocks.listIntents).toHaveBeenCalledOnce();
      expect(mocks.retrieveIntent).not.toHaveBeenCalled();
    });
  });

});

describe('isolated hosted-preview no-charge test setup', () => {
  const host = 'calmer-git-preview-example.vercel.app';
  const origin = 'https://' + host;
  const testedMethod = {
    id: savedSetup.payment_method, object: 'payment_method', livemode: false, type: 'card', customer,
    card: { exp_month: 12, exp_year: 2099 },
  };
  const booked = { visitId: binding.visitId, userId: binding.userId, bookingId: binding.suggestionId,
    agreementId: ownerId, approvalRevision: binding.revision, rateVersion: 'test-v1' };

  beforeEach(() => {
    for (const [key, value] of Object.entries({
      ENV_TARGET: 'cloud', VERCEL_ENV: 'preview', NEXT_PUBLIC_SUPABASE_URL: APPROVED_CLOUD_SUPABASE_URL,
      NEXT_PUBLIC_SITE_URL: origin, VERCEL_URL: host, VERCEL_BRANCH_URL: 'calmer-alias.vercel.app',
      VERCEL_PROJECT_PRODUCTION_URL: 'calmer-live.vercel.app',
      CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_ENABLED: 'true',
      CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_VISIT_ID: binding.visitId, CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_USER_ID: binding.userId,
      CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_OWNER_ID: ownerId, CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_CUSTOMER_ID: customer,
    })) vi.stubEnv(key, value);
    let hostedMetadata: Record<string, string> = {};
    mocks.create.mockImplementation(async parameters => {
      hostedMetadata = parameters.metadata;
      return { ...open, metadata: hostedMetadata };
    });
    mocks.retrieveSession.mockImplementation(async () => ({ ...complete, metadata: hostedMetadata }));
    mocks.retrieveSetup.mockImplementation(async () => ({ ...savedSetup, metadata: hostedMetadata }));
    mocks.retrieveMethod.mockReset().mockResolvedValue(testedMethod);
  });

  it('binds hosted setup to its pinned preview and keeps payment SDK paths local', async () => {
    expect(hostedStripeTestPreBookingCardSettings()).toEqual({ visitId: binding.visitId, userId: binding.userId, ownerId, origin });
    expect(await startOperationalPreBookingStripeTest(binding)).toEqual({ outcome: 'unavailable' });
    expect(await startOperationalPreBookingStripeTest(binding, undefined, 'hosted-preview'))
      .toEqual({ outcome: 'started', sessionId, checkoutUrl });
    expect(mocks.create).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      mode: 'setup', success_url: origin + '/my-visits', cancel_url: origin + '/my-visits',
      setup_intent_data: { metadata: expect.objectContaining({ visit_setup_preview_binding: expect.stringMatching(/^[a-f0-9]{64}$/) }) },
    }), expect.objectContaining({ idempotencyKey: expect.stringMatching(/^calmer-test-preview:/) }));
    for (const property of ['amount', 'amount_total', 'line_items', 'payment_intent_data']) {
      expect(mocks.create.mock.calls[0][0]).not.toHaveProperty(property);
    }
    expect(stagedOperationalPreBookingStripeTest(binding, sessionId)).toBeNull();
    const result = await readOperationalPreBookingStripeTest(binding, sessionId, 'hosted-preview');
    expect(result).toEqual({ outcome: 'verified', witness: { ...binding, kind: 'booking_card_test_v1' } });
    expect(mocks.retrieveMethod).toHaveBeenCalledExactlyOnceWith(testedMethod.id);
    const proof = verifiedOperationalPreBookingStripeTest(binding, sessionId, result, 'hosted-preview');
    const association = associateOperationalBookedStripeTestCard(booked, proof, 'hosted-preview');
    expect(association?.sessionId).toBe(sessionId);
    expect(readOperationalBookedStripeTestCard(booked, association)).toBeNull();
    vi.stubEnv('CALMER_OPERATIONAL_TEST_STRIPE_INTENT_CREATE_ENABLED', 'true');
    vi.stubEnv('CALMER_OPERATIONAL_TEST_STRIPE_INTENT_CONFIRM_ENABLED', 'true');
    vi.stubEnv('CALMER_OPERATIONAL_TEST_STRIPE_INTENT_LINK_RECOVERY_ENABLED', 'true');
    const prepared = { scope: { ...booked, endedAtMs: 1796916240000, currency: 'usd' as const,
      travelCents: 1, onSiteCents: 1, totalCents: 2 }, sessionId };
    const attempt = 'b'.repeat(64);
    expect(await createOperationalBookedStripeTestIntent(prepared, attempt)).toEqual({ outcome: 'unavailable' });
    expect(await findOperationalBookedStripeTestIntent(prepared, attempt)).toEqual({ outcome: 'unavailable' });
    expect(await confirmOperationalBookedStripeTestIntent(prepared, attempt, 'pi_Fiction')).toEqual({ outcome: 'unavailable' });
    expect(await reconcileOperationalBookedStripeTestIntent(prepared, attempt, 'pi_Fiction')).toEqual({ outcome: 'unavailable' });
    expect(mocks.createIntent).not.toHaveBeenCalled();
    expect(mocks.listIntents).not.toHaveBeenCalled();
    expect(mocks.retrieveIntent).not.toHaveBeenCalled();
    expect(mocks.confirmIntent).not.toHaveBeenCalled();
  });

  it('reads only a pinned, succeeded hosted preview settlement with exact frozen evidence', async () => {
    vi.stubEnv('CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_RECEIPT_ENABLED', 'true');
    vi.stubEnv('CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_PAYMENT_INTENT_ID', 'pi_PreviewFixture');
    const prepared = { lane: 'hosted-preview' as const, scope: { ...booked,
      endedAtMs: 1796916240000, currency: 'usd' as const, travelCents: 100, onSiteCents: 200, totalCents: 300 }, sessionId };
    expect(await readHostedPreviewBookedStripeTestPayment({ ...prepared, lane: undefined })).toBe('unavailable');
    expect(mocks.Stripe).not.toHaveBeenCalled();
    await startOperationalPreBookingStripeTest(binding, undefined, 'hosted-preview');
    const evidence = {
      id: 'pi_PreviewFixture', object: 'payment_intent', livemode: false, status: 'succeeded', currency: 'usd',
      amount: 300, amount_received: 300, customer, payment_method: savedSetup.payment_method, metadata: {
        visit_id: binding.visitId, visit_booking_id: booked.bookingId, visit_agreement_id: booked.agreementId,
        visit_approval_revision: String(booked.approvalRevision), visit_rate_version: booked.rateVersion,
        visit_checkout_ended_at_ms: String(prepared.scope.endedAtMs),
        visit_payment_purpose: 'operational_hosted_preview_test_checkout',
        visit_setup_preview_binding: mocks.create.mock.calls[0][0].metadata.visit_setup_preview_binding,
      },
    };
    mocks.retrieveIntent.mockResolvedValueOnce(evidence);
    expect(await readHostedPreviewBookedStripeTestPayment(prepared)).toBe('verified');
    expect(mocks.retrieveIntent).toHaveBeenCalledExactlyOnceWith(evidence.id);
    for (const invalid of [
      { livemode: true }, { amount_received: 0 }, { amount: 400 }, { status: 'requires_confirmation' },
      { currency: 'eur' }, { customer: 'cus_Other' }, { payment_method: 'pm_Other' }, { id: 'pi_Other' },
      { metadata: { ...evidence.metadata, visit_payment_purpose: 'operational_test_checkout' } },
      { metadata: { ...evidence.metadata, visit_setup_preview_binding: 'other' } },
      { metadata: { ...evidence.metadata, visit_agreement_id: binding.userId } },
    ]) {
      mocks.retrieveIntent.mockResolvedValueOnce({ ...evidence, ...invalid });
      expect(await readHostedPreviewBookedStripeTestPayment(prepared)).toBe('unverified');
    }
    mocks.retrieveIntent.mockClear();
    mocks.retrieveSetup.mockResolvedValueOnce(savedSetup); // loopback metadata, not the hosted setup
    expect(await readHostedPreviewBookedStripeTestPayment(prepared)).toBe('unverified');
    expect(mocks.retrieveIntent).not.toHaveBeenCalled();
    vi.stubEnv('CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_PAYMENT_INTENT_ID', 'unexpected');
    expect(await readHostedPreviewBookedStripeTestPayment(prepared)).toBe('unavailable');
    vi.stubEnv('CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_RECEIPT_ENABLED', 'false');
    vi.stubEnv('CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_PAYMENT_INTENT_ID', evidence.id);
    expect(await readHostedPreviewBookedStripeTestPayment(prepared)).toBe('unavailable');
    expect(mocks.createIntent).not.toHaveBeenCalled();
    expect(mocks.confirmIntent).not.toHaveBeenCalled();
    expect(mocks.listIntents).not.toHaveBeenCalled();
  });

  it.each([
    ['CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_ENABLED', 'false'], ['VERCEL_ENV', 'production'], ['ENV_TARGET', 'local'],
    ['NEXT_PUBLIC_SUPABASE_URL', 'https://outside.supabase.co'], ['NEXT_PUBLIC_SITE_URL', 'https://other.vercel.app'],
    ['NEXT_PUBLIC_SITE_URL', origin + '/'], ['NEXT_PUBLIC_SITE_URL', origin + '?test=true'],
    ['NEXT_PUBLIC_SITE_URL', 'http://' + host], ['VERCEL_PROJECT_PRODUCTION_URL', host],
    ['OFFLINE_ASSEMBLY_PROOF', 'true'], ['SKIP_EMAILS', 'false'], ['STRIPE_INVOICE_PROVIDER', 'sandbox'],
    ['TRANSACTIONAL_RESEND_PROVIDER', 'fake'], ['VISIT_STRIPE_SANDBOX_MODE', 'approved-test'],
    ['VISIT_STRIPE_SANDBOX_SECRET_KEY', 'rk_live_Fictional'], ['VISIT_STRIPE_SANDBOX_SECRET_KEY', 'sk_test_Fictional'],
    ['CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_VISIT_ID', undefined], ['CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_USER_ID', undefined],
    ['CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_OWNER_ID', binding.userId], ['CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_CUSTOMER_ID', undefined],
  ])('closes before SDK access on %s=%s', async (key, value) => {
    vi.stubEnv(key, value);
    expect(hostedStripeTestPreBookingCardSettings()).toBeNull();
    expect(await startOperationalPreBookingStripeTest(binding, undefined, 'hosted-preview')).toEqual({ outcome: 'unavailable' });
    expect(mocks.Stripe).not.toHaveBeenCalled();
  });

  it.each([
    { customer: null }, { customer: 'cus_Another' }, { type: 'link' }, { livemode: true },
    { card: { exp_month: 1, exp_year: 2001 } }, { id: 'pm_Mismatch' },
  ])('rejects unusable linked preview card evidence: %o', async patch => {
    await startOperationalPreBookingStripeTest(binding, undefined, 'hosted-preview');
    mocks.retrieveMethod.mockResolvedValueOnce({ ...testedMethod, ...patch });
    expect(await readOperationalPreBookingStripeTest(binding, sessionId, 'hosted-preview')).toEqual({ outcome: 'unverified' });
  });
});
