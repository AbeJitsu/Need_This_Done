import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ auth: vi.fn(), quota: vi.fn(), config: vi.fn(), register: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/api-auth', () => ({ verifyAdmin: mocks.auth }));
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: mocks.quota }));
vi.mock('@/lib/ordinary-visit-test-settlement-register', () => ({
  ownerTestSettlementRegistrationScope: mocks.config, registerPinnedOrdinaryTestSettlementAttempt: mocks.register,
}));
import { POST } from '@/app/api/visit-requests/owner/clock/[reference]/register-test-payment/route';

const visitId = '00000000-0000-4000-8000-000000000001';
const ownerId = '00000000-0000-4000-8000-000000000002';
const origin = 'https://service.example';
const confirmation = { confirm: 'register_existing_test_payment' };
const params = (reference = visitId) => ({ params: Promise.resolve({ reference }) });
const request = (input: unknown = confirmation, source = origin) => new Request(
  origin + '/api/visit-requests/owner/clock/' + visitId + '/register-test-payment', {
    method: 'POST', headers: { 'content-type': 'application/json', origin: source, 'sec-fetch-site': 'same-origin' },
    body: JSON.stringify(input),
  });

describe('owner-only ordinary test payment registration endpoint', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.config.mockReturnValue({ origin, ownerId, visitId });
    mocks.auth.mockResolvedValue({ user: { id: ownerId } });
    mocks.quota.mockResolvedValue({ allowed: true });
    mocks.register.mockResolvedValue('recorded');
  });
  it('accepts only explicit registration with server-selected identifiers', async () => {
    const response = await POST(request(), params());
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(await response.json()).toEqual({ status: 'recorded' });
    expect(mocks.register).toHaveBeenCalledWith(ownerId, visitId);
  });
  it('fails closed before registration on disabled, wrong-origin, wrong-visit and wrong-owner calls', async () => {
    mocks.config.mockReturnValueOnce(null);
    expect((await POST(request(), params())).status).toBe(404);
    expect((await POST(request(confirmation, 'https://different.example'), params())).status).toBe(404);
    expect((await POST(request(), params(ownerId))).status).toBe(404);
    mocks.auth.mockResolvedValueOnce({ user: { id: 'different-operator' } });
    expect((await POST(request(), params())).status).toBe(404);
    expect(mocks.register).not.toHaveBeenCalled();
  });
  it('rejects browser payment fields, missing consent, and exhausted or unavailable quota', async () => {
    expect((await POST(request({ ...confirmation, intentId: 'pi_BrowserValue' }), params())).status).toBe(400);
    expect((await POST(request({}), params())).status).toBe(400);
    mocks.quota.mockResolvedValueOnce({ allowed: false }).mockResolvedValueOnce({ unavailable: true });
    expect((await POST(request(), params())).status).toBe(429);
    expect((await POST(request(), params())).status).toBe(503);
    expect(mocks.register).not.toHaveBeenCalled();
  });
});
