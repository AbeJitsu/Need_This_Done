import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const create = vi.fn(), readSession = vi.fn(), readSetup = vi.fn(), readCard = vi.fn(), link = vi.fn(), readCustomer = vi.fn(), store = vi.fn();
  const Stripe = vi.fn(function () {
    return { checkout: { sessions: { create, retrieve: readSession } }, setupIntents: { retrieve: readSetup },
      paymentMethods: { retrieve: readCard }, customers: { retrieve: readCustomer } };
  });
  return { Stripe, create, readSession, readSetup, readCard, link, readCustomer, store };
});
vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase', () => ({ getSupabaseAdmin: () => ({ db: 'mock' }) }));
vi.mock('@/lib/ordinary-booking-stripe-customer-link-store', () => ({ storeOrdinaryStripeCustomerLink: mocks.store }));
vi.mock('stripe', () => ({ default: mocks.Stripe }));
vi.mock('@/lib/ordinary-booking-stripe-customer-link-loader', () => ({ loadOrdinaryStripeCustomerLink: mocks.link }));

import {
  ordinaryStripeTestCardSetupAvailable, ordinaryStripeTestCardSetupSettings,
  startOrdinaryStripeTestCardSetup, verifyOrdinaryStripeTestCardSetup,
} from '@/lib/ordinary-stripe-test-card-setup';
import { ordinaryBookingCardSetupMetadata } from '@/lib/operational-ordinary-booking-card-evidence';
import { APPROVED_CLOUD_SUPABASE_URL } from '@/lib/request-only-staging-profile.mjs';

const uuid = (n: number) => '00000000-0000-4000-8000-00000000000' + n;
const ownerId = uuid(1);
const binding = { visitId: uuid(2), userId: uuid(3), suggestionId: uuid(4), revision: 2 };
const host = 'protected-card-git-preview.vercel.app';
const origin = 'https://' + host;
const stripeAccount = 'acct_Fictional';
const customer = 'cus_Fictional';
const sessionId = 'cs_test_Fictional';
const intentId = 'seti_Fictional';
const methodId = 'pm_Fictional';
const checkoutUrl = 'https://checkout.stripe.com/c/pay/' + sessionId + '#fake-fragment';
const tags = ordinaryBookingCardSetupMetadata(binding);
const open = {
  id: sessionId, object: 'checkout.session', mode: 'setup', livemode: false, status: 'open',
  payment_status: 'no_payment_required', amount_total: null, payment_intent: null, client_reference_id: binding.visitId,
  customer, setup_intent: null, metadata: tags, url: checkoutUrl,
};
const completed = { ...open, status: 'complete', setup_intent: intentId, url: null };
const intent = { id: intentId, object: 'setup_intent', livemode: false, status: 'succeeded', usage: 'off_session',
  customer, payment_method: methodId, metadata: tags };
const method = { id: methodId, object: 'payment_method', livemode: false, type: 'card', customer,
  card: { exp_month: 12, exp_year: 2099 } };

