import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { create, retrieve, retrieveIntent, Stripe, from, select, eq, maybeSingle, insert } = vi.hoisted(() => {
  const create = vi.fn(), retrieve = vi.fn(), retrieveIntent = vi.fn();
  const maybeSingle = vi.fn(), insert = vi.fn();
  const eq = vi.fn(() => ({ eq, maybeSingle }));
  const select = vi.fn(() => ({ eq }));
  const from = vi.fn(() => ({ select, insert }));
  return { create, retrieve, retrieveIntent, from, select, eq, maybeSingle, insert, Stripe: vi.fn(function () {
    return { checkout: { sessions: { create, retrieve } }, setupIntents: { retrieve: retrieveIntent } };
  }) };
});
vi.mock('server-only', () => ({}));
vi.mock('stripe', () => ({ default: Stripe }));
vi.mock('@/lib/supabase', () => ({ getSupabaseAdmin: () => ({ from }) }));
import { createVisitSandboxSetup, verifyVisitSandboxSetup, startRecordedVisitSandboxSetup, verifyRecordedVisitSandboxSetup, prepareRecordedVisitSandboxArrival, reserveRecordedVisitSandboxArrival } from '@/lib/visit-stripe-sandbox';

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
  maybeSingle.mockReset().mockResolvedValue({ data: null, error: null });
  insert.mockReset().mockResolvedValue({ error: null });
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
      { idempotencyKey: 'visit-billing:sandbox:' + agreement.visitId + ':setup:' + agreement.agreementId });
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

