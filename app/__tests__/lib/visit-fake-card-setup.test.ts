import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { rpc, from, lookup } = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn(), lookup: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase', () => ({ getSupabaseAdmin: () => ({ rpc, from }) }));
import { recordFakeVisitArrival, recordFakeVisitCardSetup, recordFakeVisitCheckout } from '@/lib/visit-fake-card-setup';
import type { TestVisitConsent } from '@/lib/visit-billing-consent';

const visitId = '00000000-0000-4000-8000-000000000001';
const consent: TestVisitConsent = {
  agreementId: '00000000-0000-4000-8000-000000000002',
  userId: '00000000-0000-4000-8000-000000000003',
  approvalRevision: 4, scope: 'Set up a printer', maximumLaborCents: 16000,
  authorization: 'arrival-and-final-labor', termsVersion: 'visit-labor-v1',
  consentedAt: '2026-12-03T11:00:00.000Z', startsAt: '2026-12-04T13:00:00.000Z', endsAt: '2026-12-04T15:00:00.000Z',
};
const echo = (args: Record<string, unknown>) => Object.fromEntries(
  Object.entries(args).map(([key, value]) => [key.replace(/^target_/, ''), value]),
);

beforeEach(() => {
  vi.stubEnv('ENV_TARGET', 'local');
  vi.stubEnv('VISIT_REQUEST_TEST_MODE', 'true');
  vi.stubEnv('VISIT_BILLING_CONSENT_TEST_MODE', 'true');
  vi.stubEnv('OFFLINE_ASSEMBLY_PROOF', 'true');
  vi.stubEnv('STRIPE_INVOICE_PROVIDER', 'disabled');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://127.0.0.1:54321');
  vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'http://127.0.0.1:3100');
  rpc.mockReset().mockImplementation(async (_, args) => ({ data: echo(args), error: null }));
  lookup.mockReset().mockResolvedValue({ data: null, error: null });
  const filters = { eq: vi.fn().mockReturnThis(), maybeSingle: lookup };
  from.mockReset().mockReturnValue({ select: vi.fn().mockReturnValue(filters) });

});

afterEach(() => vi.unstubAllEnvs());