describe('ordinary preview Stripe test setup only', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    for (const [key, value] of Object.entries({
      ENV_TARGET: 'cloud', VERCEL_ENV: 'preview', VERCEL_URL: host, NEXT_PUBLIC_SITE_URL: origin,
      NEXT_PUBLIC_SUPABASE_URL: APPROVED_CLOUD_SUPABASE_URL, VERCEL_PROJECT_PRODUCTION_URL: 'protected-card-live.vercel.app',
      SKIP_CACHE: 'false', REDIS_URL: 'redis://fictional.invalid', SKIP_EMAILS: 'true', OFFLINE_ASSEMBLY_PROOF: 'false', STRIPE_INVOICE_PROVIDER: 'disabled', TRANSACTIONAL_RESEND_PROVIDER: 'disabled',
      CALMER_ORDINARY_STRIPE_CUSTOMER_LINK_READ_ENABLED: 'true', CALMER_OPERATIONAL_VISIT_BOOKING_ENABLED: 'true',
      CALMER_OPERATIONAL_VISIT_ACCESS_ENABLED: 'true', CALMER_OPERATIONAL_VISIT_REQUIRE_CARD_SETUP: 'true',
      CALMER_ORDINARY_STRIPE_TEST_CARD_SETUP_ENABLED: 'true', CALMER_ORDINARY_STRIPE_TEST_CARD_SETUP_ACCOUNT_ID: stripeAccount,
      CALMER_ORDINARY_STRIPE_TEST_CARD_SETUP_SECRET_KEY: 'rk_test_Fictional', CALMER_REQUEST_PILOT_OWNER_ID: ownerId,
    })) vi.stubEnv(key, value);
    mocks.link.mockResolvedValue({ customerId: customer });
    mocks.create.mockResolvedValue(open);
    mocks.readSession.mockResolvedValue(completed);
    mocks.readSetup.mockResolvedValue(intent);
    mocks.readCard.mockResolvedValue(method);
  });
  afterEach(() => vi.unstubAllEnvs());

  it('preflights only the saved account-scoped customer association', async () => {
    expect(ordinaryStripeTestCardSetupSettings()).toEqual({ ownerId, origin });
    expect(await ordinaryStripeTestCardSetupAvailable(binding)).toBe(true);
    expect(mocks.link).toHaveBeenCalledExactlyOnceWith({ userId: binding.userId, stripeAccountId: stripeAccount, mode: 'test' },
      'ordinary-test-preview');
    expect(mocks.Stripe).not.toHaveBeenCalled();
    mocks.link.mockResolvedValue(null);
    expect(await startOrdinaryStripeTestCardSetup(binding)).toBeNull();
    expect(mocks.Stripe).not.toHaveBeenCalled();
  });

  it('connects only a pinned pre-existing test customer on explicit setup, after storage readback', async () => {
    vi.stubEnv('CALMER_ORDINARY_STRIPE_TEST_CUSTOMER_LINK_WRITE_ENABLED', 'true');
    vi.stubEnv('CALMER_ORDINARY_STRIPE_TEST_CUSTOMER_LINK_VISIT_ID', binding.visitId);
    vi.stubEnv('CALMER_ORDINARY_STRIPE_TEST_CUSTOMER_LINK_USER_ID', binding.userId);
    vi.stubEnv('CALMER_ORDINARY_STRIPE_TEST_CUSTOMER_LINK_CUSTOMER_ID', customer);
    mocks.link.mockResolvedValue(null);
    expect(await ordinaryStripeTestCardSetupAvailable(binding)).toBe(true);
    expect(mocks.Stripe).not.toHaveBeenCalled();
    expect(await startOrdinaryStripeTestCardSetup({ ...binding, visitId: uuid(8) })).toBeNull();
    expect(mocks.readCustomer).not.toHaveBeenCalled();
    const evidence = { id: customer, object: 'customer', livemode: false, metadata: {
      booking_customer_account_id: binding.userId, booking_customer_purpose: 'ordinary_booking_stripe_customer_link_v1',
    } };
    mocks.readCustomer.mockResolvedValue(evidence);
    mocks.store.mockResolvedValueOnce('conflict');
    expect(await startOrdinaryStripeTestCardSetup(binding)).toBeNull();
    expect(mocks.create).not.toHaveBeenCalled();
    mocks.store.mockImplementationOnce(async () => {
      mocks.link.mockResolvedValue({ customerId: customer });
      return 'saved';
    });
    expect(await startOrdinaryStripeTestCardSetup(binding)).toEqual({ sessionId, checkoutUrl });
    expect(mocks.readCustomer).toHaveBeenLastCalledWith(customer, { stripeAccount });
    expect(mocks.store).toHaveBeenLastCalledWith({ db: 'mock' },
      { userId: binding.userId, stripeAccountId: stripeAccount, mode: 'test' }, stripeAccount, customer, evidence);
    expect(mocks.create).toHaveBeenCalledTimes(1);
  });

  it('creates a setup-only session with account-scoped stable idempotency and reopens the saved ID without creation', async () => {
    expect(await startOrdinaryStripeTestCardSetup(binding)).toEqual({ sessionId, checkoutUrl });
    expect(await startOrdinaryStripeTestCardSetup(binding)).toEqual({ sessionId, checkoutUrl });
    const [params, options] = mocks.create.mock.calls[0];
    expect(params).toMatchObject({ customer, mode: 'setup', metadata: tags,
      setup_intent_data: { metadata: tags }, success_url: origin + '/my-visits', cancel_url: origin + '/my-visits' });
    for (const field of ['amount', 'amount_total', 'line_items', 'payment_intent_data']) expect(params).not.toHaveProperty(field);
    expect(options).toEqual({ stripeAccount, idempotencyKey: expect.stringMatching(/^ordinary-test-setup:[a-f0-9]{64}$/) });
    expect(mocks.create.mock.calls[1][1]).toEqual(options);
    mocks.readSession.mockResolvedValueOnce(open);
    expect(await startOrdinaryStripeTestCardSetup(binding, sessionId)).toEqual({ sessionId, checkoutUrl });
    expect(mocks.readSession).toHaveBeenCalledExactlyOnceWith(sessionId, { stripeAccount });
    expect(mocks.create).toHaveBeenCalledTimes(2);
  });

  it('replaces only the exact expired test session, with a stable distinct idempotency key', async () => {
    const replacement = 'cs_test_Replacement';
    const replacementUrl = 'https://checkout.stripe.com/c/pay/' + replacement;
    mocks.create.mockResolvedValue({ ...open, id: replacement, url: replacementUrl });
    mocks.readSession.mockResolvedValue({ ...open, status: 'expired', url: null });
    expect(await startOrdinaryStripeTestCardSetup(binding, sessionId)).toBeNull();
    expect(mocks.create).not.toHaveBeenCalled();
    for (let i = 0; i < 2; i++) expect(await startOrdinaryStripeTestCardSetup(binding, sessionId, true)).toEqual({
      sessionId: replacement, checkoutUrl: replacementUrl, replacedSessionId: sessionId,
    });
    expect(mocks.create.mock.calls[0][1]).toEqual({ stripeAccount,
      idempotencyKey: expect.stringMatching(/^ordinary-test-setup-replacement:[a-f0-9]{64}$/) });
    expect(mocks.create.mock.calls[1][1]).toEqual(mocks.create.mock.calls[0][1]);
    mocks.readSession.mockResolvedValueOnce({ ...open, status: 'expired', customer: 'cus_Unrelated' })
      .mockResolvedValueOnce(completed);
    expect(await startOrdinaryStripeTestCardSetup(binding, sessionId, true)).toBeNull();
    expect(await startOrdinaryStripeTestCardSetup(binding, sessionId, true)).toBeNull();
    expect(mocks.create).toHaveBeenCalledTimes(2);
  });

  it('reads the exact attached non-expired card through every account-scoped provider request', async () => {
    expect(await verifyOrdinaryStripeTestCardSetup(binding, sessionId)).toBe(true);
    expect(mocks.readSession).toHaveBeenCalledExactlyOnceWith(sessionId, { stripeAccount });
    expect(mocks.readSetup).toHaveBeenCalledExactlyOnceWith(intentId, { stripeAccount });
    expect(mocks.readCard).toHaveBeenCalledExactlyOnceWith(methodId, { stripeAccount });
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it('rejects wrong intent, borrowed checkout URL, and detached card without falling back', async () => {
    mocks.readSetup.mockResolvedValueOnce({ ...intent, metadata: { ...tags, visit_setup_preview_binding: 'wrong' } });
    expect(await verifyOrdinaryStripeTestCardSetup(binding, sessionId)).toBe(false);
    expect(mocks.readCard).not.toHaveBeenCalled();
    mocks.readCard.mockResolvedValueOnce({ ...method, customer: null });
    expect(await verifyOrdinaryStripeTestCardSetup(binding, sessionId)).toBe(false);
    mocks.create.mockResolvedValueOnce({ ...open, url: 'https://checkout.stripe.com/c/pay/cs_test_Unrelated' });
    expect(await startOrdinaryStripeTestCardSetup(binding)).toBeNull();
    mocks.readSession.mockResolvedValueOnce({ ...completed, setup_intent: null, payment_intent: 'pi_MustNotRead', mode: 'payment' });
    expect(await verifyOrdinaryStripeTestCardSetup(binding, sessionId)).toBe(false);
    expect(mocks.readSetup).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['VERCEL_ENV', 'production'], ['SKIP_CACHE', 'true'], ['REDIS_URL', undefined], ['NEXT_PUBLIC_SITE_URL', 'https://elsewhere.vercel.app'],
    ['NEXT_PUBLIC_SUPABASE_URL', 'https://other.supabase.co'], ['OFFLINE_ASSEMBLY_PROOF', 'true'],
    ['TRANSACTIONAL_RESEND_PROVIDER', 'fake'], ['STRIPE_INVOICE_PROVIDER', 'live'],
    ['CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_ENABLED', 'true'], ['CALMER_ORDINARY_STRIPE_TEST_CARD_SETUP_ENABLED', undefined],
    ['CALMER_ORDINARY_STRIPE_TEST_CARD_SETUP_SECRET_KEY', 'rk_live_Fictional'],
    ['CALMER_ORDINARY_STRIPE_TEST_CARD_SETUP_ACCOUNT_ID', 'cus_Wrong'],
  ])('refuses %s=%s before reads and external I/O', async (key, value) => {
    vi.stubEnv(key, value);
    expect(await ordinaryStripeTestCardSetupAvailable(binding)).toBe(false);
    expect(await startOrdinaryStripeTestCardSetup(binding)).toBeNull();
    expect(await verifyOrdinaryStripeTestCardSetup(binding, sessionId)).toBe(false);
    expect(mocks.link).not.toHaveBeenCalled();
    expect(mocks.Stripe).not.toHaveBeenCalled();
  });
});
