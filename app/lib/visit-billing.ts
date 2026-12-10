import 'server-only';
import type Stripe from 'stripe';
import { z } from 'zod';
import { calculateCalmerLaborCents, CALMER_RATES } from '@/lib/calmer-public';
import { calculateVisitSettlement } from '@/lib/visit-workflow';
import { visitBillingAuthorization, visitBillingTermsVersion } from '@/lib/visit-billing-consent';
import { prepareLoopbackCardSetup, verifiedTestSetupMethod } from '@/lib/visit-card-setup';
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
  return prepareLoopbackCardSetup({
    visitId: agreement.data.visitId, customerId: agreement.data.customerId, siteUrl,
    tags: metadata(agreement.data, 'setup'), idempotencyKey: operationKey(agreement.data, 'setup'),
  });
}

const intentEvidence = z.object({
  id: z.string().regex(/^pi_[A-Za-z0-9]+$/),
  object: z.literal('payment_intent'),
  livemode: z.literal(false),
  status: z.literal('succeeded'),
  customer: z.string().regex(/^cus_[A-Za-z0-9]+$/),
  currency: z.literal('usd'),
  amount: z.number().int(),
  amount_received: z.number().int(),
  payment_method: z.string().regex(/^pm_[A-Za-z0-9]+$/),
  metadata: z.record(z.string(), z.string()),
});
type ChargePlan = ReturnType<typeof chargePlan>;

function verifiedCard(agreement: Agreement, expectedSetupIntent: string, evidence: unknown) {
  // Matching the payload is not signature verification. Pass only a trusted
  // Stripe retrieval or verified webhook object and the server-persisted ID.
  return verifiedTestSetupMethod({
    customerId: agreement.customerId, expectedIntent: expectedSetupIntent, tags: metadata(agreement, 'setup'),
  }, evidence);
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

// Shape and binding check only: the caller must load expected values from
// server-owned state and supply a trusted response, never a browser payload.
export function verifyTestVisitPaymentIntent(expected: {
  intentId: string;
  customerId: string;
  paymentMethodId: string;
  amountCents: number;
  metadata: Readonly<Record<string, string>>;
}, evidence: unknown): boolean {
  if (!Number.isSafeInteger(expected.amountCents) || expected.amountCents <= 0) return false;
  const result = intentEvidence.safeParse(evidence);
  if (!result.success) return false;
  const actual = result.data;
  return actual.id === expected.intentId && actual.customer === expected.customerId
    && actual.payment_method === expected.paymentMethodId
    && actual.amount === expected.amountCents && actual.amount_received === expected.amountCents
    && Object.entries(expected.metadata).every(([name, value]) =>
      Object.prototype.hasOwnProperty.call(actual.metadata, name) && actual.metadata[name] === value);
}

export function verifyVisitPaymentSuccess(expected: ChargePlan, expectedIntentId: string, evidence: unknown) {
  const wanted = expected.parameters;
  return verifyTestVisitPaymentIntent({
    intentId: expectedIntentId, customerId: wanted.customer, paymentMethodId: wanted.payment_method,
    amountCents: wanted.amount, metadata: wanted.metadata,
  }, evidence);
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
