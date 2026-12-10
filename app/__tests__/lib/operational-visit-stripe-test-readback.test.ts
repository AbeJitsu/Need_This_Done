import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { Stripe, retrieve, create, confirm } = vi.hoisted(() => {
  const retrieve = vi.fn(), create = vi.fn(), confirm = vi.fn();
  return { retrieve, create, confirm, Stripe: vi.fn(function (_key: string) {
    return { paymentIntents: { retrieve, create, confirm } };
  }) };
});
vi.mock('server-only', () => ({}));
vi.mock('stripe', () => ({ default: Stripe }));
import { readOperationalVisitStripeTestResult } from '@/lib/operational-visit-stripe-test-readback';

const scope = {
  visitId: '00000000-0000-4000-8000-000000000001',
  userId: '00000000-0000-4000-8000-000000000002',
  bookingId: '00000000-0000-4000-8000-000000000003',
  agreementId: '00000000-0000-4000-8000-000000000004',
  approvalRevision: 4, rateVersion: 'test-v1', endedAtMs: 1796916240000,
  currency: 'usd', travelCents: 900, onSiteCents: 1400, totalCents: 2300,
};
const attempt = {
  intentId: 'pi_FictionalCheckout', customerId: 'cus_FictionalCustomer',
  paymentMethodId: 'pm_FictionalMethod', scope,
};
const evidence = {
  id: attempt.intentId, object: 'payment_intent', livemode: false, status: 'succeeded',
  customer: attempt.customerId, payment_method: attempt.paymentMethodId, currency: 'usd',
  amount: scope.totalCents, amount_received: scope.totalCents,
  metadata: {
    visit_id: scope.visitId, visit_booking_id: scope.bookingId, visit_agreement_id: scope.agreementId,
    visit_approval_revision: '4', visit_rate_version: 'test-v1', visit_checkout_ended_at_ms: '1796916240000',
    visit_payment_purpose: 'operational_test_checkout',
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  retrieve.mockReset().mockResolvedValue(evidence);
  for (const [name, value] of Object.entries({
    CALMER_OPERATIONAL_TEST_STRIPE_READBACK_ENABLED: 'true',
    CALMER_LOCAL_TEST_CARD_EVIDENCE_VISIT_ID: scope.visitId,
    CALMER_LOCAL_TEST_CARD_EVIDENCE_USER_ID: scope.userId,
    VISIT_STRIPE_SANDBOX_SECRET_KEY: 'rk_test_FictionalFixture',
    VISIT_STRIPE_SANDBOX_MODE: undefined,
    VISIT_STRIPE_SANDBOX_ARRIVAL_EXECUTION: undefined,
    VISIT_STRIPE_SANDBOX_CHECKOUT_EXECUTION: undefined,
    ENV_TARGET: 'local', VERCEL_ENV: undefined, VISIT_REQUEST_TEST_MODE: 'true',
    NEXT_PUBLIC_SITE_URL: 'http://127.0.0.1:3100',
    NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321', OFFLINE_ASSEMBLY_PROOF: 'false', SKIP_EMAILS: 'true',
    STRIPE_INVOICE_PROVIDER: 'disabled', TRANSACTIONAL_RESEND_PROVIDER: 'disabled',
  })) vi.stubEnv(name, value);
});

afterEach(() => {
  expect(create).not.toHaveBeenCalled();
  expect(confirm).not.toHaveBeenCalled();
  vi.unstubAllEnvs();
});

describe('isolated Stripe test checkout readback', () => {
  it('retrieves exactly one server-recorded intent, returning only a status', async () => {
    expect(await readOperationalVisitStripeTestResult(scope, attempt)).toBe('verified_test_result');
    expect(Stripe).toHaveBeenCalledOnce();
    expect(Stripe.mock.calls[0]?.[0]).toBe('rk_test_FictionalFixture');
    expect(retrieve).toHaveBeenCalledExactlyOnceWith(attempt.intentId);
  });

  it.each([
    ['CALMER_OPERATIONAL_TEST_STRIPE_READBACK_ENABLED', undefined],
    ['CALMER_LOCAL_TEST_CARD_EVIDENCE_VISIT_ID', scope.bookingId],
    ['CALMER_LOCAL_TEST_CARD_EVIDENCE_USER_ID', scope.agreementId],
    ['ENV_TARGET', 'cloud'],
    ['VERCEL_ENV', 'production'],
    ['NEXT_PUBLIC_SUPABASE_URL', 'http://localhost:54321'],
    ['NEXT_PUBLIC_SITE_URL', 'http://127.0.0.1:3100/unexpected'],
    ['NEXT_PUBLIC_SITE_URL', 'https://outside.invalid'],
    ['VISIT_REQUEST_TEST_MODE', 'false'],
    ['VISIT_STRIPE_SANDBOX_MODE', 'approved-test'],
    ['OFFLINE_ASSEMBLY_PROOF', 'true'],
    ['STRIPE_INVOICE_PROVIDER', 'sandbox'],
    ['TRANSACTIONAL_RESEND_PROVIDER', 'fake'],
    ['SKIP_EMAILS', 'false'],
    ['VISIT_STRIPE_SANDBOX_SECRET_KEY', 'sk_test_FictionalFixture'],
    ['VISIT_STRIPE_SANDBOX_SECRET_KEY', 'rk_live_FictionalFixture'],
  ])('refuses %s=%s before creating the Stripe client', async (key, value) => {
    vi.stubEnv(key, value);
    expect(await readOperationalVisitStripeTestResult(scope, attempt)).toBe('unavailable');
    expect(Stripe).not.toHaveBeenCalled();
    expect(retrieve).not.toHaveBeenCalled();
  });

  it.each([
    { ...attempt, intentId: 'unexpected' },
    { ...attempt, scope: { ...scope, endedAtMs: scope.endedAtMs + 1000 } },
    { ...attempt, scope: { ...scope, bookingId: scope.agreementId } },
    { ...attempt, scope: { ...scope, userId: scope.agreementId } },
    undefined,
  ])('refuses an absent or mismatched recorded attempt before provider access', async saved => {
    expect(await readOperationalVisitStripeTestResult(scope, saved)).toBe('unavailable');
    expect(Stripe).not.toHaveBeenCalled();
    expect(retrieve).not.toHaveBeenCalled();
  });

  it.each([
    { livemode: true },
    { status: 'processing' },
    { amount_received: 2299 },
    { metadata: { ...evidence.metadata, visit_booking_id: scope.agreementId } },
  ])('returns unverified for nonmatching provider evidence', async patch => {
    retrieve.mockResolvedValueOnce({ ...evidence, ...patch });
    expect(await readOperationalVisitStripeTestResult(scope, attempt)).toBe('unverified');
    expect(retrieve).toHaveBeenCalledExactlyOnceWith(attempt.intentId);
  });

  it('does not retry a failed retrieval or expose provider errors', async () => {
    retrieve.mockRejectedValueOnce(new Error('Private provider details'));
    expect(await readOperationalVisitStripeTestResult(scope, attempt)).toBe('unverified');
    expect(retrieve).toHaveBeenCalledExactlyOnceWith(attempt.intentId);
  });
});
