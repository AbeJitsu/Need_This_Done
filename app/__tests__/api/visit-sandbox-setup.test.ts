import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const read = vi.fn();
  const eq = vi.fn(() => ({ eq, maybeSingle: read }));
  const select = vi.fn(() => ({ eq }));
  return { read, eq, select, from: vi.fn(() => ({ select })), auth: vi.fn(),
    limit: vi.fn(), start: vi.fn(), verify: vi.fn() };
});
vi.mock('server-only', () => ({}));
vi.mock('@/lib/api-auth', () => ({ verifyAuth: mocks.auth }));
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: mocks.limit }));
vi.mock('@/lib/supabase', () => ({ getSupabaseAdmin: () => ({ from: mocks.from }) }));
vi.mock('@/lib/visit-stripe-sandbox', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/visit-stripe-sandbox')>(),
  startRecordedVisitSandboxSetup: mocks.start,
  verifyRecordedVisitSandboxSetup: mocks.verify,
}));

import { POST } from '@/app/api/visit-billing/sandbox-setup/route';

const local = 'http://127.0.0.1:3100';
const visitId = '00000000-0000-4000-8000-000000000001';
const agreementId = '00000000-0000-4000-8000-000000000002';
const user = { id: '00000000-0000-4000-8000-000000000003', email: 'customer@example.invalid',
  email_confirmed_at: '2026-12-04T00:00:00.000Z', is_anonymous: false };
const checkoutUrl = 'https://checkout.stripe.com/c/pay/cs_test_Fixture';
const consent = {
  agreementId, userId: user.id, approvalRevision: 3, scope: 'Sort a fictional shelf.',
  startsAt: '2026-12-04T14:00:00.000Z', endsAt: '2026-12-04T16:00:00.000Z',
  maximumLaborCents: 16000, termsVersion: 'visit-labor-v1', authorization: 'arrival-and-final-labor',
  consentedAt: '2026-12-04T01:00:00.000Z',
};
const row = {
  id: visitId, email: user.email, visit_scheduled_start: consent.startsAt, visit_scheduled_end: consent.endsAt,
  intake_context: {
    kind: 'visit_request', goals: consent.scope, billingApprovalRevision: 3,
    workflow: { state: 'accepted', revision: 4, events: [] },
    billingConsentHistory: [consent],
  },
};

const request = (query = 'action=start', opts: { origin?: string; host?: string; body?: string } = {}) =>
  new Request((opts.host ?? local) + '/api/visit-billing/sandbox-setup?' + query, {
    method: 'POST', headers: { origin: opts.origin ?? local }, body: opts.body,
  });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.auth.mockReset().mockResolvedValue({ user });
  mocks.read.mockReset().mockResolvedValue({ data: row, error: null });
  mocks.limit.mockReset().mockResolvedValue({ allowed: true });
  mocks.start.mockReset().mockResolvedValue(checkoutUrl);
  mocks.verify.mockReset().mockResolvedValue(true);
  for (const [key, value] of Object.entries({
    ENV_TARGET: 'local', VISIT_REQUEST_TEST_MODE: 'true', OFFLINE_ASSEMBLY_PROOF: 'false',
    VISIT_STRIPE_SANDBOX_MODE: 'approved-test', VISIT_STRIPE_SANDBOX_SECRET_KEY: 'rk_test_UnitFixture',
    VISIT_STRIPE_SANDBOX_VISIT_ID: visitId, VISIT_STRIPE_SANDBOX_AGREEMENT_ID: agreementId,
    VISIT_STRIPE_SANDBOX_CUSTOMER_ID: 'cus_Fixture', NEXT_PUBLIC_SITE_URL: local,
    NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321', SKIP_EMAILS: 'true', SKIP_CACHE: 'true',
    STRIPE_INVOICE_PROVIDER: 'disabled', TRANSACTIONAL_RESEND_PROVIDER: 'fake',
  })) vi.stubEnv(key, value);
});
afterEach(() => vi.unstubAllEnvs());

