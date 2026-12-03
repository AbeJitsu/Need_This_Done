import 'server-only';
import type Stripe from 'stripe';
import { z } from 'zod';
import { calculateCalmerLaborCents, CALMER_RATES } from '@/lib/calmer-public';
import { calculateVisitSettlement } from '@/lib/visit-workflow';
import { visitBillingAuthorization, visitBillingTermsVersion } from '@/lib/visit-billing-consent';
export { visitBillingTermsVersion } from '@/lib/visit-billing-consent';

const arrivalCents = CALMER_RATES.firstHour * 100;
const maxLaborCents = calculateCalmerLaborCents(CALMER_RATES.maxHours * 3600)!;
const purpose = z.enum(['setup', 'arrival', 'checkout']);
type Purpose = z.infer<typeof purpose>;

// Future callers must load this snapshot from the accepted visit, not a client
// body. This initial test contract covers labor only (no expense or tax rules).
export const visitBillingAgreementSchema = z.object({
  visitId: z.string().uuid(),
  agreementId: z.string().uuid(),
  customerId: z.string().regex(/^cus_[A-Za-z0-9]+$/),
  termsVersion: z.literal(visitBillingTermsVersion),
  consentedAt: z.iso.datetime(),
  authorization: z.literal(visitBillingAuthorization),
  maximumLaborCents: z.number().int().min(arrivalCents).max(maxLaborCents),
}).strict();
type Agreement = z.infer<typeof visitBillingAgreementSchema>;

function metadata(agreement: Agreement, p: Purpose) {
  return { visit_id: agreement.visitId, visit_agreement_id: agreement.agreementId, visit_payment_purpose: p };
}

function operationKey(agreement: Agreement, p: Purpose) {
  // Only setup may be replaced by a new agreement. A changed agreement must
  // not mint a second arrival or checkout charge for an existing visit.
  return p === 'setup'
    ? 'visit-billing:test:' + agreement.visitId + ':setup:' + agreement.agreementId
    : 'visit-billing:test:' + agreement.visitId + ':' + p;
}

export function prepareVisitCardSetup(value: unknown, siteUrl: string) {
  const agreement = visitBillingAgreementSchema.safeParse(value);
  if (!agreement.success) return null;
  try {
    const url = new URL(siteUrl);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
        || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    const tags = metadata(agreement.data, 'setup');
    const parameters: Stripe.Checkout.SessionCreateParams = {
      mode: 'setup',
      currency: 'usd',
      customer: agreement.data.customerId,
      payment_method_types: ['card'],
      success_url: new URL('/my-visits', url.origin).href,
      cancel_url: new URL('/my-visits', url.origin).href,
      client_reference_id: agreement.data.visitId,
      metadata: tags,
      setup_intent_data: { metadata: tags },
    };
    return { parameters, idempotencyKey: operationKey(agreement.data, 'setup') };
  } catch {
    return null;
  }
}

const setupEvidence = z.object({
  id: z.string().regex(/^seti_[A-Za-z0-9]+$/),
  object: z.literal('setup_intent'),
  livemode: z.literal(false),
  status: z.literal('succeeded'),
  customer: z.string(),
  payment_method: z.string().regex(/^pm_[A-Za-z0-9]+$/),
  usage: z.literal('off_session'),
  metadata: z.record(z.string(), z.string()),
});
const intentEvidence = z.object({
  id: z.string().regex(/^pi_[A-Za-z0-9]+$/),
  object: z.literal('payment_intent'),
  livemode: z.literal(false),
  status: z.literal('succeeded'),
  customer: z.string(),
  currency: z.literal('usd'),
  amount: z.number().int(),
  amount_received: z.number().int(),
  payment_method: z.string(),
  metadata: z.record(z.string(), z.string()),
});
type ChargePlan = ReturnType<typeof chargePlan>;

function tagsMatch(actual: Record<string, string>, expected: ReturnType<typeof metadata>) {
  return Object.entries(expected).every(([name, value]) => actual[name] === value);
}

function verifiedCard(agreement: Agreement, expectedSetupIntent: string, evidence: unknown) {
  // Matching the payload is not signature verification. Pass only a trusted
  // Stripe retrieval or verified webhook object and the server-persisted ID.
  const setup = setupEvidence.safeParse(evidence);
  return setup.success && setup.data.id === expectedSetupIntent && setup.data.customer === agreement.customerId
    && tagsMatch(setup.data.metadata, metadata(agreement, 'setup')) ? setup.data.payment_method : null;
}

function chargePlan(agreement: Agreement, method: string, p: 'arrival' | 'checkout', amount: number) {
  const parameters = {
    amount, currency: 'usd', customer: agreement.customerId,
    payment_method: method, off_session: true, confirm: true,
    metadata: metadata(agreement, p),
  } satisfies Stripe.PaymentIntentCreateParams;
  return { parameters, idempotencyKey: operationKey(agreement, p) };
}

export function prepareVisitArrivalPayment(agreement: unknown, expectedSetupIntent: string, evidence: unknown) {
  const consent = visitBillingAgreementSchema.safeParse(agreement);
  if (!consent.success) return null;
  const method = verifiedCard(consent.data, expectedSetupIntent, evidence);
  return method ? chargePlan(consent.data, method, 'arrival', arrivalCents) : null;
}

export function verifyVisitPaymentSuccess(expected: ChargePlan, expectedIntentId: string, evidence: unknown) {
  const result = intentEvidence.safeParse(evidence);
  if (!result.success) return false;
  const actual = result.data;
  const wanted = expected.parameters;
  return actual.id === expectedIntentId && actual.customer === wanted.customer
    && actual.payment_method === wanted.payment_method
    && actual.amount === wanted.amount && actual.amount_received === wanted.amount
    && tagsMatch(actual.metadata, wanted.metadata);
}

export function prepareVisitCheckout(input: {
  agreement: unknown; expectedSetupIntent: string; setupEvidence: unknown;
  expectedArrivalIntent: string; arrivalEvidence: unknown;
  startedAt: string; endedAt: string;
}) {
  const consent = visitBillingAgreementSchema.safeParse(input.agreement);
  if (!consent.success) return { outcome: 'invalid' } as const;
  const method = verifiedCard(consent.data, input.expectedSetupIntent, input.setupEvidence);
  if (!method || !verifyVisitPaymentSuccess(chargePlan(consent.data, method, 'arrival', arrivalCents),
    input.expectedArrivalIntent, input.arrivalEvidence)) return { outcome: 'arrival-not-verified' } as const;
  // The caller is responsible for freezing these server timestamps once.
  if (!z.iso.datetime().safeParse(input.startedAt).success || !z.iso.datetime().safeParse(input.endedAt).success
      || Date.parse(input.startedAt) < Date.parse(consent.data.consentedAt)) return { outcome: 'invalid' } as const;
  const settlement = calculateVisitSettlement(input.startedAt, input.endedAt);
  if (!settlement) return { outcome: 'invalid' } as const;
  if (settlement.laborCents > consent.data.maximumLaborCents) return { outcome: 'needs-consent', settlement } as const;
  if (settlement.finalCents === 0) return { outcome: 'no-balance', settlement } as const;
  return { outcome: 'charge-balance', settlement, charge: chargePlan(consent.data, method, 'checkout', settlement.finalCents) } as const;
}