describe('fake card setup ledger', () => {
  it('records identical zero-charge metadata on retry, with no scope or payment details', async () => {
    expect(await recordFakeVisitCardSetup(visitId, consent)).toBe(true);
    expect(await recordFakeVisitCardSetup(visitId, consent)).toBe(true);
    expect(rpc.mock.calls[0]).toEqual(rpc.mock.calls[1]);
    expect(rpc.mock.calls[0]).toEqual(['upsert_provider_operation', {
      target_provider: 'stripe', target_operation_type: 'visit_card_setup_test', target_status: 'succeeded',
      target_idempotency_key: 'visit-billing:test:' + visitId + ':setup:' + consent.agreementId,
      target_provider_reference: expect.stringMatching(/^seti_Fake/),
      target_request_metadata: { visit_id: visitId, agreement_id: consent.agreementId, approval_revision: 4 },
      target_response_metadata: { simulated: true, mode: 'setup', amount_cents: 0, currency: 'usd' },
    }]);
  });

  it.each([
    ['NEXT_PUBLIC_SUPABASE_URL', 'https://example.invalid'],
    ['NEXT_PUBLIC_SITE_URL', 'https://example.invalid'],
    ['ENV_TARGET', 'production'],
    ['STRIPE_INVOICE_PROVIDER', 'live'],
    ['VISIT_BILLING_CONSENT_TEST_MODE', 'false'],
  ])('refuses to touch the ledger with %s=%s', async (key, value) => {
    vi.stubEnv(key, value);
    expect(await recordFakeVisitCardSetup(visitId, consent)).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('rejects mismatched agreement, legacy invoice, or nonzero amount', async () => {
    rpc.mockImplementationOnce(async (_, args) => ({ error: null, data: { ...echo(args), provider_reference: 'seti_FakeOther' } }));
    expect(await recordFakeVisitCardSetup(visitId, consent)).toBe(false);
    rpc.mockImplementationOnce(async (_, args) => ({ error: null, data: { ...echo(args), operation_type: 'website_improvement_start_invoice' } }));
    expect(await recordFakeVisitCardSetup(visitId, consent)).toBe(false);
    rpc.mockImplementationOnce(async (_, args) => ({ error: null, data: {
      ...echo(args), response_metadata: { ...args.target_response_metadata, amount_cents: 10000 },
    } }));
    expect(await recordFakeVisitCardSetup(visitId, consent)).toBe(false);
  });
});


describe('fake arrival proof', () => {
  it('does not record a payment without durable setup for the same agreement', async () => {
    expect(await recordFakeVisitArrival(visitId, consent)).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
    expect(from).toHaveBeenCalledWith('provider_operations');
  });

  it('records exactly the same $100 test operation on a retry', async () => {
    expect(await recordFakeVisitCardSetup(visitId, consent)).toBe(true);
    lookup.mockResolvedValue({ data: echo(rpc.mock.calls[0][1]), error: null });
    expect(await recordFakeVisitArrival(visitId, consent)).toBe(true);
    expect(await recordFakeVisitArrival(visitId, consent)).toBe(true);
    expect(rpc.mock.calls[1]).toEqual(rpc.mock.calls[2]);
    expect(rpc.mock.calls[1][1]).toMatchObject({
      target_operation_type: 'visit_arrival_charge_test',
      target_idempotency_key: 'visit-billing:test:' + visitId + ':arrival',
      target_response_metadata: { simulated: true, mode: 'payment', amount_cents: 10000, currency: 'usd' },
    });
  });
});


describe('fake checkout with frozen time', () => {
  const startedAt = '2026-12-04T13:00:00.000Z';
  const finish = (minutes: number) => new Date(Date.parse(startedAt) + minutes * 60_000).toISOString();
  async function primeProofs() {
    expect(await recordFakeVisitCardSetup(visitId, consent)).toBe(true);
    const setup = echo(rpc.mock.calls[0][1]);
    lookup.mockResolvedValueOnce({ data: setup, error: null });
    expect(await recordFakeVisitArrival(visitId, consent)).toBe(true);
    const arrival = echo(rpc.mock.calls[1][1]);
    return () => lookup.mockResolvedValueOnce({ data: setup, error: null }).mockResolvedValueOnce({ data: arrival, error: null });
  }

  it('credits the $100 arrival and does not create a second payment at zero', async () => {
    const queueStoredProofs = await primeProofs();
    queueStoredProofs();
    expect(await recordFakeVisitCheckout(visitId, consent, startedAt, finish(45))).toMatchObject({
      outcome: 'no-balance', settlement: { laborCents: 10000, finalCents: 0 },
    });
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it('records the authorized $15 remainder under one checkout key on retries', async () => {
    const queueStoredProofs = await primeProofs();
    for (let attempt = 0; attempt < 2; attempt++) {
      queueStoredProofs();
      expect(await recordFakeVisitCheckout(visitId, consent, startedAt, finish(75))).toMatchObject({
        outcome: 'paid', settlement: { laborCents: 11500, finalCents: 1500 },
      });
    }
    expect(rpc.mock.calls[2]).toEqual(rpc.mock.calls[3]);
    expect(rpc.mock.calls[2][1]).toMatchObject({
      target_operation_type: 'visit_checkout_charge_test',
      target_idempotency_key: 'visit-billing:test:' + visitId + ':checkout',
      target_request_metadata: { billing_started_at: startedAt, billing_ended_at: finish(75) },
      target_response_metadata: { simulated: true, mode: 'payment', amount_cents: 1500, currency: 'usd' },
    });
  });

  it('will not finish without matching arrival or with a total above the approved amount', async () => {
    const queueStoredProofs = await primeProofs();
    expect(await recordFakeVisitCheckout(visitId, consent, startedAt, finish(75))).toEqual({ outcome: 'unverified' });
    queueStoredProofs();
    expect(await recordFakeVisitCheckout(visitId, consent, startedAt, finish(121))).toMatchObject({ outcome: 'needs-consent' });
    expect(rpc).toHaveBeenCalledTimes(2);
  });
});
