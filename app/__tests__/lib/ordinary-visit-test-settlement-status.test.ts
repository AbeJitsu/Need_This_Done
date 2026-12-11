import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ from: vi.fn(), admin: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase', () => ({ getSupabaseAdmin: mocks.admin }));

import { attemptType, ordinaryTestSettlementAttemptKey } from '@/lib/ordinary-visit-test-settlement-attempt';
import { loadOrdinaryVisitTestSettlementStatus } from '@/lib/ordinary-visit-test-settlement-status';
import { APPROVED_CLOUD_SUPABASE_URL } from '@/lib/request-only-staging-profile.mjs';

const uuid = (n: number) => '00000000-0000-4000-8000-00000000000' + n;
const ownerId = uuid(1);
const scope = { visitId: uuid(2), userId: uuid(3), bookingId: uuid(4), agreementId: uuid(5),
  approvalRevision: 2, rateVersion: 'test-v1', endedAtMs: 1796916240000,
  currency: 'usd', travelCents: 100, onSiteCents: 200, totalCents: 300 };
const accountId = 'acct_Fictional';
const operationType = 'ordinary_visit_stripe_test_settlement_v1';
const key = [operationType, accountId, 'test', scope.visitId].join(':');
const proof = {
  provider: 'stripe', operation_type: operationType, idempotency_key: key, provider_reference: 'pi_Fictional', status: 'succeeded',
  request_metadata: { accountId, mode: 'test', scope },
  response_metadata: { intentId: 'pi_Fictional', status: 'succeeded', eventType: 'payment_intent.succeeded',
    eventId: 'evt_Fictional', payloadSha256: 'a'.repeat(64), livemode: false, currency: 'usd', amountCents: 300, amountReceivedCents: 300 },
};
const webhook = { provider: 'stripe', provider_event_id: proof.response_metadata.eventId, payload_sha256: proof.response_metadata.payloadSha256,
  signature_verified: true, status: 'processed', processed_at: '2026-12-11T00:00:00Z' };
const query = () => ({ select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), maybeSingle: vi.fn() });
const operations = query(), attempts = query(), receipts = query();
const attempt = {
  provider: 'stripe', operation_type: attemptType, idempotency_key: ordinaryTestSettlementAttemptKey(accountId, scope.visitId),
  provider_reference: proof.provider_reference, status: 'pending',
  request_metadata: { accountId, mode: 'test', scope, customerId: 'cus_Fictional', paymentMethodId: 'pm_Fictional' },
};

