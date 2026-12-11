import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ admin: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase', () => ({ getSupabaseAdmin: mocks.admin }));

import { TIMEOUT_LIMITS } from '@/lib/api-timeout';
import { APPROVED_CLOUD_SUPABASE_URL } from '@/lib/request-only-staging-profile.mjs';
import { ordinaryStripeCustomerLinkQuery } from '@/lib/ordinary-booking-stripe-customer-link';
import { loadOrdinaryStripeCustomerLink, lookupOrdinaryStripeCustomerLink } from '@/lib/ordinary-booking-stripe-customer-link-loader';

const ownerId = 'a0000000-0000-4000-8000-000000000001';
const userId = 'a0000000-0000-4000-8000-000000000002';
const scope = { userId, stripeAccountId: 'acct_Fictional', mode: 'test' };
const descriptor = ordinaryStripeCustomerLinkQuery(scope);
if (!descriptor) throw new Error('Invalid fixture scope');
const row = {
  provider: 'stripe', operation_type: descriptor.operationType, idempotency_key: descriptor.key,
  status: 'succeeded', provider_reference: 'cus_Fictional', request_metadata: scope,
  response_metadata: { kind: 'verified_customer_link_v1' },
};
const query = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), maybeSingle: vi.fn() };
const from = vi.fn(() => query);

