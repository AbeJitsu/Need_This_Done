import { describe, expect, it, vi } from 'vitest';
import { verifyTestVisitPaymentIntent } from '@/lib/visit-billing';

vi.mock('server-only', () => ({}));

const expected = {
  intentId: 'pi_FictionalCheckout',
  customerId: 'cus_FictionalCustomer',
  paymentMethodId: 'pm_FictionalMethod',
  amountCents: 2300,
  metadata: {
    visit_id: '00000000-0000-4000-8000-000000000001',
    visit_agreement_id: '00000000-0000-4000-8000-000000000002',
    visit_booking_id: '00000000-0000-4000-8000-000000000003',
    visit_checkout_ended_at_ms: '1796916240000',
    visit_payment_purpose: 'checkout',
  },
} as const;

const result = {
  id: expected.intentId,
  object: 'payment_intent',
  livemode: false,
  status: 'succeeded',
  customer: expected.customerId,
  payment_method: expected.paymentMethodId,
  currency: 'usd',
  amount: expected.amountCents,
  amount_received: expected.amountCents,
  metadata: expected.metadata,
};

describe('read-only test-mode visit PaymentIntent evidence', () => {
  it('recognizes only exact paid test evidence and permits unrelated provider fields', () => {
    expect(verifyTestVisitPaymentIntent(expected, result)).toBe(true);
    expect(verifyTestVisitPaymentIntent(expected, {
      ...result, description: 'Fictional checkout', metadata: { ...result.metadata, note: 'fictional' },
    })).toBe(true);
  });

  it.each([
    ['live mode', { livemode: true }],
    ['wrong intent', { id: 'pi_OtherCheckout' }],
    ['wrong customer', { customer: 'cus_OtherCustomer' }],
    ['wrong payment method', { payment_method: 'pm_OtherMethod' }],
    ['wrong requested amount', { amount: 2301 }],
    ['partial receipt', { amount_received: 2299 }],
    ['wrong currency', { currency: 'eur' }],
    ['pending status', { status: 'processing' }],
    ['wrong object', { object: 'setup_intent' }],
    ['other booking', { metadata: { ...result.metadata, visit_booking_id: '00000000-0000-4000-8000-000000000004' } }],
    ['other checkout end', { metadata: { ...result.metadata, visit_checkout_ended_at_ms: '1796916300000' } }],
    ['missing binding', { metadata: {} }],
  ])('rejects %s', (_label, patch) => {
    expect(verifyTestVisitPaymentIntent(expected, { ...result, ...patch })).toBe(false);
  });

  it('rejects malformed or absent evidence', () => {
    for (const malformed of [undefined, null, [], result.id, { ...result, livemode: 'false' }]) {
      expect(verifyTestVisitPaymentIntent(expected, malformed)).toBe(false);
    }
  });
});