describe('ordinary receipt test settlement status', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    for (const [key, value] of Object.entries({
      CALMER_ORDINARY_TEST_SETTLEMENT_READ_ENABLED: 'true', CALMER_ORDINARY_TEST_SETTLEMENT_ACCOUNT_ID: accountId,
      CALMER_OPERATIONAL_VISIT_RECEIPT_ENABLED: 'true', CALMER_OPERATIONAL_VISIT_ACCESS_ENABLED: 'true',
      VERCEL_ENV: 'production', ENV_TARGET: 'cloud', NEXT_PUBLIC_SUPABASE_URL: APPROVED_CLOUD_SUPABASE_URL,
      NEXT_PUBLIC_SITE_URL: 'https://service.example', CALMER_REQUEST_PILOT_OWNER_ID: ownerId,
      STRIPE_INVOICE_PROVIDER: 'disabled', TRANSACTIONAL_RESEND_PROVIDER: 'disabled',
      OFFLINE_ASSEMBLY_PROOF: 'false', SKIP_EMAILS: 'true', SKIP_CACHE: 'false', REDIS_URL: 'redis://fictional.invalid',
    })) vi.stubEnv(key, value);
    mocks.admin.mockReturnValue({ from: mocks.from });
    mocks.from.mockImplementation((table: string) => {
      if (table === 'provider_operations') return { select: () => ({ eq: (_field: string, _provider: string) => ({
        eq: (field: string, value: string) => {
          if (field !== 'operation_type') throw new Error('Unexpected operation filter');
          const q = value === attemptType ? attempts : operations;
          q.eq('provider', _provider); q.eq(field, value); return q;
        },
      }) }) };
      if (table === 'provider_webhook_receipts') return receipts;
      throw new Error('Unexpected table');
    });
    operations.maybeSingle.mockReset().mockResolvedValue({ data: proof });
    attempts.maybeSingle.mockReset().mockResolvedValue({ data: attempt });
    receipts.maybeSingle.mockResolvedValue({ data: webhook });
  });
  afterEach(() => vi.unstubAllEnvs());

  it('reads one exact operation and one exact signed processed webhook and returns status only', async () => {
    expect(await loadOrdinaryVisitTestSettlementStatus(scope)).toBe('verified');
    expect(operations.eq.mock.calls).toEqual([
      ['provider', 'stripe'], ['operation_type', operationType], ['idempotency_key', key],
    ]);
    expect(receipts.eq.mock.calls).toEqual([
      ['provider', 'stripe'], ['provider_event_id', webhook.provider_event_id], ['payload_sha256', webhook.payload_sha256],
    ]);
    expect(operations.maybeSingle).toHaveBeenCalledTimes(1);
    expect(attempts.eq).toHaveBeenCalledWith('idempotency_key', attempt.idempotency_key);
    expect(receipts.maybeSingle).toHaveBeenCalledTimes(1);
  });

  it('distinguishes a missing operation, pending proof, and failed or ambiguous read', async () => {
    operations.maybeSingle.mockResolvedValueOnce({ data: null })
      .mockResolvedValueOnce({ data: { ...proof, status: 'pending' } })
      .mockResolvedValueOnce({ data: null, error: { code: 'PGRST116' } });
    attempts.maybeSingle.mockResolvedValueOnce({ data: null });
    expect(await loadOrdinaryVisitTestSettlementStatus(scope)).toBe('not_recorded');
    expect(await loadOrdinaryVisitTestSettlementStatus(scope)).toBe('needs_review');
    expect(await loadOrdinaryVisitTestSettlementStatus(scope)).toBe('unavailable');
    expect(receipts.maybeSingle).not.toHaveBeenCalled();
  });

  it('shows a matching attempt as awaiting confirmation, and rejects orphaned or mismatched proof', async () => {
    operations.maybeSingle.mockResolvedValueOnce({ data: null });
    expect(await loadOrdinaryVisitTestSettlementStatus(scope)).toBe('awaiting_confirmation');
    attempts.maybeSingle.mockResolvedValueOnce({ data: null })
      .mockResolvedValueOnce({ data: { ...attempt, provider_reference: 'pi_Other' } })
      .mockResolvedValueOnce({ data: { ...attempt, request_metadata: { ...attempt.request_metadata, scope: { ...scope, userId: uuid(6) } } } })
      .mockResolvedValueOnce({ error: { code: 'PGRST116' } });
    for (let i = 0; i < 3; i++) expect(await loadOrdinaryVisitTestSettlementStatus(scope)).toBe('needs_review');
    expect(await loadOrdinaryVisitTestSettlementStatus(scope)).toBe('unavailable');
    expect(receipts.maybeSingle).not.toHaveBeenCalled();
  });

  it.each([
    { operation_type: 'operational_visit_checkout_test_readback' }, { idempotency_key: 'wrong' }, { status: 'reconciled' },
    { provider_reference: 'pi_Wrong' },
    { request_metadata: { ...proof.request_metadata, accountId: 'acct_Other' } },
    { request_metadata: { ...proof.request_metadata, mode: 'live' } },
    { request_metadata: { ...proof.request_metadata, scope: { ...scope, bookingId: uuid(6) } } },
    { response_metadata: { ...proof.response_metadata, livemode: true } },
    { response_metadata: { ...proof.response_metadata, currency: 'eur' } },
    { response_metadata: { ...proof.response_metadata, amountReceivedCents: 200 } },
    { response_metadata: { ...proof.response_metadata, eventType: 'invoice.paid' } },
  ])('does not trust mismatched operation #%#', async patch => {
    operations.maybeSingle.mockResolvedValueOnce({ data: { ...proof, ...patch } });
    expect(await loadOrdinaryVisitTestSettlementStatus(scope)).toBe('needs_review');
    expect(receipts.maybeSingle).not.toHaveBeenCalled();
  });

  it.each([
    null, { ...webhook, status: 'received' }, { ...webhook, signature_verified: false },
    { ...webhook, payload_sha256: 'b'.repeat(64) }, { ...webhook, provider_event_id: 'evt_Other' },
    { ...webhook, processed_at: null },
    { ...webhook, processed_at: new Date(scope.endedAtMs - 1).toISOString() },
  ])('requires matching processed signed webhook #%#', async data => {
    receipts.maybeSingle.mockResolvedValueOnce({ data });
    expect(await loadOrdinaryVisitTestSettlementStatus(scope)).toBe('needs_review');
  });

  it.each([
    ['CALMER_ORDINARY_TEST_SETTLEMENT_READ_ENABLED', undefined], ['CALMER_ORDINARY_TEST_SETTLEMENT_ACCOUNT_ID', 'invalid'],
    ['CALMER_ORDINARY_STRIPE_TEST_CARD_SETUP_ENABLED', 'true'], ['CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_ENABLED', 'true'],
    ['VERCEL_ENV', 'preview'], ['SKIP_CACHE', 'true'], ['OFFLINE_ASSEMBLY_PROOF', 'true'], ['STRIPE_INVOICE_PROVIDER', 'stripe'],
  ])('does not touch the database with %s=%s', async (key, value) => {
    vi.stubEnv(key, value);
    expect(await loadOrdinaryVisitTestSettlementStatus(scope)).toBe('unavailable');
    expect(mocks.admin).not.toHaveBeenCalled();
  });
});
