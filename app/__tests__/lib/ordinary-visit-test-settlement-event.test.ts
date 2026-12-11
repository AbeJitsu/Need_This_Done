import Stripe from 'stripe';
import { describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));

import { ordinaryTestSettlementMetadata, planOrdinaryTestSettlement } from '@/lib/ordinary-visit-test-settlement-event';

const uuid = (n: number) => '00000000-0000-4000-8000-00000000000' + n;
const accountId = 'acct_Fictional';
const scope = {
  visitId: uuid(1), userId: uuid(2), agreementId: uuid(3), bookingId: uuid(4),
  approvalRevision: 1, rateVersion: 'test-v1', endedAtMs: Date.now() - 10_000,
  currency: 'usd' as const, travelCents: 100, onSiteCents: 200, totalCents: 300,
};
const savedAttempt = { accountId, mode: 'test', attempt: {
  scope, intentId: 'pi_TestIntent', customerId: 'cus_TestCustomer', paymentMethodId: 'pm_TestMethod',
} };
const signingSecret = 'whsec_fictional_signing_key';
const intent = {
  object: 'payment_intent', id: 'pi_TestIntent', customer: 'cus_TestCustomer', payment_method: 'pm_TestMethod',
  amount: 300, amount_received: 300, currency: 'usd', status: 'succeeded', livemode: false,
  metadata: ordinaryTestSettlementMetadata(scope),
};
const event = {
  id: 'evt_TestSettlement', object: 'event', account: accountId, livemode: false,
  type: 'payment_intent.succeeded', created: Math.floor(Date.now() / 1000), data: { object: intent },
};
function sign(payload: unknown = event, timestamp?: number) {
  const rawBody = Buffer.from(JSON.stringify(payload));
  const signature = Stripe.webhooks.generateTestHeaderString({ payload: rawBody.toString(), secret: signingSecret, timestamp });
  return { scope, savedAttempt, signingSecret, rawBody, signature, accountId };
}

describe('ordinary test settlement event planner', () => {
  it('creates the exact receipt evidence keys without retaining the signed body, method or customer', () => {
    const plan = planOrdinaryTestSettlement(sign());
    expect(plan?.operation).toMatchObject({
      idempotency_key: `ordinary_visit_stripe_test_settlement_v1:${accountId}:test:${scope.visitId}`,
      provider_reference: 'pi_TestIntent', status: 'succeeded', request_metadata: { scope, accountId, mode: 'test' },
      response_metadata: { eventId: event.id, eventType: event.type, amountCents: 300, amountReceivedCents: 300 },
    });
    expect(plan?.verifiedReceiptIdentity).toEqual({
      provider: 'stripe', provider_event_id: event.id,
      payload_sha256: plan?.operation.response_metadata.payloadSha256, signature_verified: true,
    });
    expect(JSON.stringify(plan)).not.toMatch(/cus_TestCustomer|pm_TestMethod|signing_key/);
  });
  it('rejects tampered bytes, expired signatures and wrong secrets', () => {
    expect(planOrdinaryTestSettlement({ ...sign(), rawBody: Buffer.from(JSON.stringify(event) + ' ') })).toBeNull();
    expect(planOrdinaryTestSettlement(sign(event, Math.floor(Date.now() / 1000) - 301))).toBeNull();
    expect(planOrdinaryTestSettlement({ ...sign(), signingSecret: 'whsec_wrong_fictional_secret' })).toBeNull();
  });
  it.each([
    { account: 'acct_Other' }, { livemode: true }, { type: 'payment_intent.processing' },
    { created: Math.floor(scope.endedAtMs / 1000) - 1 },
  ])('rejects mismatched event envelope %#', patch => {
    expect(planOrdinaryTestSettlement(sign({ ...event, ...patch }))).toBeNull();
  });
  it.each([
    { id: 'pi_Other' }, { amount_received: 299 }, { currency: 'eur' }, { livemode: true },
    { payment_method: 'pm_Other' }, { customer: 'cus_Other' },
    { metadata: { ...intent.metadata, visit_payment_purpose: 'operational_test_checkout' } },
  ])('rejects mismatched signed payment evidence %#', patch => {
    expect(planOrdinaryTestSettlement(sign({ ...event, data: { object: { ...intent, ...patch } } }))).toBeNull();
  });
  it('cannot substitute event claims for the independently saved account, attempt or current frozen scope', () => {
    expect(planOrdinaryTestSettlement({ ...sign(), savedAttempt: null })).toBeNull();
    expect(planOrdinaryTestSettlement({ ...sign(), savedAttempt: { ...savedAttempt, accountId: 'acct_Other' } })).toBeNull();
    expect(planOrdinaryTestSettlement({ ...sign(), savedAttempt: { ...savedAttempt, mode: 'live' } })).toBeNull();
    expect(planOrdinaryTestSettlement({ ...sign(), scope: { ...scope, approvalRevision: 2 } })).toBeNull();
  });
});
