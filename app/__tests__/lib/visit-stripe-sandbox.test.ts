import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { create, retrieve, retrieveIntent, Stripe, from, select, eq, maybeSingle, insert, paymentCreate, paymentConfirm, paymentRetrieve, update, updateSelect, updateQuery } = vi.hoisted(() => {
  const create = vi.fn(), retrieve = vi.fn(), retrieveIntent = vi.fn();
  const maybeSingle = vi.fn(), insert = vi.fn();
  const eq = vi.fn(() => ({ eq, maybeSingle }));
  const select = vi.fn(() => ({ eq }));
  const paymentCreate = vi.fn(), paymentConfirm = vi.fn(), paymentRetrieve = vi.fn();
  const updateSelect = vi.fn();
  const updateQuery = {
    eq: vi.fn(() => updateQuery), contains: vi.fn(() => updateQuery),
    is: vi.fn(() => updateQuery), select: updateSelect,
  };
  const update = vi.fn((patch: unknown) => { void patch; return updateQuery; });
  const from = vi.fn(() => ({ select, insert, update }));
  return { create, retrieve, retrieveIntent, from, select, eq, maybeSingle, insert, paymentCreate, paymentConfirm, paymentRetrieve, update, updateSelect, updateQuery, Stripe: vi.fn(function () {
    return { checkout: { sessions: { create, retrieve } }, setupIntents: { retrieve: retrieveIntent }, paymentIntents: { create: paymentCreate, confirm: paymentConfirm, retrieve: paymentRetrieve } };
  }) };
});
vi.mock('server-only', () => ({}));
vi.mock('stripe', () => ({ default: Stripe }));
vi.mock('@/lib/supabase', () => ({ getSupabaseAdmin: () => ({ from }) }));
import { createVisitSandboxSetup, verifyVisitSandboxSetup, startRecordedVisitSandboxSetup, verifyRecordedVisitSandboxSetup, prepareRecordedVisitSandboxArrival, reserveRecordedVisitSandboxArrival, settleRecordedVisitSandboxArrival, settleRecordedVisitSandboxCheckout } from '@/lib/visit-stripe-sandbox';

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
  paymentCreate.mockReset();
  paymentConfirm.mockReset();
  paymentRetrieve.mockReset();
  updateSelect.mockReset();
  vi.stubEnv('VISIT_STRIPE_SANDBOX_ARRIVAL_EXECUTION', 'disabled');
  vi.stubEnv('VISIT_STRIPE_SANDBOX_CHECKOUT_EXECUTION', 'disabled');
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

  const payment = {
    id: 'pi_Arrival', object: 'payment_intent', livemode: false, amount: 10000,
    currency: 'usd', customer: agreement.customerId, payment_method: 'pm_Fictional',
    metadata: { ...tags, visit_payment_purpose: 'arrival' },
  };
  const unconfirmed = { ...payment, amount_received: 0, status: 'requires_confirmation' };
  const paid = { ...payment, amount_received: 10000, status: 'succeeded' };

  async function prepareArrivalExecution() {
    authorizeReadOnlySettlement();
    vi.stubEnv('VISIT_STRIPE_SANDBOX_ARRIVAL_EXECUTION', 'approved-test');
    const { rows, writes } = storedRows();
    await startRecordedVisitSandboxSetup(agreement);
    expect(await verifyRecordedVisitSandboxSetup(agreement)).toBe(true);
    const key = 'visit-billing:sandbox:' + agreement.visitId + ':arrival';
    let updateKey = key;
    updateQuery.eq.mockImplementation((field?: unknown, value?: unknown) => {
      if (field === 'idempotency_key') updateKey = String(value);
      return updateQuery;
    });
    updateSelect.mockImplementation(() => ({
      maybeSingle: async () => {
        const row = rows.get(updateKey);
        const changes = update.mock.lastCall?.[0] as Record<string, unknown> | undefined;
        if (!row || !changes || row.status !== 'pending') return { data: null, error: null };
        Object.assign(row, changes);
        return { data: { provider_reference: row.provider_reference }, error: null };
      },
    }));
    paymentCreate.mockResolvedValue(unconfirmed);
    paymentConfirm.mockResolvedValue(paid);
    paymentRetrieve.mockResolvedValue(paid);
    return { rows, writes, key };
  }

  it('creates without charge, records the exact intent first, and only confirms once', async () => {
    const { rows, key } = await prepareArrivalExecution();
    paymentConfirm.mockImplementationOnce(async () => {
      expect(rows.get(key)?.provider_reference).toBe(payment.id);
      expect(rows.get(key)?.status).toBe('pending');
      return paid;
    });
    const permitted = vi.fn().mockResolvedValue(true);
    expect(await settleRecordedVisitSandboxArrival(agreement, permitted)).toBe('succeeded');
    expect(paymentCreate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ confirm: false, amount: 10000 }),
      { idempotencyKey: key + ':create' });
    expect(paymentConfirm).toHaveBeenCalledExactlyOnceWith(payment.id, { off_session: true }, { idempotencyKey: key + ':confirm' });
    expect(rows.get(key)?.status).toBe('succeeded');
    expect(await settleRecordedVisitSandboxArrival(agreement, permitted)).toBe('succeeded');
    expect(paymentRetrieve).toHaveBeenCalledExactlyOnceWith(payment.id);
    expect(paymentConfirm).toHaveBeenCalledTimes(1);
    expect(paymentCreate).toHaveBeenCalledTimes(1);
  });

  it('recovers an interrupted response by reading the recorded intent, never reconfirming it', async () => {
    const { rows, key } = await prepareArrivalExecution();
    paymentConfirm.mockRejectedValueOnce(new Error('connection lost'));
    const permitted = async () => true;
    expect(await settleRecordedVisitSandboxArrival(agreement, permitted)).toBe('reconcile');
    expect(rows.get(key)).toMatchObject({ status: 'pending', provider_reference: payment.id });
    paymentRetrieve.mockResolvedValueOnce({ ...paid, amount_received: 9999 });
    expect(await settleRecordedVisitSandboxArrival(agreement, permitted)).toBe('reconcile');
    expect(rows.get(key)?.status).toBe('pending');
    expect(await settleRecordedVisitSandboxArrival(agreement, permitted)).toBe('succeeded');
    expect(paymentConfirm).toHaveBeenCalledTimes(1);
    expect(paymentCreate).toHaveBeenCalledTimes(1);
  });

  it('does not confirm if the reference could not be recorded or authorization changes', async () => {
    const { rows, key } = await prepareArrivalExecution();
    updateSelect.mockReturnValueOnce({ maybeSingle: async () => ({ data: null, error: { code: '08006' } }) });
    expect(await settleRecordedVisitSandboxArrival(agreement, async () => true)).toBe('reconcile');
    expect(rows.get(key)?.provider_reference).toBeNull();
    expect(await settleRecordedVisitSandboxArrival(agreement, async () => true)).toBe('reconcile');
    expect(paymentCreate).toHaveBeenCalledTimes(1);
    expect(paymentConfirm).not.toHaveBeenCalled();
    expect(paymentRetrieve).not.toHaveBeenCalled();

    rows.delete(key); // separate fictional fixture, not a recovery path
    const invalidated = vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(true).mockResolvedValue(false);
    expect(await settleRecordedVisitSandboxArrival(agreement, invalidated)).toBe('reconcile');
    expect(rows.get(key)?.provider_reference).toBe(payment.id);
    expect(paymentConfirm).not.toHaveBeenCalled();
  });

  it('never confirms an unapproved, unexpected or authentication-required payment', async () => {
    const { rows, key } = await prepareArrivalExecution();
    vi.stubEnv('VISIT_STRIPE_SANDBOX_ARRIVAL_EXECUTION', 'disabled');
    expect(await settleRecordedVisitSandboxArrival(agreement, async () => true)).toBe('not-ready');
    expect(paymentCreate).not.toHaveBeenCalled();
    vi.stubEnv('VISIT_STRIPE_SANDBOX_ARRIVAL_EXECUTION', 'approved-test');
    paymentCreate.mockResolvedValueOnce({ ...unconfirmed, livemode: true });
    expect(await settleRecordedVisitSandboxArrival(agreement, async () => true)).toBe('reconcile');
    expect(paymentConfirm).not.toHaveBeenCalled();

    rows.delete(key); // separate fictional fixture
    paymentConfirm.mockResolvedValueOnce({ ...unconfirmed, status: 'requires_action' });
    paymentRetrieve.mockResolvedValueOnce({ ...unconfirmed, status: 'requires_action' });
    expect(await settleRecordedVisitSandboxArrival(agreement, async () => true)).toBe('reconcile');
    expect(await settleRecordedVisitSandboxArrival(agreement, async () => true)).toBe('reconcile');
    expect(rows.get(key)?.status).toBe('pending');
    expect(paymentConfirm).toHaveBeenCalledTimes(1);
  });

  const checkoutInput = {
    agreement, startedAt: '2026-12-03T12:00:00.000Z', endedAt: '2026-12-03T13:15:00.000Z',
  };
  const permitted = async () => true;

  it('uses the exact verified arrival credit and settles a separate $15 checkout only once', async () => {
    const { rows } = await prepareArrivalExecution();
    expect(await settleRecordedVisitSandboxArrival(agreement, permitted)).toBe('succeeded');
    vi.clearAllMocks();
    expect(await settleRecordedVisitSandboxCheckout(checkoutInput, permitted)).toEqual({ outcome: 'not-ready' });
    expect(paymentRetrieve).not.toHaveBeenCalled();
    vi.stubEnv('VISIT_STRIPE_SANDBOX_CHECKOUT_EXECUTION', 'approved-test');
    const balance = {
      ...payment, id: 'pi_Checkout', amount: 1500,
      metadata: { ...tags, visit_payment_purpose: 'checkout' },
    };
    const settled = { ...balance, amount_received: 1500, status: 'succeeded' };
    paymentRetrieve.mockImplementation(async (id: string) => id === payment.id ? paid : settled);
    paymentCreate.mockResolvedValueOnce({ ...balance, amount_received: 0, status: 'requires_confirmation' });
    paymentConfirm.mockResolvedValueOnce(settled);
    expect(await settleRecordedVisitSandboxCheckout(checkoutInput, permitted)).toMatchObject({
      outcome: 'succeeded', settlement: { laborCents: 11500, finalCents: 1500 },
    });
    const key = 'visit-billing:sandbox:' + agreement.visitId + ':checkout';
    expect(rows.get(key)).toMatchObject({ operation_type: 'visit_checkout_charge_sandbox', status: 'succeeded' });
    expect(await settleRecordedVisitSandboxCheckout(checkoutInput, permitted)).toMatchObject({ outcome: 'succeeded' });
    expect(paymentCreate).toHaveBeenCalledTimes(1);
    expect(paymentConfirm).toHaveBeenCalledExactlyOnceWith(balance.id, { off_session: true }, { idempotencyKey: key + ':confirm' });
  });

  it('does not open a checkout payment without recorded arrival, above the cap or for zero', async () => {
    const { writes } = await prepareArrivalExecution();
    vi.stubEnv('VISIT_STRIPE_SANDBOX_CHECKOUT_EXECUTION', 'approved-test');
    expect(await settleRecordedVisitSandboxCheckout(checkoutInput, permitted)).toEqual({ outcome: 'not-ready' });
    expect(paymentRetrieve).not.toHaveBeenCalled();
    expect(await settleRecordedVisitSandboxArrival(agreement, permitted)).toBe('succeeded');
    vi.clearAllMocks();
    expect(await settleRecordedVisitSandboxCheckout({ ...checkoutInput, endedAt: '2026-12-03T13:00:00.000Z' }, permitted))
      .toMatchObject({ outcome: 'no-balance', settlement: { finalCents: 0 } });
    expect(await settleRecordedVisitSandboxCheckout({ ...checkoutInput, endedAt: '2026-12-03T14:01:00.000Z' }, permitted))
      .toMatchObject({ outcome: 'needs-consent' });
    paymentRetrieve.mockResolvedValueOnce({ ...paid, livemode: true });
    expect(await settleRecordedVisitSandboxCheckout(checkoutInput, permitted)).toEqual({ outcome: 'not-ready' });
    expect(writes).toHaveLength(3);
    expect(paymentCreate).not.toHaveBeenCalled();
    expect(paymentConfirm).not.toHaveBeenCalled();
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
