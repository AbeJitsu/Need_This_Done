import { describe, expect, it, vi } from 'vitest';
import { verifyOperationalVisitCheckoutResult } from '@/lib/operational-visit-checkout-evidence';

vi.mock('server-only', () => ({}));

const scope = {
  visitId: '00000000-0000-4000-8000-000000000001',
  userId: '00000000-0000-4000-8000-000000000002',
  bookingId: '00000000-0000-4000-8000-000000000003',
  agreementId: '00000000-0000-4000-8000-000000000004',
  approvalRevision: 4,
  rateVersion: 'test-v1',
  endedAtMs: 1796916240000,
  currency: 'usd',
  travelCents: 900,
  onSiteCents: 1400,
  totalCents: 2300,
} as const;

const attempt = { intentId: 'pi_FictionalCheckout', customerId: 'cus_FictionalCustomer',
  paymentMethodId: 'pm_FictionalMethod', scope };
const evidence = {
  id: attempt.intentId, object: 'payment_intent', livemode: false, status: 'succeeded',
  customer: attempt.customerId, payment_method: attempt.paymentMethodId, currency: 'usd',
  amount: 2300, amount_received: 2300,
  metadata: {
    visit_id: '00000000-0000-4000-8000-000000000001',
    visit_booking_id: '00000000-0000-4000-8000-000000000003',
    visit_agreement_id: '00000000-0000-4000-8000-000000000004',
    visit_approval_revision: '4',
    visit_rate_version: 'test-v1',
    visit_checkout_ended_at_ms: '1796916240000',
    visit_payment_purpose: 'operational_test_checkout',
  },
};

describe('operational visit checkout evidence', () => {
  it('accepts exact test evidence for a separately recorded attempt', () => {
    expect(verifyOperationalVisitCheckoutResult(scope, structuredClone(attempt), evidence)).toBe(true);
  });

  it.each([
    ['another linked user', { userId: '00000000-0000-4000-8000-000000000005' }],
    ['another booking', { bookingId: '00000000-0000-4000-8000-000000000006' }],
    ['another visit', { visitId: '00000000-0000-4000-8000-000000000007' }],
    ['another agreement', { agreementId: '00000000-0000-4000-8000-000000000008' }],
    ['another approval revision', { approvalRevision: 5 }],
    ['a changed clock', { endedAtMs: 1796916300000 }],
    ['different line items totaling the same amount', { travelCents: 1000, onSiteCents: 1300 }],
  ])('rejects a saved attempt for %s even when provider fields still match', (_reason, patch) => {
    expect(verifyOperationalVisitCheckoutResult(scope, { ...attempt, scope: { ...scope, ...patch } }, evidence)).toBe(false);
  });

  it.each([
    ['live mode', { livemode: true }],
    ['pending', { status: 'processing' }],
    ['partial receipt', { amount_received: 2299 }],
    ['wrong requested amount', { amount: 2301 }],
    ['wrong customer', { customer: 'cus_OtherCustomer' }],
    ['wrong payment method', { payment_method: 'pm_OtherMethod' }],
    ['wrong intent', { id: 'pi_OtherCheckout' }],
    ['wrong currency', { currency: 'eur' }],
    ['wrong checkout clock metadata', { metadata: { ...evidence.metadata, visit_checkout_ended_at_ms: '1796916300000' } }],
    ['wrong booking metadata', { metadata: { ...evidence.metadata, visit_booking_id: '00000000-0000-4000-8000-000000000006' } }],
  ])('rejects provider evidence with %s', (_reason, patch) => {
    expect(verifyOperationalVisitCheckoutResult(scope, attempt, { ...evidence, ...patch })).toBe(false);
  });

  it('rejects additional fields on a saved attempt and inconsistent itemization', () => {
    const augmentedAttempt = { ...attempt, source: 'unrecognized' };
    expect(verifyOperationalVisitCheckoutResult(scope, augmentedAttempt, evidence)).toBe(false);
    const inconsistent = { ...scope, travelCents: 1000 };
    expect(verifyOperationalVisitCheckoutResult(inconsistent, { ...attempt, scope: inconsistent }, evidence)).toBe(false);
  });
});