describe('ordinary Stripe customer association read', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    for (const [key, value] of Object.entries({
      CALMER_ORDINARY_STRIPE_CUSTOMER_LINK_READ_ENABLED: 'true', CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_ENABLED: 'false',
      CALMER_OPERATIONAL_VISIT_BOOKING_ENABLED: 'true', CALMER_OPERATIONAL_VISIT_ACCESS_ENABLED: 'true',
      ENV_TARGET: 'cloud', VERCEL_ENV: 'production', NEXT_PUBLIC_SUPABASE_URL: APPROVED_CLOUD_SUPABASE_URL,
      NEXT_PUBLIC_SITE_URL: 'https://service.example', CALMER_REQUEST_PILOT_OWNER_ID: ownerId.toUpperCase(),
      STRIPE_INVOICE_PROVIDER: 'disabled', SKIP_CACHE: 'false', REDIS_URL: 'redis://fictional.invalid',
    })) vi.stubEnv(key, value);
    mocks.admin.mockReturnValue({ from });
    query.maybeSingle.mockResolvedValue({ data: row });
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

  it('reads only one ledger row filtered by the exact Stripe query scope and returns only the server ID', async () => {
    expect(await loadOrdinaryStripeCustomerLink({ ...scope, userId: userId.toUpperCase() })).toEqual({ customerId: 'cus_Fictional' });
    expect(from).toHaveBeenCalledExactlyOnceWith('provider_operations');
    expect(query.select).toHaveBeenCalledExactlyOnceWith('provider,operation_type,idempotency_key,status,provider_reference,request_metadata,response_metadata');
    expect(query.eq.mock.calls).toEqual([
      ['provider', 'stripe'], ['idempotency_key', descriptor.key],
    ]);
    expect(query.maybeSingle).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['CALMER_ORDINARY_STRIPE_CUSTOMER_LINK_READ_ENABLED', undefined], ['CALMER_OPERATIONAL_VISIT_BOOKING_ENABLED', 'false'],
    ['CALMER_OPERATIONAL_VISIT_ACCESS_ENABLED', 'false'], ['CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_ENABLED', 'true'],
    ['VERCEL_ENV', 'preview'], ['NEXT_PUBLIC_SUPABASE_URL', 'https://wrong.invalid'],
  ])('fails before database access with %s=%s', async (key, value) => {
    vi.stubEnv(key, value);
    expect(await loadOrdinaryStripeCustomerLink(scope)).toBeNull();
    expect(mocks.admin).not.toHaveBeenCalled();
  });

  it('permits only the explicitly configured ordinary test preview account in its separate lane', async () => {
    const host = 'ordinary-card-git-test.vercel.app';
    for (const [key, value] of Object.entries({
      VERCEL_ENV: 'preview', VERCEL_URL: host, NEXT_PUBLIC_SITE_URL: 'https://' + host,
      CALMER_ORDINARY_STRIPE_TEST_CARD_SETUP_ENABLED: 'true',
      CALMER_ORDINARY_STRIPE_TEST_CARD_SETUP_ACCOUNT_ID: scope.stripeAccountId,
      CALMER_ORDINARY_STRIPE_TEST_CARD_SETUP_SECRET_KEY: 'rk_test_Fictional',
      CALMER_OPERATIONAL_VISIT_REQUIRE_CARD_SETUP: 'true', OFFLINE_ASSEMBLY_PROOF: 'false',
      SKIP_EMAILS: 'true', TRANSACTIONAL_RESEND_PROVIDER: 'disabled',
    })) vi.stubEnv(key, value);
    expect(await loadOrdinaryStripeCustomerLink(scope)).toBeNull();
    expect(await loadOrdinaryStripeCustomerLink({ ...scope, mode: 'live' }, 'ordinary-test-preview')).toBeNull();
    expect(await loadOrdinaryStripeCustomerLink({ ...scope, stripeAccountId: 'acct_Other' }, 'ordinary-test-preview')).toBeNull();
    expect(mocks.admin).not.toHaveBeenCalled();
    expect(await loadOrdinaryStripeCustomerLink(scope, 'ordinary-test-preview')).toEqual({ customerId: 'cus_Fictional' });
  });

  it('rejects invalid or operator scope before database access', async () => {
    expect(await loadOrdinaryStripeCustomerLink({ ...scope, userId: ownerId })).toBeNull();
    expect(await loadOrdinaryStripeCustomerLink({ ...scope, mode: 'unverified' })).toBeNull();
    expect(await loadOrdinaryStripeCustomerLink({ ...scope, customerId: 'cus_Browser' })).toBeNull();
    expect(mocks.admin).not.toHaveBeenCalled();
  });

  it('never reports a failed read or conflicting row as missing', async () => {
    query.maybeSingle.mockResolvedValueOnce({ data: null })
      .mockResolvedValueOnce({ data: { ...row, operation_type: 'different_operation' } })
      .mockResolvedValueOnce({ data: null, error: { code: 'XX000' } });
    expect(await lookupOrdinaryStripeCustomerLink(scope)).toEqual({ status: 'missing' });
    expect(await lookupOrdinaryStripeCustomerLink(scope)).toEqual({ status: 'conflict' });
    expect(await lookupOrdinaryStripeCustomerLink(scope)).toEqual({ status: 'unavailable' });
    expect(await lookupOrdinaryStripeCustomerLink(scope)).toEqual({ status: 'found', customerId: 'cus_Fictional' });
  });

  it('fails closed on absent, cross-account, malformed, duplicate, erroneous, and timed-out rows', async () => {
    query.maybeSingle.mockResolvedValueOnce({ data: null })
      .mockResolvedValueOnce({ data: { ...row, request_metadata: { ...scope, stripeAccountId: 'acct_Other' } } })
      .mockResolvedValueOnce({ data: { ...row, status: 'pending' } })
      .mockResolvedValueOnce({ data: [row, row] })
      .mockResolvedValueOnce({ data: row, error: { code: 'PGRST116' } })
      .mockRejectedValueOnce(new Error('DB unavailable'));
    for (let count = 0; count < 6; count++) expect(await loadOrdinaryStripeCustomerLink(scope)).toBeNull();

    vi.useFakeTimers();
    query.maybeSingle.mockReturnValueOnce(new Promise(() => {}));
    const pending = loadOrdinaryStripeCustomerLink(scope);
    await vi.advanceTimersByTimeAsync(TIMEOUT_LIMITS.DATABASE);
    expect(await pending).toBeNull();
  });
});
