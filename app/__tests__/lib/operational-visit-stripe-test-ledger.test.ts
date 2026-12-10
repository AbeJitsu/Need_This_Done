import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  enabled: vi.fn(), readback: vi.fn(), from: vi.fn(), select: vi.fn(), eq: vi.fn(),
  maybeSingle: vi.fn(), insert: vi.fn(), update: vi.fn(), upsert: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase', () => ({ getSupabaseAdmin: () => ({ from: mocks.from }) }));
vi.mock('@/lib/operational-visit-stripe-test-readback', () => ({
  operationalVisitStripeTestReadbackEnabled: mocks.enabled,
  readOperationalVisitStripeTestResult: mocks.readback,
}));
import { readRecordedOperationalVisitStripeTestResult, recordVerifiedOperationalVisitStripeTestLink } from '@/lib/operational-visit-stripe-test-ledger';

const scope = {
  visitId: '00000000-0000-4000-8000-000000000001',
  userId: '00000000-0000-4000-8000-000000000002',
  bookingId: '00000000-0000-4000-8000-000000000003',
  agreementId: '00000000-0000-4000-8000-000000000004',
  approvalRevision: 4, rateVersion: 'test-v1', endedAtMs: 1796916240000,
  currency: 'usd', travelCents: 900, onSiteCents: 1400, totalCents: 2300,
};
const row = {
  provider: 'stripe', operation_type: 'operational_visit_checkout_test_readback',
  idempotency_key: 'calmer-operational-stripe-test:00000000-0000-4000-8000-000000000001:checkout',
  status: 'pending', provider_reference: 'pi_FictionalLedger',
  request_metadata: { scope, customerId: 'cus_FictionalCustomer', paymentMethodId: 'pm_FictionalMethod' },
  response_metadata: { testMode: true, kind: 'readback_only' },
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.enabled.mockReturnValue(true);
  mocks.readback.mockResolvedValue('verified_test_result');
  for (const action of ['from', 'select', 'eq', 'insert', 'update', 'upsert'] as const) {
    mocks[action].mockReturnValue(mocks);
  }
  mocks.maybeSingle.mockResolvedValue({ data: row, error: null });
});

