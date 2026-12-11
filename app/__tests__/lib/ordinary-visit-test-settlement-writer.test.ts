import Stripe from 'stripe';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({ from: vi.fn(), settings: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase', () => ({ getSupabaseAdmin: () => ({ from: mock.from }) }));
vi.mock('@/lib/ordinary-visit-test-settlement-status', () => ({ ordinaryTestSettlementSettings: mock.settings }));

import { ordinaryTestSettlementMetadata, planOrdinaryTestSettlement } from '@/lib/ordinary-visit-test-settlement-event';
import { recordOrdinaryTestSettlement } from '@/lib/ordinary-visit-test-settlement-writer';

const uuid = (n: number) => '00000000-0000-4000-8000-00000000000' + n;
const accountId = 'acct_Fictional';
const signingSecret = 'whsec_fictional_signing_key';
const scope = {
  visitId: uuid(1), userId: uuid(2), agreementId: uuid(3), bookingId: uuid(4),
  approvalRevision: 1, rateVersion: 'test-v1', endedAtMs: Date.now() - 10_000,
  currency: 'usd' as const, travelCents: 100, onSiteCents: 200, totalCents: 300,
};
const savedAttempt = { accountId, mode: 'test', attempt: {
  scope, intentId: 'pi_TestIntent', customerId: 'cus_TestCustomer', paymentMethodId: 'pm_TestMethod',
} };
const event = {
  id: 'evt_TestSettlement', object: 'event', account: accountId, livemode: false,
  type: 'payment_intent.succeeded', created: Math.floor(Date.now() / 1000), data: { object: {
    object: 'payment_intent', id: 'pi_TestIntent', customer: 'cus_TestCustomer', payment_method: 'pm_TestMethod',
    amount: 300, amount_received: 300, currency: 'usd', status: 'succeeded', livemode: false,
    metadata: ordinaryTestSettlementMetadata(scope),
  } },
};
const payload = JSON.stringify(event);
const input = { rawBody: Buffer.from(payload), scope, savedAttempt,
  signature: Stripe.webhooks.generateTestHeaderString({ payload, secret: signingSecret }) };
const proof = planOrdinaryTestSettlement({ ...input, signingSecret, accountId })!;

function query() {
  return { upsert: vi.fn(), update: vi.fn().mockReturnThis(), select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(), is: vi.fn(), in: vi.fn().mockReturnThis(), maybeSingle: vi.fn() };
}
const receipts = query();
const operations = query();
const seen = { ...proof.verifiedReceiptIdentity, status: 'received', processed_at: null };
const done = { ...seen, status: 'processed', processed_at: new Date().toISOString() };

describe('ordinary test settlement writer', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv('CALMER_ORDINARY_TEST_SETTLEMENT_WRITE_ENABLED', 'true');
    vi.stubEnv('CALMER_ORDINARY_TEST_SETTLEMENT_WEBHOOK_SECRET', signingSecret);
    mock.settings.mockReturnValue({ accountId, ownerId: uuid(8) });
    mock.from.mockImplementation(table => {
      if (table === 'provider_webhook_receipts') return receipts;
      if (table === 'provider_operations') return operations;
      throw new Error('Unexpected table');
    });
    for (const q of [receipts, operations]) {
      q.eq.mockReturnThis();
      q.in.mockReturnThis();
      q.select.mockReturnThis();
      q.update.mockReturnThis();
      q.upsert.mockResolvedValue({ error: null });
      q.is.mockResolvedValue({ error: null });
    }
    receipts.maybeSingle.mockResolvedValueOnce({ data: seen }).mockResolvedValue({ data: done });
    operations.maybeSingle.mockResolvedValue({ data: proof.operation });
  });
  afterEach(() => vi.unstubAllEnvs());

  it('inserts exact proof without replacing anything and only then marks the receipt processed', async () => {
    expect(await recordOrdinaryTestSettlement(input)).toBe('recorded');
    expect(receipts.upsert).toHaveBeenCalledWith(proof.verifiedReceiptIdentity,
      { onConflict: 'provider,provider_event_id', ignoreDuplicates: true });
    expect(operations.upsert).toHaveBeenCalledWith(proof.operation,
      { onConflict: 'provider,idempotency_key', ignoreDuplicates: true });
    expect(operations.maybeSingle.mock.invocationCallOrder[0]).toBeLessThan(receipts.update.mock.invocationCallOrder[0]);
    expect(receipts.in).toHaveBeenCalledWith('status', ['received', 'failed_retryable']);
    expect(receipts.is).toHaveBeenCalledWith('processed_at', null);
    expect(receipts.maybeSingle).toHaveBeenCalledTimes(2);
  });
  it('recovers duplicate delivery without rewriting a processed receipt', async () => {
    receipts.maybeSingle.mockReset().mockResolvedValue({ data: done });
    expect(await recordOrdinaryTestSettlement(input)).toBe('recorded');
    expect(receipts.update).not.toHaveBeenCalled();
  });
  it('rejects a conflicting signed event identity before inserting any proof', async () => {
    receipts.maybeSingle.mockReset().mockResolvedValue({ data: { ...seen, payload_sha256: 'a'.repeat(64) } });
    expect(await recordOrdinaryTestSettlement(input)).toBe('conflict');
    expect(operations.upsert).not.toHaveBeenCalled();
  });
  it('leaves the receipt unprocessed when another payment already owns that visit key', async () => {
    operations.maybeSingle.mockResolvedValue({ data: { ...proof.operation, provider_reference: 'pi_Other' } });
    expect(await recordOrdinaryTestSettlement(input)).toBe('conflict');
    expect(receipts.update).not.toHaveBeenCalled();
  });
  it('does not report success on uncertain write or without processed readback', async () => {
    operations.upsert.mockResolvedValueOnce({ error: { code: 'test_failure' } });
    expect(await recordOrdinaryTestSettlement(input)).toBe('unavailable');
    expect(receipts.update).not.toHaveBeenCalled();
    receipts.maybeSingle.mockReset().mockResolvedValue({ data: seen });
    expect(await recordOrdinaryTestSettlement(input)).toBe('conflict');
  });
  it('does not touch the database when disabled or given untrusted evidence', async () => {
    expect(await recordOrdinaryTestSettlement({ ...input, signature: 'invalid' })).toBe('rejected');
    expect(await recordOrdinaryTestSettlement({ ...input, savedAttempt: null })).toBe('rejected');
    vi.stubEnv('CALMER_ORDINARY_TEST_SETTLEMENT_WRITE_ENABLED', '');
    expect(await recordOrdinaryTestSettlement(input)).toBe('unavailable');
    expect(mock.from).not.toHaveBeenCalled();
  });
});