describe('private sandbox setup evidence', () => {
  const storedRows = () => {
    const rows = new Map<string, Record<string, unknown>>();
    const writes: Record<string, unknown>[] = [];
    let key = '';
    eq.mockImplementation((...args: unknown[]) => {
      if (args[0] === 'idempotency_key') key = String(args[1]);
      return { eq, maybeSingle };
    });
    maybeSingle.mockImplementation(async () => ({ data: rows.get(key) ?? null, error: null }));
    insert.mockImplementation(async (row: Record<string, unknown>) => {
      const key = String(row.idempotency_key);
      if (rows.has(key)) return { error: { code: '23505' } };
      writes.push(row);
      rows.set(key, row);
      return { error: null };
    });
    return { rows, writes };
  };

  it('fails closed outside approved local mode before Stripe or the ledger is touched', async () => {
    vi.stubEnv('OFFLINE_ASSEMBLY_PROOF', 'true');
    expect(await startRecordedVisitSandboxSetup(agreement)).toBeNull();
    expect(await verifyRecordedVisitSandboxSetup(agreement)).toBe(false);
    expect(Stripe).not.toHaveBeenCalled();
    expect(from).not.toHaveBeenCalled();
  });

  it('records the exact no-charge session before returning its URL, then verifies it from the ledger', async () => {
    const { writes } = storedRows();
    expect(await startRecordedVisitSandboxSetup(agreement)).toBe(session.url);
    expect(writes[0]).toMatchObject({
      operation_type: 'visit_card_setup_sandbox_session', status: 'accepted', provider_reference: session.id,
      response_metadata: { sandbox: true, mode: 'setup', amount_cents: 0, session_id: session.id },
    });
    expect(JSON.stringify(writes)).not.toMatch(/checkout\.stripe\.com|cus_Fictional|pm_Fictional/);
    expect(await verifyRecordedVisitSandboxSetup(agreement)).toBe(true);
    expect(retrieve).toHaveBeenCalledWith(session.id);
    expect(retrieveIntent).toHaveBeenCalledWith(intent.id);
    expect(writes[1]).toMatchObject({
      operation_type: 'visit_card_setup_sandbox_verified', status: 'succeeded', provider_reference: intent.id,
      response_metadata: { sandbox: true, amount_cents: 0, session_id: session.id },
    });
    expect(await verifyRecordedVisitSandboxSetup(agreement)).toBe(true);
    expect(writes).toHaveLength(2);
    expect(retrieveIntent).toHaveBeenCalledTimes(1);
  });

  function authorizeReadOnlySettlement() {
    for (const [name, value] of Object.entries({
      VISIT_STRIPE_SANDBOX_SETTLEMENT_MODE: 'approved-test', SKIP_CACHE: 'true',
      VISIT_STRIPE_SANDBOX_VISIT_ID: agreement.visitId,
      VISIT_STRIPE_SANDBOX_AGREEMENT_ID: agreement.agreementId,
      VISIT_STRIPE_SANDBOX_CUSTOMER_ID: agreement.customerId,
    })) vi.stubEnv(name, value);
  }

  it.each(['VISIT_STRIPE_SANDBOX_SETTLEMENT_MODE', 'SKIP_CACHE', 'VISIT_STRIPE_SANDBOX_VISIT_ID',
    'VISIT_STRIPE_SANDBOX_AGREEMENT_ID', 'VISIT_STRIPE_SANDBOX_CUSTOMER_ID', 'OFFLINE_ASSEMBLY_PROOF'])(
    'does not read anything without the separate settlement guard: %s', async (name) => {
      authorizeReadOnlySettlement();
      vi.stubEnv(name, 'unexpected');
      expect(await prepareRecordedVisitSandboxArrival(agreement)).toBeNull();
      expect(Stripe).not.toHaveBeenCalled();
      expect(from).not.toHaveBeenCalled();
    });

  it('requires durable verification before retrieving any provider evidence', async () => {
    authorizeReadOnlySettlement();
    storedRows();
    await startRecordedVisitSandboxSetup(agreement);
    expect(await prepareRecordedVisitSandboxArrival(agreement)).toBeNull();
    expect(retrieve).not.toHaveBeenCalled();
    expect(retrieveIntent).not.toHaveBeenCalled();
  });

  it('rechecks the exact verified setup and prepares a sandbox-only $100 plan without writes', async () => {
    authorizeReadOnlySettlement();
    const { writes } = storedRows();
    await startRecordedVisitSandboxSetup(agreement);
    expect(await verifyRecordedVisitSandboxSetup(agreement)).toBe(true);
    vi.clearAllMocks();
    expect(await prepareRecordedVisitSandboxArrival(agreement)).toEqual({
      idempotencyKey: 'visit-billing:sandbox:' + agreement.visitId + ':arrival',
      parameters: {
        amount: 10000, currency: 'usd', customer: agreement.customerId, payment_method: 'pm_Fictional',
        off_session: true, confirm: true, metadata: { ...tags, visit_payment_purpose: 'arrival' },
      },
    });
    expect(retrieve).toHaveBeenCalledExactlyOnceWith(session.id);
    expect(retrieveIntent).toHaveBeenCalledExactlyOnceWith(intent.id);
    expect(create).not.toHaveBeenCalled();
    expect(insert).not.toHaveBeenCalled();
    expect(writes).toHaveLength(2);
  });

  it('refuses changed provider session or card evidence despite the cached verification', async () => {
    authorizeReadOnlySettlement();
    storedRows();
    await startRecordedVisitSandboxSetup(agreement);
    expect(await verifyRecordedVisitSandboxSetup(agreement)).toBe(true);
    vi.clearAllMocks();
    retrieve.mockResolvedValueOnce({ ...finished, setup_intent: 'seti_Different' });
    expect(await prepareRecordedVisitSandboxArrival(agreement)).toBeNull();
    expect(retrieveIntent).not.toHaveBeenCalled();
    retrieveIntent.mockResolvedValueOnce({ ...intent, status: 'requires_payment_method' });
    expect(await prepareRecordedVisitSandboxArrival(agreement)).toBeNull();
    expect(insert).not.toHaveBeenCalled();
  });

  it('grants exactly one reservation and holds any duplicate for reconciliation', async () => {
    authorizeReadOnlySettlement();
    const { writes } = storedRows();
    await startRecordedVisitSandboxSetup(agreement);
    expect(await verifyRecordedVisitSandboxSetup(agreement)).toBe(true);
    // Serialize the SDK reads with these query mocks; database competition is
    // separately exercised by two real concurrent service-role transactions.
    const first = await reserveRecordedVisitSandboxArrival(agreement);
    const second = await reserveRecordedVisitSandboxArrival(agreement);
    expect(first.outcome).toBe('reserved');
    expect(second).toEqual({ outcome: 'reconcile' });
    expect(writes).toHaveLength(3);
    expect(writes[2]).toEqual({
      provider: 'stripe', operation_type: 'visit_arrival_charge_sandbox',
      idempotency_key: 'visit-billing:sandbox:' + agreement.visitId + ':arrival',
      status: 'pending', provider_reference: null,
      request_metadata: {
        visit_id: agreement.visitId, agreement_id: agreement.agreementId, amount_cents: 10000,
        currency: 'usd', sandbox: true, payment_plan_sha256: expect.stringMatching(/^[0-9a-f]{64}$/),
      },
    });
    expect(JSON.stringify(writes[2])).not.toMatch(/cus_Fictional|pm_Fictional/);
  });

  it('does not return a charge plan after an uncertain reservation or without setup', async () => {
    authorizeReadOnlySettlement();
    storedRows();
    expect(await reserveRecordedVisitSandboxArrival(agreement)).toEqual({ outcome: 'not-ready' });
    expect(insert).not.toHaveBeenCalled();
    await startRecordedVisitSandboxSetup(agreement);
    expect(await verifyRecordedVisitSandboxSetup(agreement)).toBe(true);
    insert.mockResolvedValueOnce({ error: { code: '08006', details: 'private data' } });
    await expect(reserveRecordedVisitSandboxArrival(agreement))
      .rejects.toThrow(/^Sandbox arrival reservation could not be recorded\.$/);
  });

  it('reopens only the same stored session and cannot change the agreed labor ceiling', async () => {
    const { writes } = storedRows();
    await startRecordedVisitSandboxSetup(agreement);
    retrieve.mockResolvedValueOnce(session);
    expect(await startRecordedVisitSandboxSetup(agreement)).toBe(session.url);
    expect(create).toHaveBeenCalledTimes(1);
    await expect(verifyRecordedVisitSandboxSetup({ ...agreement, maximumLaborCents: 22000 }))
      .rejects.toThrow('Stored sandbox setup evidence did not match the visit.');
    expect(await verifyRecordedVisitSandboxSetup({ ...agreement, agreementId: '00000000-0000-4000-8000-000000000099' }))
      .toBe(false);
    expect(retrieveIntent).not.toHaveBeenCalled();
    expect(writes).toHaveLength(1);
  });

  it('does not return an unrecorded checkout URL or verify a missing record', async () => {
    insert.mockResolvedValueOnce({ error: { code: '42501' } });
    await expect(startRecordedVisitSandboxSetup(agreement)).rejects.toThrow('Sandbox setup evidence could not be recorded.');
    expect(await verifyRecordedVisitSandboxSetup(agreement)).toBe(false);
    expect(retrieve).not.toHaveBeenCalled();
  });

  it('allows a concurrent duplicate only when its immutable evidence matches', async () => {
    const { rows } = storedRows();
    const open = await startRecordedVisitSandboxSetup(agreement);
    expect(open).toBe(session.url);
    const entry = [...rows.values()][0];
    maybeSingle.mockResolvedValueOnce({ data: null, error: null });
    expect(await startRecordedVisitSandboxSetup(agreement)).toBe(session.url);

    maybeSingle.mockResolvedValueOnce({ data: null, error: null });
    create.mockResolvedValueOnce({ ...session, id: 'cs_test_Other' });
    await expect(startRecordedVisitSandboxSetup(agreement)).rejects.toThrow('Sandbox setup evidence could not be recorded.');
    expect([...rows.values()]).toEqual([entry]);
  });
});
