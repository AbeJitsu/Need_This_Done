import Stripe from 'stripe';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ gate: vi.fn(), load: vi.fn(), store: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/ordinary-visit-test-settlement-writer', () => ({
  ordinaryTestSettlementWriteSettings: mocks.gate, recordOrdinaryTestSettlement: mocks.store,
}));
vi.mock('@/lib/ordinary-visit-test-settlement-attempt', () => ({ loadOrdinaryTestSettlementAttempt: mocks.load }));
import { POST } from '@/app/api/webhooks/stripe-ordinary-test-settlement/route';

const visitId = '00000000-0000-4000-8000-000000000001';
const ownerId = '00000000-0000-4000-8000-000000000002';
const origin = 'https://service.example';
const secret = 'whsec_fictional_signing_key';
const gate = { origin, secret, ownerId, accountId: 'acct_Fictional' };
const event = {
  id: 'evt_Example', object: 'event', type: 'payment_intent.succeeded', account: gate.accountId,
  livemode: false, created: Math.floor(Date.now() / 1000),
  data: { object: { metadata: { visit_id: visitId } } },
};
// Include whitespace so verifying reserialized bytes would fail.
function request(body = JSON.stringify(event, null, 2), signed = body) {
  const signature = Stripe.webhooks.generateTestHeaderString({ payload: signed, secret });
  return new Request(origin + '/api/webhooks/stripe-ordinary-test-settlement', {
    method: 'POST', body, headers: { 'stripe-signature': signature },
  });
}

describe('signed ordinary test settlement endpoint', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv('CALMER_ORDINARY_TEST_SETTLEMENT_WEBHOOK_VISIT_ID', visitId);
    mocks.gate.mockReturnValue(gate);
    mocks.load.mockResolvedValue({ scope: { test: 'from server' }, savedAttempt: { test: 'from ledger' } });
    mocks.store.mockResolvedValue('recorded');
  });
  afterEach(() => vi.unstubAllEnvs());

  it('streams and verifies exact signed bytes before calling storage with server-loaded evidence', async () => {
    const body = JSON.stringify(event, null, 2);
    const res = await POST(request(body));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({ received: true });
    expect(mocks.load).toHaveBeenCalledWith(visitId, gate.accountId, ownerId);
    expect(mocks.store).toHaveBeenCalledWith({
      rawBody: Buffer.from(body), signature: expect.any(String),
      scope: { test: 'from server' }, savedAttempt: { test: 'from ledger' },
    });
  });
  it('rejects forged, oversized, unpinned and live events before querying the ledger', async () => {
    expect((await POST(request('{}', JSON.stringify(event)))).status).toBe(401);
    expect((await POST(request('x'.repeat(65_537)))).status).toBe(413);
    expect((await POST(request(JSON.stringify({ ...event, livemode: true })))).status).toBe(401);
    expect((await POST(request(JSON.stringify({ ...event, account: 'acct_Other' })))).status).toBe(401);
    expect((await POST(request(JSON.stringify({ ...event, data: { object: { metadata: { visit_id: ownerId } } } })))).status).toBe(404);
    expect(mocks.load).not.toHaveBeenCalled();
    expect(mocks.store).not.toHaveBeenCalled();
  });
  it('leaves the endpoint unavailable when disabled or when there is no separately saved payment attempt', async () => {
    mocks.gate.mockReturnValueOnce(null);
    expect((await POST(request())).status).toBe(404);
    mocks.load.mockResolvedValueOnce(null);
    expect((await POST(request())).status).toBe(503);
    expect(mocks.store).not.toHaveBeenCalled();
  });
});
