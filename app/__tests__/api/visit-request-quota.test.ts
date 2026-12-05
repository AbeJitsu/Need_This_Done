import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({
  breaker: vi.fn(), incr: vi.fn(), expire: vi.fn(), ttl: vi.fn(), save: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/redis', () => ({ redis: { isCircuitBreakerOpen: mock.breaker, incr: mock.incr, expire: mock.expire, ttl: mock.ttl } }));
vi.mock('@/lib/visit-request-persistence', () => ({ saveVisitRequest: mock.save }));
vi.mock('@/lib/visit-notifications', () => ({ sendVisitTestNotifications: vi.fn(), visitTestCanSimulateEmail: () => false }));

import { POST } from '@/app/api/visit-requests/route';
import { checkRateLimit } from '@/lib/rate-limit';

const origin = 'http://127.0.0.1:3000';
const request = () => new NextRequest(
  origin + '/api/visit-requests', { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: '{}' },
);
beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  for (const [k, v] of Object.entries({
    ENV_TARGET: 'local', VISIT_REQUEST_TEST_MODE: 'true', VISIT_REQUEST_ONLY_REHEARSAL: 'true',
    NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321', NEXT_PUBLIC_SITE_URL: origin,
    OFFLINE_ASSEMBLY_PROOF: 'true', SKIP_EMAILS: 'true', SKIP_CACHE: 'false',
    TRANSACTIONAL_RESEND_PROVIDER: 'disabled', STRIPE_INVOICE_PROVIDER: 'disabled', VISIT_METERED_CONSENT_TEST_MODE: 'false',
  })) vi.stubEnv(k, v);
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

it('pauses before saving if the shared limiter is unavailable', async () => {
  mock.breaker.mockReturnValue(true);
  const response = await POST(request());
  expect(response.status).toBe(503);
  expect(await response.json()).toMatchObject({ error: expect.stringMatching(/Request not saved/) });
  expect(mock.save).not.toHaveBeenCalled();
  expect(mock.incr).not.toHaveBeenCalled();
});

it('pauses instead of bypassing quota on a counter error', async () => {
  mock.breaker.mockReturnValue(false);
  mock.incr.mockRejectedValue(new Error('counter offline'));
  const response = await POST(request());
  expect(response.status).toBe(503);
  expect(mock.save).not.toHaveBeenCalled();
});

it('retains the previous behavior for callers that have not opted in', async () => {
  mock.breaker.mockReturnValue(true);
  const reply = await checkRateLimit('fictional-other-route', { maxAttempts: 2, windowSeconds: 30 });
  expect(reply).toMatchObject({ allowed: true, remaining: 2 });
  expect(reply).not.toHaveProperty('unavailable');
});

it('keeps bounded in-process quotas for the disposable offline run', async () => {
  vi.stubEnv('SKIP_CACHE', 'true');
  const check = () => checkRateLimit('fixture-local-only', { maxAttempts: 1, windowSeconds: 30 }, 'fixture', { denyWhenUnavailable: true });
  expect(await check()).toMatchObject({ allowed: true });
  expect(await check()).toMatchObject({ allowed: false });
  expect(mock.incr).not.toHaveBeenCalled();
});
