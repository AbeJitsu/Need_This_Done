import { expect, it, vi } from 'vitest';
import { prepareOrdinaryLiveBookingCardSetup as plan } from '@/lib/ordinary-stripe-live-card-plan';

vi.mock('server-only', () => ({}));

const uid = (n: number) => '00000000-0000-4000-8000-00000000000' + n;
const binding = { visitId: uid(1), userId: uid(2), suggestionId: uid(3), revision: 1 };
const link = { userId: uid(2), stripeAccountId: 'acct_A', customerId: 'cus_A', mode: 'live' };
const origin = 'https://ordinary-booking.example.com';
const env = {
  CALMER_ORDINARY_STRIPE_LIVE_CARD_SETUP_ENABLED: 'true', CALMER_OPERATIONAL_VISIT_REQUIRE_CARD_SETUP: 'true',
  CALMER_OPERATIONAL_VISIT_BOOKING_ENABLED: 'true', CALMER_ORDINARY_STRIPE_LIVE_CARD_ORIGIN: origin,
  NEXT_PUBLIC_SITE_URL: origin, CALMER_ORDINARY_STRIPE_LIVE_CARD_ACCOUNT_ID: 'acct_A',
  CALMER_REQUEST_PILOT_OWNER_ID: uid(4), ENV_TARGET: 'cloud', VERCEL_ENV: 'production', OFFLINE_ASSEMBLY_PROOF: 'false',
} as NodeJS.ProcessEnv;

it('uses the exact approved return origin and never specifies an amount or payment', () => {
  const result = plan(binding, link, env);
  expect(result?.parameters).toEqual({
    mode: 'setup', currency: 'usd', customer: link.customerId, payment_method_types: ['card'],
    success_url: origin + '/my-visits', cancel_url: origin + '/my-visits', client_reference_id: binding.visitId,
    metadata: { visit_id: binding.visitId, visit_customer_account_id: binding.userId, visit_proposal_id: binding.suggestionId,
      visit_approval_revision: '1', visit_payment_purpose: 'ordinary_booking_card_setup_v1' },
    setup_intent_data: { metadata: expect.objectContaining({ visit_approval_revision: '1' }) },
  });
  expect(result?.idempotencyKey).toMatch(/^ordinary-live-setup:[a-f0-9]{64}$/);
  expect(plan(binding, link, env)).toEqual(result);
  expect(plan({ ...binding, revision: 2 }, link, env)?.idempotencyKey).not.toEqual(result?.idempotencyKey);
});

it.each([
  { CALMER_ORDINARY_STRIPE_LIVE_CARD_SETUP_ENABLED: undefined },
  { CALMER_OPERATIONAL_VISIT_BOOKING_ENABLED: undefined },
  { CALMER_OPERATIONAL_VISIT_REQUIRE_CARD_SETUP: undefined },
  { CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_ENABLED: 'true' },
  { CALMER_ORDINARY_STRIPE_TEST_CARD_SETUP_ENABLED: 'true' },
  { OFFLINE_ASSEMBLY_PROOF: 'true' },
  { VERCEL_ENV: 'preview' },
  { NEXT_PUBLIC_SITE_URL: 'https://other.example.com' },
  { CALMER_ORDINARY_STRIPE_LIVE_CARD_ORIGIN: 'https://my-preview.vercel.app', NEXT_PUBLIC_SITE_URL: 'https://my-preview.vercel.app' },
  { CALMER_ORDINARY_STRIPE_LIVE_CARD_ORIGIN: origin + '/path', NEXT_PUBLIC_SITE_URL: origin + '/path' },
  { CALMER_REQUEST_PILOT_OWNER_ID: uid(2) },
])('produces no plan outside the approved live lane: %j', overrides => {
  expect(plan(binding, link, { ...env, ...overrides })).toBeNull();
});

it.each([{ mode: 'test' }, { userId: uid(8) }, { stripeAccountId: 'acct_B' }])('rejects an incorrect saved customer binding: %j', overrides => {
  expect(plan(binding, { ...link, ...overrides }, env)).toBeNull();
});