describe('guarded sandbox setup customer entry', () => {
  it.each([
    ['ENV_TARGET', 'production'], ['OFFLINE_ASSEMBLY_PROOF', 'true'],
    ['VISIT_STRIPE_SANDBOX_SECRET_KEY', 'sk_live_NotAllowed'], ['TRANSACTIONAL_RESEND_PROVIDER', 'live'],
    ['VISIT_STRIPE_SANDBOX_AGREEMENT_ID', 'missing'], ['SKIP_CACHE', 'false'],
  ])('does not authenticate, read, or start if %s=%s', async (key, value) => {
    vi.stubEnv(key, value);
    expect((await POST(request())).status).toBe(404);
    expect(mocks.auth).not.toHaveBeenCalled();
    expect(mocks.from).not.toHaveBeenCalled();
    expect(mocks.start).not.toHaveBeenCalled();
  });

  it('accepts only the loopback origin and an action, not a fixture ID or body', async () => {
    expect((await POST(request('action=start', { origin: 'https://unrelated.invalid' }))).status).toBe(403);
    expect((await POST(request('action=start', { host: 'https://unrelated.invalid' }))).status).toBe(403);
    expect((await POST(request('action=verify&sessionId=cs_test_Unrelated'))).status).toBe(400);
    expect((await POST(request('action=start', { body: '{}' }))).status).toBe(400);
    expect(mocks.auth).not.toHaveBeenCalled();
  });

  it('rejects missing, anonymous, unverified, and non-fixture identities', async () => {
    mocks.auth.mockResolvedValueOnce({ error: true });
    expect((await POST(request())).status).toBe(401);
    for (const patch of [{ is_anonymous: true }, { email_confirmed_at: null }, { email: 'real@example.com' }]) {
      mocks.auth.mockResolvedValueOnce({ user: { ...user, ...patch } });
      expect((await POST(request())).status).toBe(404);
    }
    expect(mocks.from).not.toHaveBeenCalled();
    expect(mocks.start).not.toHaveBeenCalled();
  });

  it('returns no checkout link for an unlinked account or a stale agreement', async () => {
    mocks.read.mockResolvedValueOnce({ data: null, error: null });
    expect((await POST(request())).status).toBe(404);
    mocks.read.mockResolvedValueOnce({ data: { ...row, intake_context: { ...row.intake_context, billingApprovalRevision: 4 } }, error: null });
    expect((await POST(request())).status).toBe(409);
    expect(mocks.start).not.toHaveBeenCalled();
  });

  it('reads only the linked visit and permits the no-charge start and exact verification', async () => {
    const started = await POST(request());
    expect(started.status).toBe(200);
    expect(started.headers.get('cache-control')).toBe('private, no-store');
    expect(started.headers.get('referrer-policy')).toBe('no-referrer');
    expect(await started.json()).toEqual({ checkoutUrl });
    expect(mocks.eq).toHaveBeenCalledWith('id', visitId);
    expect(mocks.eq).toHaveBeenCalledWith('service', 'visit-request');
    expect(mocks.eq).toHaveBeenCalledWith('user_id', user.id);
    expect(mocks.start).toHaveBeenCalledWith(expect.objectContaining({ visitId, agreementId, customerId: 'cus_Fixture', maximumLaborCents: 16000 }));
    const verified = await POST(request('action=verify'));
    expect(verified.status).toBe(200);
    expect(await verified.json()).toEqual({ setup: 'verified' });
    expect(mocks.verify).toHaveBeenCalledWith(mocks.start.mock.calls[0][0]);
  });

  it('does not return a result if the visit changed during the provider step', async () => {
    mocks.read.mockResolvedValueOnce({ data: row, error: null })
      .mockResolvedValueOnce({ data: { ...row, intake_context: { ...row.intake_context,
        workflow: { state: 'canceled', revision: 5, events: [] } } }, error: null });
    const result = await POST(request('action=verify'));
    expect(mocks.verify).toHaveBeenCalledTimes(1);
    expect(result.status).toBe(409);
    expect(await result.json()).not.toHaveProperty('setup');
  });

  it('limits repeated attempts before checking a provider', async () => {
    mocks.limit.mockResolvedValueOnce({ allowed: false });
    expect((await POST(request())).status).toBe(429);
    expect(mocks.read).not.toHaveBeenCalled();
    expect(mocks.start).not.toHaveBeenCalled();
  });
});
