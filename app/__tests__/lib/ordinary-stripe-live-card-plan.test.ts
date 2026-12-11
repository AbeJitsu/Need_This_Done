import { expect, it, vi } from 'vitest';
import { prepareOrdinaryLiveBookingCardSetup as plan, readOpenedOrdinaryLiveCardSetup, verifyReturnedOrdinaryLiveCardSetup } from '@/lib/ordinary-stripe-live-card-plan';

import { ordinaryLiveSetupKey, planStartedOrdinaryLiveCardRecord, planVerifiedOrdinaryLiveCardRecord,
  readOrdinaryLiveCardRecord } from '@/lib/ordinary-stripe-live-card-record';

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

const live = plan(binding, link, env)!;
const sessionId = 'cs_live_Saved';
const setupIntent = 'seti_Saved';
const methodId = 'pm_Saved';
const checkoutUrl = 'https://checkout.stripe.com/c/pay/' + sessionId + '#fictional';
const session = { id: sessionId, object: 'checkout.session', livemode: true, mode: 'setup', status: 'open',
  payment_status: 'no_payment_required', amount_total: null, payment_intent: null, client_reference_id: binding.visitId,
  customer: link.customerId, metadata: live.parameters.metadata, setup_intent: null, url: checkoutUrl };
const closed = { ...session, status: 'complete', setup_intent: setupIntent, url: null };
const intent = { id: setupIntent, object: 'setup_intent', livemode: true, status: 'succeeded', usage: 'off_session',
  customer: link.customerId, payment_method: methodId, metadata: live.parameters.metadata };
const method = { id: methodId, object: 'payment_method', livemode: true, type: 'card',
  customer: link.customerId, card: { exp_year: 2027, exp_month: 1 } };
const now = Date.parse('2026-12-11T00:00:00Z');

it('only exposes an open Stripe Checkout URL for the exact session', () => {
  expect(readOpenedOrdinaryLiveCardSetup(live, session)).toEqual({ sessionId, checkoutUrl });
  expect(readOpenedOrdinaryLiveCardSetup(live, session, 'cs_live_Other')).toBeNull();
  expect(readOpenedOrdinaryLiveCardSetup(live, { ...session, url: checkoutUrl.replace('Saved', 'Other') })).toBeNull();
  expect(readOpenedOrdinaryLiveCardSetup(live, { ...session, url: checkoutUrl.replace('stripe.com', 'example.com') })).toBeNull();
  expect(readOpenedOrdinaryLiveCardSetup(live, closed)).toBeNull();
});

it('requires independently retrieved completed setup and an attached, current live card', () => {
  const verify = (saved: unknown, candidate: unknown, expectedIntent: unknown, expectedMethod: unknown) =>
    verifyReturnedOrdinaryLiveCardSetup(live, saved, candidate, expectedIntent, expectedMethod, now);
  expect(verify(sessionId, closed, intent, method)).toEqual({ ...binding, kind: 'ordinary_booking_card_ready_v1', mode: 'live' });
  expect(verify(undefined, closed, intent, method)).toBeNull();
  expect(verify('cs_live_Other', closed, intent, method)).toBeNull();
  expect(verify(sessionId, { ...closed, livemode: false }, intent, method)).toBeNull();
  expect(verify('cs_test_Saved', { ...closed, id: 'cs_test_Saved' }, intent, method)).toBeNull();
  expect(verify(sessionId, { ...closed, amount_total: 100 }, intent, method)).toBeNull();
  expect(verify(sessionId, { ...closed, payment_intent: 'pi_Saved' }, intent, method)).toBeNull();
  expect(verify(sessionId, { ...closed, metadata: { ...closed.metadata, visit_approval_revision: '2' } }, intent, method)).toBeNull();
  expect(verify(sessionId, closed, { ...intent, id: 'seti_Other' }, method)).toBeNull();
  expect(verify(sessionId, closed, intent, { ...method, customer: null })).toBeNull();
  expect(verify(sessionId, closed, intent, { ...method, card: { exp_year: 2026, exp_month: 11 } })).toBeNull();
});


it('binds saved progress to the same quote without persisting a URL or payment details', () => {
  const staged = planStartedOrdinaryLiveCardRecord(live, 'acct_A', { workflow: { revision: 1 } }, session);
  expect(staged?.checkoutUrl).toBe(checkoutUrl);
  expect(planStartedOrdinaryLiveCardRecord(live, 'acct_B', {}, session)).toBeNull();
  const context = staged!.nextContext;
  expect(JSON.stringify(context)).not.toContain(checkoutUrl);
  expect(JSON.stringify(context)).not.toContain(link.customerId);
  expect(JSON.stringify(context)).not.toContain(methodId);
  expect(readOrdinaryLiveCardRecord(live, 'acct_A', context[ordinaryLiveSetupKey])).toMatchObject({ state: 'started', sessionId });
  expect(readOrdinaryLiveCardRecord(live, 'acct_B', context[ordinaryLiveSetupKey])).toBeNull();
  const replacement = plan({ ...binding, revision: 2 }, link, env)!;
  expect(readOrdinaryLiveCardRecord(replacement, 'acct_A', context[ordinaryLiveSetupKey])).toBeNull();
  expect(planStartedOrdinaryLiveCardRecord(live, 'acct_A', context, { ...session, id: 'cs_live_Other' })).toBeNull();

  const evidence = { session: closed, intent, method };
  expect(planVerifiedOrdinaryLiveCardRecord(live, 'acct_A', {}, evidence, now)).toBeNull();
  const verified = planVerifiedOrdinaryLiveCardRecord(live, 'acct_A', context, evidence, now);
  expect(verified?.workflow).toEqual({ revision: 1 });
  expect(readOrdinaryLiveCardRecord(live, 'acct_A', verified?.[ordinaryLiveSetupKey])?.state).toBe('verified');
  expect(planStartedOrdinaryLiveCardRecord(live, 'acct_A', verified!, session)).toBeNull();
  expect(planVerifiedOrdinaryLiveCardRecord(live, 'acct_A', verified!, { ...evidence, method: null }, now)).toBeNull();
});
