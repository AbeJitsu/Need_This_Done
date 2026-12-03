import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { create, retrieve, retrieveIntent, Stripe } = vi.hoisted(() => {
  const create = vi.fn(), retrieve = vi.fn(), retrieveIntent = vi.fn();
  return { create, retrieve, retrieveIntent, Stripe: vi.fn(function () {
    return { checkout: { sessions: { create, retrieve } }, setupIntents: { retrieve: retrieveIntent } };
  }) };
});
vi.mock('server-only', () => ({}));
vi.mock('stripe', () => ({ default: Stripe }));
import { createVisitSandboxSetup, verifyVisitSandboxSetup } from '@/lib/visit-stripe-sandbox';

const agreement = {
  visitId: '00000000-0000-4000-8000-000000000001', agreementId: '00000000-0000-4000-8000-000000000002',
  customerId: 'cus_Fictional', consentedAt: '2026-12-03T11:00:00.000Z', termsVersion: 'visit-labor-v1',
  authorization: 'arrival-and-final-labor', maximumLaborCents: 16000,
};
const tags = { visit_id: agreement.visitId, visit_agreement_id: agreement.agreementId, visit_payment_purpose: 'setup' };
const session = {
  id: 'cs_test_Fictional', object: 'checkout.session', mode: 'setup', livemode: false, status: 'open',
  payment_status: 'no_payment_required', amount_total: null, payment_intent: null,
  customer: agreement.customerId, client_reference_id: agreement.visitId, metadata: tags,
  setup_intent: null, url: 'https://checkout.stripe.com/c/pay/cs_test_Fictional',
};
const finished = { ...session, status: 'complete', setup_intent: 'seti_Fictional', url: null };
const intent = {
  id: 'seti_Fictional', object: 'setup_intent', livemode: false, status: 'succeeded', usage: 'off_session',
  customer: agreement.customerId, payment_method: 'pm_Fictional', metadata: tags,
};

beforeEach(() => {
  vi.clearAllMocks();
  create.mockReset().mockResolvedValue(session);
  retrieve.mockReset().mockResolvedValue(finished);
  retrieveIntent.mockReset().mockResolvedValue(intent);
  for (const [name, value] of Object.entries({
    VISIT_STRIPE_SANDBOX_MODE: 'approved-test', VISIT_STRIPE_SANDBOX_SECRET_KEY: 'rk_test_UnitFixture',
    ENV_TARGET: 'local', VISIT_REQUEST_TEST_MODE: 'true', NEXT_PUBLIC_SITE_URL: 'http://127.0.0.1:3100',
    NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321', OFFLINE_ASSEMBLY_PROOF: 'false', SKIP_EMAILS: 'true',
    STRIPE_INVOICE_PROVIDER: 'disabled', TRANSACTIONAL_RESEND_PROVIDER: 'fake',
  })) vi.stubEnv(name, value);
});
afterEach(() => vi.unstubAllEnvs());

describe('isolated Stripe setup adapter', () => {
  it.each([
    ['VISIT_STRIPE_SANDBOX_MODE', 'disabled'],
    ['VISIT_STRIPE_SANDBOX_SECRET_KEY', 'sk_live_WrongMode'],
    ['VISIT_STRIPE_SANDBOX_SECRET_KEY', 'pk_test_WrongKind'],
    ['STRIPE_INVOICE_PROVIDER', 'sandbox'],
    ['OFFLINE_ASSEMBLY_PROOF', 'true'],
    ['NEXT_PUBLIC_SUPABASE_URL', 'https://example.invalid'],
    ['NEXT_PUBLIC_SITE_URL', 'https://example.invalid'],
    ['TRANSACTIONAL_RESEND_PROVIDER', 'live'],
    ['SKIP_EMAILS', 'false'],
    ['ENV_TARGET', 'production'],
  ])('refuses %s=%s before initializing the client', async (key, value) => {
    vi.stubEnv(key, value);
    expect(await createVisitSandboxSetup(agreement)).toBeNull();
    expect(await verifyVisitSandboxSetup(agreement, session.id)).toBeNull();
    expect(Stripe).not.toHaveBeenCalled();
  });

  it('creates only a no-payment Checkout Session with the existing agreement key', async () => {
    expect(await createVisitSandboxSetup(agreement)).toEqual({ sessionId: session.id, checkoutUrl: session.url });
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ mode: 'setup', customer: agreement.customerId, setup_intent_data: { metadata: tags } }),
      { idempotencyKey: 'visit-billing:test:' + agreement.visitId + ':setup:' + agreement.agreementId });
    expect(create.mock.calls[0][0]).not.toHaveProperty('line_items');
  });

  it.each([
    { livemode: true }, { mode: 'payment' }, { amount_total: 10000 }, { payment_intent: 'pi_Unexpected' },
    { customer: 'cus_Unrelated' }, { client_reference_id: 'other' }, { metadata: { ...tags, visit_payment_purpose: 'arrival' } },
    { url: 'https://checkout.stripe.com.example.invalid/c/pay/x' }, { url: 'http://checkout.stripe.com/c/pay/x' },
    { url: 'https://checkout.stripe.com/redirect' },
  ])('refuses an unexpected Stripe response: %o', async (changed) => {
    create.mockResolvedValueOnce({ ...session, ...changed });
    expect(await createVisitSandboxSetup(agreement)).toBeNull();
  });

  it('retrieves and verifies a matched completed no-charge session and SetupIntent', async () => {
    expect(await verifyVisitSandboxSetup(agreement, session.id)).toEqual({ sessionId: session.id, setupIntentId: intent.id });
    expect(retrieve).toHaveBeenCalledWith(session.id);
    expect(retrieveIntent).toHaveBeenCalledWith(intent.id);
    expect(create).not.toHaveBeenCalled();
  });

  it('does not trust a live or unfinished session, or a mismatched intent', async () => {
    expect(await verifyVisitSandboxSetup(agreement, 'cs_live_Wrong')).toBeNull();
    retrieve.mockResolvedValueOnce(session);
    expect(await verifyVisitSandboxSetup(agreement, session.id)).toBeNull();
    expect(retrieveIntent).not.toHaveBeenCalled();
    retrieveIntent.mockResolvedValueOnce({ ...intent, customer: 'cus_Unrelated' });
    expect(await verifyVisitSandboxSetup(agreement, session.id)).toBeNull();
  });

  it('does not echo provider exception contents', async () => {
    create.mockRejectedValueOnce(new Error('untrusted provider data'));
    await expect(createVisitSandboxSetup(agreement)).rejects.toThrow(/^Sandbox card setup could not be started\.$/);
  });
});
