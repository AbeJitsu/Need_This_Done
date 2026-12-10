import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  auth: vi.fn(), query: vi.fn(), quota: vi.fn(), prepare: vi.fn(), provider: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/api-auth', () => ({ verifyAdmin: mocks.auth }));
vi.mock('@/lib/supabase', () => ({ getSupabaseAdmin: () => ({ from: mocks.query }) }));
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: mocks.quota }));
vi.mock('@/lib/operational-visit-booked-stripe-test-checkout', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/operational-visit-booked-stripe-test-checkout')>(),
  prepareOperationalBookedStripeTestCheckout: mocks.prepare,
}));
vi.mock('@/lib/operational-pre-booking-stripe-test', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/operational-pre-booking-stripe-test')>(),
  readHostedPreviewBookedStripeTestPayment: mocks.provider,
}));

import { GET } from '@/app/api/visit-requests/owner/clock/[reference]/test-payment/route';
import { APPROVED_CLOUD_SUPABASE_URL } from '@/lib/request-only-staging-profile.mjs';

const host = 'calmer-fixture-git-preview.vercel.app';
const origin = 'https://' + host;
const visit = '00000000-0000-4000-8000-000000000001';
const owner = '00000000-0000-4000-8000-000000000002';
const customer = '00000000-0000-4000-8000-000000000003';
const row = {
  id: visit, user_id: customer, updated_at: '2026-12-10T18:00:00Z',
  visit_scheduled_start: '2026-12-10T17:00:00Z', visit_scheduled_end: '2026-12-10T18:00:00Z', visit_change_request: null,
  intake_context: { operationalHostedCardTestFixture: true, providerPrivate: 'not exposed' },
};
const fakePrepared = { scope: 'internal only', lane: 'hosted-preview', sessionId: 'cs_test_Fixture' };
const query = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), maybeSingle: vi.fn() };

function request(ref = visit, target = origin, source = origin, suffix = '') {
  return GET(new Request(target + '/api/visit-requests/owner/clock/' + ref + '/test-payment' + suffix, {
    method: 'GET', headers: { origin: source, 'sec-fetch-site': 'same-origin' },
  }), { params: Promise.resolve({ reference: ref }) });
}

describe('preview owner read-only test settlement', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    for (const [key, value] of Object.entries({
      ENV_TARGET: 'cloud', VERCEL_ENV: 'preview', VERCEL_URL: host, NEXT_PUBLIC_SITE_URL: origin,
      NEXT_PUBLIC_SUPABASE_URL: APPROVED_CLOUD_SUPABASE_URL, REDIS_URL: 'redis://fictional.invalid',
      OFFLINE_ASSEMBLY_PROOF: 'false', SKIP_CACHE: 'false', SKIP_EMAILS: 'true',
      STRIPE_INVOICE_PROVIDER: 'disabled', TRANSACTIONAL_RESEND_PROVIDER: 'disabled',
      VISIT_STRIPE_SANDBOX_SECRET_KEY: 'rk_test_Fictional', CALMER_OPERATIONAL_VISIT_BOOKING_ENABLED: 'true',
      CALMER_OPERATIONAL_VISIT_REQUIRE_CARD_SETUP: 'true', CALMER_OPERATIONAL_VISIT_RECEIPT_ENABLED: 'true',
      CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_ENABLED: 'true', CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_OWNER_CLOCK_ENABLED: 'true',
      CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_RECEIPT_ENABLED: 'true',
      CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_OWNER_PAYMENT_STATUS_ENABLED: 'true',
      CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_VISIT_ID: visit, CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_USER_ID: customer,
      CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_OWNER_ID: owner, CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_CUSTOMER_ID: 'cus_Fixture',
    })) vi.stubEnv(key, value);
    mocks.auth.mockResolvedValue({ user: { id: owner } });
    mocks.query.mockReturnValue(query);
    query.maybeSingle.mockResolvedValue({ data: row });
    mocks.quota.mockResolvedValue({ allowed: true });
    mocks.prepare.mockReturnValue(fakePrepared);
    mocks.provider.mockResolvedValue('verified');
  });
  afterEach(() => vi.unstubAllEnvs());

  it('returns only test status after a fresh exact scoped row and shared quota check', async () => {
    const result = await request();
    expect(result.status).toBe(200);
    expect(result.headers.get('cache-control')).toBe('private, no-store');
    expect(await result.json()).toEqual({ status: 'verified' });
    expect(query.select.mock.calls[0][0].split(',')).not.toContain('email');
    expect(query.eq).toHaveBeenCalledWith('id', visit);
    expect(query.eq).toHaveBeenCalledWith('user_id', customer);
    expect(query.eq).toHaveBeenCalledWith('intake_context->>operationalHostedCardTestFixture', 'true');
    expect(query.maybeSingle).toHaveBeenCalledTimes(2);
    expect(mocks.prepare).toHaveBeenCalledExactlyOnceWith(row, owner, expect.any(Number), 'hosted-preview');
    expect(mocks.provider).toHaveBeenCalledExactlyOnceWith(fakePrepared);
    expect(mocks.quota).toHaveBeenCalledExactlyOnceWith('hosted-card-preview-receipt:' + customer,
      { maxAttempts: 8, windowSeconds: 60 }, 'private preview payment readback', { denyWhenUnavailable: true });
  });

  it('rejects fresh-row changes, missing marker and missing checkout preparation', async () => {
    query.maybeSingle.mockResolvedValueOnce({ data: row }).mockResolvedValueOnce({ data: { ...row, updated_at: '2026-12-10T18:00:01Z' } });
    expect(await (await request()).json()).toEqual({ status: 'unavailable' });
    query.maybeSingle.mockResolvedValueOnce({ data: { ...row, intake_context: {} } });
    expect((await request()).status).toBe(404);
    mocks.prepare.mockReturnValueOnce(null);
    expect(await (await request()).json()).toEqual({ status: 'unavailable' });
    expect(mocks.provider).toHaveBeenCalledTimes(1);
  });

  it('fails closed before provider reads on blocked quota or wrong owner, origin or reference', async () => {
    mocks.quota.mockResolvedValueOnce({ allowed: false, unavailable: true });
    expect(await (await request()).json()).toEqual({ status: 'unavailable' });
    mocks.auth.mockResolvedValueOnce({ user: { id: customer } });
    expect((await request()).status).toBe(404);
    expect((await request(visit, origin, 'https://wrong.vercel.app')).status).toBe(404);
    expect((await request(visit, 'https://wrong.vercel.app')).status).toBe(404);
    expect((await request(customer)).status).toBe(404);
    expect((await request(visit, origin, origin, '?x=1')).status).toBe(404);
    expect(mocks.query).not.toHaveBeenCalled();
    expect(mocks.provider).not.toHaveBeenCalled();
  });

  it.each([
    ['CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_OWNER_PAYMENT_STATUS_ENABLED', 'false'],
    ['CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_RECEIPT_ENABLED', 'false'],
    ['CALMER_OPERATIONAL_VISIT_RECEIPT_ENABLED', 'false'], ['VERCEL_ENV', 'production'],
    ['SKIP_CACHE', 'true'], ['REDIS_URL', undefined],
  ])('fails closed on %s=%s', async (key, value) => {
    vi.stubEnv(key, value);
    expect((await request()).status).toBe(404);
    expect(mocks.auth).not.toHaveBeenCalled();
    expect(mocks.provider).not.toHaveBeenCalled();
  });
});