describe('operational Stripe test ledger readback', () => {
  it('fails closed before reading the ledger when the readback gate is disabled', async () => {
    mocks.enabled.mockReturnValueOnce(false);
    expect(await readRecordedOperationalVisitStripeTestResult(scope)).toBe('unavailable');
    expect(mocks.enabled).toHaveBeenCalledExactlyOnceWith(scope);
    expect(mocks.from).not.toHaveBeenCalled();
    expect(mocks.readback).not.toHaveBeenCalled();
  });

  it.each(['verified_test_result', 'unavailable', 'unverified'])(
    'looks up one saved attempt and propagates %s without storing it', async outcome => {
      mocks.readback.mockResolvedValueOnce(outcome);
      expect(await readRecordedOperationalVisitStripeTestResult(scope)).toBe(outcome);
      expect(mocks.from).toHaveBeenCalledExactlyOnceWith('provider_operations');
      expect(mocks.select).toHaveBeenCalledOnce();
      expect(mocks.eq.mock.calls).toContainEqual(['provider', 'stripe']);
      expect(mocks.eq.mock.calls).toContainEqual(['idempotency_key', row.idempotency_key]);
      expect(mocks.maybeSingle).toHaveBeenCalledOnce();
      expect(mocks.readback).toHaveBeenCalledExactlyOnceWith(scope, {
        scope, intentId: row.provider_reference,
        customerId: row.request_metadata.customerId, paymentMethodId: row.request_metadata.paymentMethodId,
      });
      expect(mocks.insert).not.toHaveBeenCalled();
      expect(mocks.update).not.toHaveBeenCalled();
      expect(mocks.upsert).not.toHaveBeenCalled();
    },
  );

  it('treats a missing recorded attempt as unavailable without provider access', async () => {
    mocks.maybeSingle.mockResolvedValueOnce({ data: null, error: null });
    expect(await readRecordedOperationalVisitStripeTestResult(scope)).toBe('unavailable');
    expect(mocks.readback).not.toHaveBeenCalled();
  });

  it('treats a failed ledger read as unverified without accessing the provider', async () => {
    mocks.maybeSingle.mockResolvedValueOnce({ data: null, error: { message: 'Private DB detail' } });
    expect(await readRecordedOperationalVisitStripeTestResult(scope)).toBe('unverified');
    mocks.maybeSingle.mockRejectedValueOnce(new Error('Private DB detail'));
    expect(await readRecordedOperationalVisitStripeTestResult(scope)).toBe('unverified');
    expect(mocks.readback).not.toHaveBeenCalled();
  });

  it.each([
    ['another booking scope', { request_metadata: { ...row.request_metadata, scope: { ...scope, bookingId: scope.visitId } } }],
    ['another linked customer', { request_metadata: { ...row.request_metadata, scope: { ...scope, userId: scope.visitId } } }],
    ['another attempt key', { idempotency_key: row.idempotency_key + ':stale' }],
    ['legacy operation', { operation_type: 'visit_v2_checkout_simulation' }],
    ['a simulated marker', { response_metadata: { testMode: true, kind: 'simulated_checkout_only' } }],
    ['live mode', { response_metadata: { ...row.response_metadata, testMode: false } }],
    ['a corrupt provider reference', { provider_reference: 'not-an-intent' }],
    ['a completed operation', { status: 'succeeded' }],
    ['a different provider', { provider: 'resend' }],
  ])('does not access the provider for %s', async (_reason, patch) => {
    mocks.maybeSingle.mockResolvedValueOnce({ data: { ...row, ...patch }, error: null });
    expect(await readRecordedOperationalVisitStripeTestResult(scope)).toBe('unverified');
    expect(mocks.readback).not.toHaveBeenCalled();
  });
});


