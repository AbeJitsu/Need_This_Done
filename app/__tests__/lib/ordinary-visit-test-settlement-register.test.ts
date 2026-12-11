import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({
  retrieve: vi.fn(), from: vi.fn(), readScope: vi.fn(), settings: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('stripe', () => ({
  default: class { paymentIntents = { retrieve: mocks.retrieve }; },
}));
vi.mock('@/lib/supabase', () => ({ getSupabaseAdmin: () => ({ from: mocks.from }) }));
vi.mock('@/lib/ordinary-visit-test-settlement-writer', () => ({ ordinaryTestSettlementWriteSettings: mocks.settings }));
vi.mock('@/lib/ordinary-visit-test-settlement-attempt', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/ordinary-visit-test-settlement-attempt')>(),
  readPinnedOrdinaryCheckout: mocks.readScope,
}));
import { ordinaryTestSettlementMetadata } from '@/lib/ordinary-visit-test-settlement-event';
import { registerPinnedOrdinaryTestSettlementAttempt } from '@/lib/ordinary-visit-test-settlement-register';

const uuid = (n: number) => '00000000-0000-4000-8000-00000000000' + n;
const ownerId = uuid(1), accountId = 'acct_Fictional';
const scope = {
  visitId: uuid(2), userId: uuid(3), agreementId: uuid(4), bookingId: uuid(5), approvalRevision: 1,
  rateVersion: 'test-v1', endedAtMs: Date.now() - 10_000, currency: 'usd' as const,
  travelCents: 100, onSiteCents: 200, totalCents: 300,
};
const intent = {
  id: 'pi_Fictional', object: 'payment_intent', livemode: false, status: 'requires_confirmation',
  amount: 300, amount_received: 0, currency: 'usd', customer: 'cus_Fictional', payment_method: 'pm_Fictional',
  metadata: ordinaryTestSettlementMetadata(scope),
};
const query = { select: vi.fn(), eq: vi.fn(), maybeSingle: vi.fn(), upsert: vi.fn() };

describe('register an independently pinned ordinary Stripe test attempt', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    for (const [name, value] of Object.entries({
      REGISTER_ENABLED: 'true', WEBHOOK_VISIT_ID: scope.visitId, EXPECTED_USER_ID: scope.userId,
      EXPECTED_INTENT_ID: intent.id, EXPECTED_CUSTOMER_ID: intent.customer,
      EXPECTED_METHOD_ID: intent.payment_method, READ_ONLY_KEY: 'rk_test_FictionalOnly',
    })) vi.stubEnv('CALMER_ORDINARY_TEST_SETTLEMENT_' + name, value);
    query.select.mockReturnThis();
    query.eq.mockReturnThis();
    query.maybeSingle.mockResolvedValue({ data: null });
    query.upsert.mockResolvedValue({ error: null });
    mocks.settings.mockReturnValue({ ownerId, accountId });
    mocks.from.mockReturnValue(query);
    mocks.readScope.mockResolvedValue(scope);
    mocks.retrieve.mockResolvedValue(intent);
  });
  afterEach(() => vi.unstubAllEnvs());

  it('reads only the pinned test intent and registers exact evidence using insert-only readback', async () => {
    query.upsert.mockImplementation(row => {
      query.maybeSingle.mockResolvedValue({ data: row });
      return Promise.resolve({ error: null });
    });
    expect(await registerPinnedOrdinaryTestSettlementAttempt(ownerId, scope.visitId)).toBe('recorded');
    expect(mocks.retrieve).toHaveBeenCalledWith(intent.id, { stripeAccount: accountId });
    expect(query.upsert).toHaveBeenCalledWith(expect.objectContaining({
      provider_reference: intent.id, status: 'pending',
      request_metadata: { scope, mode: 'test', accountId, customerId: intent.customer, paymentMethodId: intent.payment_method },
    }), { onConflict: 'provider,idempotency_key', ignoreDuplicates: true });
  });
  it('refuses the wrong operator or a missing independent pin before touching Stripe', async () => {
    expect(await registerPinnedOrdinaryTestSettlementAttempt(scope.userId, scope.visitId)).toBe('unavailable');
    vi.stubEnv('CALMER_ORDINARY_TEST_SETTLEMENT_EXPECTED_METHOD_ID', '');
    expect(await registerPinnedOrdinaryTestSettlementAttempt(ownerId, scope.visitId)).toBe('unavailable');
    expect(mocks.retrieve).not.toHaveBeenCalled();
  });
  it.each([{ livemode: true }, { status: 'succeeded' }, { amount_received: 1 }, { customer: 'cus_Wrong' },
    { amount: 299 }, { payment_method: 'pm_Wrong' }, { metadata: {} }])('rejects provider mismatch %#', async patch => {
    mocks.retrieve.mockResolvedValue({ ...intent, ...patch });
    expect(await registerPinnedOrdinaryTestSettlementAttempt(ownerId, scope.visitId)).toBe('unverified');
    expect(query.upsert).not.toHaveBeenCalled();
  });
  it('never writes after a checkout change or replaces a prior attempt for the visit', async () => {
    mocks.readScope.mockResolvedValueOnce(scope).mockResolvedValueOnce({ ...scope, approvalRevision: 2 });
    expect(await registerPinnedOrdinaryTestSettlementAttempt(ownerId, scope.visitId)).toBe('conflict');
    query.maybeSingle.mockResolvedValue({ data: { provider_reference: 'pi_Different' } });
    expect(await registerPinnedOrdinaryTestSettlementAttempt(ownerId, scope.visitId)).toBe('conflict');
    expect(query.upsert).not.toHaveBeenCalled();
  });
});
