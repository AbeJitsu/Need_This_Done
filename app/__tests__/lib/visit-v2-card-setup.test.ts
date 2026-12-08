import { describe, expect, it, vi } from 'vitest';
import { prepareLoopbackCardSetup } from '@/lib/visit-card-setup';
import { verifyVisitV2CompletedCardSetup } from '@/lib/visit-v2-card-setup';

vi.mock('server-only', () => ({}));

const visitId = '1ed973f5-c5c6-4ea5-a1df-6fd050890289';
const binding = {
  agreementId: '8b3de714-cb47-4e1a-99d5-e8d509faf309',
  bookingId: '1e00a9e6-16ca-4c37-a977-9e9b67cb2a65',
  approvalRevision: 2,
  rateVersion: 'test-rate-v2',
};
const customerId = 'cus_FakeV2Test';
const sessionId = 'cs_test_FakeV2Setup';
const intentId = 'seti_FakeV2Setup';
const tags = {
  visit_id: visitId,
  visit_agreement_id: binding.agreementId,
  visit_booking_id: binding.bookingId,
  visit_approval_revision: String(binding.approvalRevision),
  visit_rate_version: binding.rateVersion,
  visit_payment_purpose: 'setup_v2',
};
const checkout = prepareLoopbackCardSetup({
  visitId, customerId, siteUrl: 'http://localhost:3000', tags, idempotencyKey: 'test-v2-setup',
});
if (!checkout) throw new Error('Expected a loopback setup plan.');
const plan = { ...checkout, binding };
const session = {
  id: sessionId, object: 'checkout.session', livemode: false, status: 'complete', mode: 'setup',
  payment_status: 'no_payment_required', payment_intent: null, client_reference_id: visitId,
  customer: customerId, setup_intent: intentId, metadata: tags,
};
const intent = {
  id: intentId, object: 'setup_intent', livemode: false, status: 'succeeded',
  customer: customerId, payment_method: 'pm_FakeV2Setup', usage: 'off_session', metadata: tags,
};

describe('V2 setup-only card readiness', () => {
  it('returns only the saved binding for matching completed test evidence', () => {
    expect(verifyVisitV2CompletedCardSetup(plan, sessionId, { session, intent }))
      .toEqual({ ...binding, mode: 'test_setup_only' });
  });

  it.each([
    { id: 'cs_test_WrongSession' },
    { livemode: true },
    { status: 'open' },
    { mode: 'payment', payment_intent: 'pi_Wrong' },
    { payment_status: 'paid' },
    { setup_intent: 'seti_Wrong' },
    { metadata: { ...tags, visit_approval_revision: '1' } },
  ])('rejects a session whose evidence changes: %j', change => {
    expect(verifyVisitV2CompletedCardSetup(plan, sessionId, { session: { ...session, ...change }, intent }))
      .toBeNull();
  });

  it('rejects a matching session paired with an intent for another customer', () => {
    expect(verifyVisitV2CompletedCardSetup(plan, sessionId, {
      session, intent: { ...intent, customer: 'cus_AnotherCustomer' },
    })).toBeNull();
  });
});