describe('separately gated operational Stripe test link provisioning', () => {
  const attempt = {
    scope, intentId: row.provider_reference, customerId: row.request_metadata.customerId,
    paymentMethodId: row.request_metadata.paymentMethodId,
  };
  const missing = { data: null, error: null };
  const match = { data: row, error: null };
  const wrongLink = { data: { ...row, provider_reference: 'pi_AnotherCheckout' }, error: null };

  beforeEach(() => {
    vi.stubEnv('CALMER_OPERATIONAL_TEST_STRIPE_PROVISION_ENABLED', 'true');
    mocks.insert.mockResolvedValue({ error: null });
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it('requires the provisioning flag independently of the readback gate', async () => {
    vi.stubEnv('CALMER_OPERATIONAL_TEST_STRIPE_PROVISION_ENABLED', undefined);
    expect(await recordVerifiedOperationalVisitStripeTestLink(scope, attempt)).toBe('unavailable');
    expect(mocks.from).not.toHaveBeenCalled();
    expect(mocks.readback).not.toHaveBeenCalled();
    expect(mocks.insert).not.toHaveBeenCalled();
  });

  it('rejects a disabled scope gate before any query or provider read', async () => {
    mocks.enabled.mockReturnValueOnce(false);
    expect(await recordVerifiedOperationalVisitStripeTestLink(scope, attempt)).toBe('unavailable');
    expect(mocks.from).not.toHaveBeenCalled();
    expect(mocks.readback).not.toHaveBeenCalled();
    expect(mocks.insert).not.toHaveBeenCalled();
  });

  it('verifies before inserting exactly one link and reads it back', async () => {
    mocks.maybeSingle.mockResolvedValueOnce(missing).mockResolvedValueOnce(match);
    expect(await recordVerifiedOperationalVisitStripeTestLink(scope, attempt)).toBe('recorded');
    expect(mocks.readback).toHaveBeenCalledExactlyOnceWith(scope, attempt);
    expect(mocks.insert).toHaveBeenCalledExactlyOnceWith(row);
    expect(mocks.maybeSingle).toHaveBeenCalledTimes(2);
    expect(mocks.maybeSingle.mock.invocationCallOrder[0]).toBeLessThan(mocks.readback.mock.invocationCallOrder[0]);
    expect(mocks.readback.mock.invocationCallOrder[0]).toBeLessThan(mocks.insert.mock.invocationCallOrder[0]);
    expect(mocks.insert.mock.invocationCallOrder[0]).toBeLessThan(mocks.maybeSingle.mock.invocationCallOrder[1]);
  });

  it.each(['unavailable', 'unverified'])('never writes without verification (%s)', async outcome => {
    mocks.maybeSingle.mockResolvedValueOnce(missing);
    mocks.readback.mockResolvedValueOnce(outcome);
    const result = await recordVerifiedOperationalVisitStripeTestLink(scope, attempt);
    expect(['unavailable', 'unverified']).toContain(result);
    expect(mocks.readback).toHaveBeenCalledOnce();
    expect(mocks.insert).not.toHaveBeenCalled();
  });

  it('returns recorded for an identical existing link without accessing Stripe or writing', async () => {
    mocks.maybeSingle.mockResolvedValueOnce(match);
    expect(await recordVerifiedOperationalVisitStripeTestLink(scope, attempt)).toBe('recorded');
    expect(mocks.maybeSingle).toHaveBeenCalledOnce();
    expect(mocks.insert).not.toHaveBeenCalled();
    expect(mocks.readback).not.toHaveBeenCalled();
  });

  it('refuses a conflicting existing link without accessing Stripe or replacing it', async () => {
    mocks.maybeSingle.mockResolvedValueOnce(wrongLink);
    expect(await recordVerifiedOperationalVisitStripeTestLink(scope, attempt)).toBe('unverified');
    expect(mocks.maybeSingle).toHaveBeenCalledOnce();
    expect(mocks.insert).not.toHaveBeenCalled();
    expect(mocks.readback).not.toHaveBeenCalled();
  });

  it.each([
    ['identical', match, 'recorded'],
    ['conflicting', wrongLink, 'unverified'],
    ['missing', missing, 'unverified'],
  ])('reads an %s concurrent result only once after a unique violation', async (_label, persisted, outcome) => {
    mocks.maybeSingle.mockResolvedValueOnce(missing).mockResolvedValueOnce(persisted);
    mocks.insert.mockResolvedValueOnce({ error: { code: '23505' } });
    expect(await recordVerifiedOperationalVisitStripeTestLink(scope, attempt)).toBe(outcome);
    expect(mocks.maybeSingle).toHaveBeenCalledTimes(2);
    expect(mocks.insert).toHaveBeenCalledExactlyOnceWith(row);
    expect(mocks.readback).toHaveBeenCalledOnce();
  });

  it('never treats a successful insert response without exact readback as recorded', async () => {
    mocks.maybeSingle.mockResolvedValueOnce(missing).mockResolvedValueOnce(wrongLink);
    expect(await recordVerifiedOperationalVisitStripeTestLink(scope, attempt)).toBe('unverified');
    expect(mocks.maybeSingle).toHaveBeenCalledTimes(2);
    expect(mocks.insert).toHaveBeenCalledOnce();
  });

  it('denies a failed ledger lookup or a non-conflict insert error', async () => {
    mocks.maybeSingle.mockResolvedValueOnce({ data: null, error: { code: 'XX000' } });
    expect(await recordVerifiedOperationalVisitStripeTestLink(scope, attempt)).toBe('unverified');
    expect(mocks.readback).not.toHaveBeenCalled();
    expect(mocks.insert).not.toHaveBeenCalled();
    mocks.maybeSingle.mockResolvedValueOnce(missing);
    mocks.insert.mockResolvedValueOnce({ error: { code: 'XX000' } });
    expect(await recordVerifiedOperationalVisitStripeTestLink(scope, attempt)).toBe('unverified');
    expect(mocks.maybeSingle).toHaveBeenCalledTimes(2);
    expect(mocks.insert).toHaveBeenCalledOnce();
  });
});
