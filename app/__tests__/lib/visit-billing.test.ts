import { describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
import { prepareVisitArrivalPayment, prepareVisitCardSetup, prepareVisitCheckout, verifyVisitPaymentSuccess, visitBillingTermsVersion } from '@/lib/visit-billing';

const visitId = '00000000-0000-4000-8000-000000000001';
const agreementId = '00000000-0000-4000-8000-000000000002';
const nextAgreementId = '00000000-0000-4000-8000-000000000003';
const agreement = {
  visitId, agreementId, customerId: 'cus_Fictional',
  termsVersion: visitBillingTermsVersion, consentedAt: '2026-12-03T12:00:00.000Z',
  authorization: 'arrival-and-final-labor', maximumLaborCents: 16000,
};
const origin = 'http://127.0.0.1:3100';
const setupId = 'seti_Fictional';
const arrivalId = 'pi_Arrival';
const start = '2026-12-04T14:00:00.000Z';
const tags = (p: string, id = agreementId) => ({ visit_id: visitId, visit_agreement_id: id, visit_payment_purpose: p });
const setup = { id: setupId, object: 'setup_intent', livemode: false, status: 'succeeded',
  customer: agreement.customerId, usage: 'off_session', payment_method: 'pm_Fictional', metadata: tags('setup') };
const arrival = { id: arrivalId, object: 'payment_intent', livemode: false, status: 'succeeded', amount: 10000, amount_received: 10000,
  currency: 'usd', customer: agreement.customerId, payment_method: setup.payment_method, metadata: tags('arrival') };

const checkout = (seconds: number, options: Partial<Parameters<typeof prepareVisitCheckout>[0]> = {}) => prepareVisitCheckout({
  agreement, expectedSetupIntent: setupId, setupEvidence: setup, expectedArrivalIntent: arrivalId,
  arrivalEvidence: arrival, startedAt: start, endedAt: new Date(Date.parse(start) + seconds * 1000).toISOString(), ...options,
});

describe('test-mode visit billing boundaries', () => {
  it('prepares a provider-hosted setup only, with no initial payment or reference in the return URL', () => {
    const result = prepareVisitCardSetup(agreement, origin);
    expect(result?.parameters).toEqual({
      mode: 'setup', currency: 'usd', customer: agreement.customerId, payment_method_types: ['card'],
      client_reference_id: visitId, success_url: origin + '/my-visits', cancel_url: origin + '/my-visits',
      metadata: tags('setup'), setup_intent_data: { metadata: tags('setup') },
    });
    expect(result?.idempotencyKey).not.toBe(prepareVisitCardSetup({ ...agreement, agreementId: nextAgreementId }, origin)?.idempotencyKey);
    for (const site of ['https://needthisdone.com', 'https://localhost.example.invalid', 'http://name@localhost:3000']) {
      expect(prepareVisitCardSetup(agreement, site)).toBeNull();
    }
    expect(prepareVisitCardSetup({ ...agreement, authorization: 'save-only' }, origin)).toBeNull();
    expect(prepareVisitCardSetup({ ...agreement, maximumLaborCents: 9999 }, origin)).toBeNull();
  });

  it('requires trusted and matching test setup before creating the $100 arrival plan', () => {
    const plan = prepareVisitArrivalPayment(agreement, setupId, setup);
    expect(plan?.parameters).toMatchObject({ amount: 10000, off_session: true, payment_method: setup.payment_method, metadata: tags('arrival') });
    for (const evidence of [
      { ...setup, livemode: true }, { ...setup, status: 'requires_action' }, { ...setup, customer: 'cus_Other' },
      { ...setup, usage: 'on_session' }, { ...setup, metadata: tags('checkout') }, { ...setup, id: 'seti_Other' },
    ]) expect(prepareVisitArrivalPayment(agreement, setupId, evidence)).toBeNull();
    const revised = prepareVisitArrivalPayment({ ...agreement, agreementId: nextAgreementId }, setupId, { ...setup, metadata: tags('setup', nextAgreementId) });
    expect(revised?.idempotencyKey).toBe(plan?.idempotencyKey);
  });

  it('accepts only exact successful test-mode payment evidence', () => {
    const plan = prepareVisitArrivalPayment(agreement, setupId, setup)!;
    expect(verifyVisitPaymentSuccess(plan, arrivalId, arrival)).toBe(true);
    for (const override of [
      { livemode: true }, { id: 'pi_Other' }, { status: 'processing' }, { status: 'requires_action' }, { status: 'requires_payment_method' },
      { amount: 25000 }, { amount_received: 5000 }, { currency: 'eur' }, { customer: 'cus_Other' },
      { payment_method: 'pm_Other' }, { metadata: tags('checkout') }, { metadata: tags('arrival', nextAgreementId) },
    ]) expect(verifyVisitPaymentSuccess(plan, arrivalId, { ...arrival, ...override })).toBe(false);
    expect(verifyVisitPaymentSuccess(plan, arrivalId, { object: 'invoice', id: 'in_legacy', amount_paid: 25000 })).toBe(false);
  });

  it.each([
    [45 * 60, 0], [60 * 60 + 59, 0], [61 * 60, 100], [75 * 60, 1500], [120 * 60, 6000],
  ])('credits verified arrival at checkout (%i elapsed seconds)', (seconds, balance) => {
    const result = checkout(seconds);
    expect(result).toMatchObject({ outcome: balance ? 'charge-balance' : 'no-balance', settlement: { arrivalCents: 10000, finalCents: balance } });
    if (result.outcome === 'charge-balance') {
      expect(result.charge.parameters.amount).toBe(balance);
      expect(result.charge.idempotencyKey).not.toBe(prepareVisitArrivalPayment(agreement, setupId, setup)?.idempotencyKey);
      expect(checkout(seconds)).toEqual(result);
    } else expect(result).not.toHaveProperty('charge');
  });

  it('makes no final charge plan without verified arrival or above the exact consent cap', () => {
    for (const evidence of [null, { ...arrival, status: 'processing' }, { ...arrival, currency: 'eur' }]) {
      expect(checkout(75 * 60, { arrivalEvidence: evidence })).toEqual({ outcome: 'arrival-not-verified' });
    }
    expect(checkout(121 * 60)).toMatchObject({ outcome: 'needs-consent', settlement: { laborCents: 16100 } });
    expect(checkout(121 * 60)).not.toHaveProperty('charge');
    expect(checkout(-1)).toEqual({ outcome: 'invalid' });
    expect(checkout(9 * 3600)).toEqual({ outcome: 'invalid' });
    expect(checkout(75 * 60, { startedAt: '2026-12-02T12:00:00.000Z' })).toEqual({ outcome: 'invalid' });
  });
});
