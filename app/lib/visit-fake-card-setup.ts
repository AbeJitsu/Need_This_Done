import 'server-only';

import { z } from 'zod';
import { getSupabaseAdmin } from '@/lib/supabase';
import { withTimeout, TIMEOUT_LIMITS } from '@/lib/api-timeout';
import { prepareVisitArrivalPayment, prepareVisitCardSetup, prepareVisitCheckout, verifyVisitPaymentSuccess } from '@/lib/visit-billing';
import type { TestVisitConsent } from '@/lib/visit-billing-consent';
import { visitBillingConsentTestEnabled } from '@/lib/visit-request-test-mode';

// The existing ledger allowlists providers. Keep the fake operation inside
// the Stripe family but unreachable by legacy invoice operation keys and types.
const provider = 'stripe';
const setupOperation = 'visit_card_setup_test';
const arrivalOperation = 'visit_arrival_charge_test';
const checkoutOperation = 'visit_checkout_charge_test';
const resultSchema = z.object({
  simulated: z.literal(true), mode: z.enum(['setup', 'payment']), amount_cents: z.number().int().nonnegative(), currency: z.literal('usd'),
}).strict();

function buildFixture(visitId: string, consent: TestVisitConsent) {
  const customerId = 'cus_Fake' + consent.userId.replace(/-/g, '');
  const agreement = {
    visitId, customerId, agreementId: consent.agreementId, termsVersion: consent.termsVersion,
    consentedAt: consent.consentedAt, authorization: consent.authorization, maximumLaborCents: consent.maximumLaborCents,
  };
  const setup = prepareVisitCardSetup(agreement, process.env.NEXT_PUBLIC_SITE_URL ?? '');
  if (!setup || setup.parameters.mode !== 'setup') return null;
  const suffix = consent.agreementId.replace(/-/g, '');
  const intentId = 'seti_Fake' + suffix;
  const requestMetadata = {
    visit_id: visitId, agreement_id: consent.agreementId, approval_revision: consent.approvalRevision,
  };
  const evidence = {
    id: intentId, object: 'setup_intent', livemode: false, status: 'succeeded',
    customer: customerId, payment_method: 'pm_Fake' + suffix, usage: 'off_session',
    metadata: setup.parameters.metadata,
  };
  const arrival = prepareVisitArrivalPayment(agreement, intentId, evidence);
  if (!arrival) return null;
  const arrivalId = 'pi_FakeArrival' + visitId.replace(/-/g, '');
  const arrivalEvidence = {
    id: arrivalId, object: 'payment_intent', livemode: false, status: 'succeeded',
    amount: arrival.parameters.amount, amount_received: arrival.parameters.amount, currency: 'usd',
    customer: customerId, payment_method: evidence.payment_method, metadata: arrival.parameters.metadata,
  };
  if (!verifyVisitPaymentSuccess(arrival, arrivalId, arrivalEvidence)) return null;
  return {
    agreement, setupEvidence: evidence, arrivalEvidence,
    setup: {
      operation: setupOperation, idempotencyKey: setup.idempotencyKey, intentId, requestMetadata,
      responseMetadata: { simulated: true, mode: 'setup', amount_cents: 0, currency: 'usd' },
    },
    arrival: {
      operation: arrivalOperation, idempotencyKey: arrival.idempotencyKey, intentId: arrivalId, requestMetadata,
      responseMetadata: { simulated: true, mode: 'payment', amount_cents: arrival.parameters.amount, currency: 'usd' },
    },
  } as const;
}

const requestSchema = z.object({
  visit_id: z.string(), agreement_id: z.string(), approval_revision: z.number(),
  billing_started_at: z.string().optional(), billing_ended_at: z.string().optional(),
}).strict();

const operationRow = z.object({
  provider: z.literal(provider), operation_type: z.enum([setupOperation, arrivalOperation, checkoutOperation]), idempotency_key: z.string(),
  status: z.literal('succeeded'), provider_reference: z.string(),
  request_metadata: requestSchema,
  response_metadata: resultSchema,
});

type Fixture = {
  operation: typeof setupOperation | typeof arrivalOperation | typeof checkoutOperation;
  idempotencyKey: string;
  intentId: string;
  requestMetadata: z.infer<typeof requestSchema>;
  responseMetadata: { simulated: true; mode: 'setup' | 'payment'; amount_cents: number; currency: 'usd' };
};

function matchesFixture(value: unknown, fixture: Fixture) {
  const row = operationRow.safeParse(value);
  return row.success && row.data.operation_type === fixture.operation && row.data.idempotency_key === fixture.idempotencyKey
    && row.data.response_metadata.mode === fixture.responseMetadata.mode
    && row.data.response_metadata.amount_cents === fixture.responseMetadata.amount_cents
    && row.data.provider_reference === fixture.intentId
    && row.data.request_metadata.visit_id === fixture.requestMetadata.visit_id
    && row.data.request_metadata.agreement_id === fixture.requestMetadata.agreement_id
    && row.data.request_metadata.approval_revision === fixture.requestMetadata.approval_revision
    && row.data.request_metadata.billing_started_at === fixture.requestMetadata.billing_started_at
    && row.data.request_metadata.billing_ended_at === fixture.requestMetadata.billing_ended_at;
}

async function readFixture(fixture: Fixture) {
  const stored = await withTimeout(Promise.resolve(getSupabaseAdmin().from('provider_operations')
    .select('provider,operation_type,idempotency_key,status,provider_reference,request_metadata,response_metadata')
    .eq('provider', provider).eq('operation_type', fixture.operation).eq('idempotency_key', fixture.idempotencyKey).maybeSingle()),
  TIMEOUT_LIMITS.DATABASE, 'Read simulated visit payment record');
  if (stored.error) throw new Error('The simulated payment record could not be checked.');
  return matchesFixture(stored.data, fixture);
}

async function recordFixture(fixture: Fixture) {
  const recorded = await withTimeout(Promise.resolve(getSupabaseAdmin().rpc('upsert_provider_operation', {
    target_provider: provider, target_operation_type: fixture.operation, target_idempotency_key: fixture.idempotencyKey,
    target_status: 'succeeded', target_provider_reference: fixture.intentId,
    target_request_metadata: fixture.requestMetadata, target_response_metadata: fixture.responseMetadata,
  })), TIMEOUT_LIMITS.DATABASE, 'Record simulated visit payment operation');
  // Two operator taps may race on the old RPC's first insert. The unique key
  // permits one write; only matching durable evidence may satisfy the loser.
  if (recorded.error?.code === '23505') return readFixture(fixture);
  if (recorded.error) throw new Error('The simulated payment operation could not be recorded.');
  return matchesFixture(recorded.data, fixture);
}

/** No Stripe client, card details or provider call. Test-only ledger writes. */
export async function recordFakeVisitCardSetup(visitId: string, consent: TestVisitConsent) {
  if (!visitBillingConsentTestEnabled()) return false;
  const fixture = buildFixture(visitId, consent);
  return fixture ? recordFixture(fixture.setup) : false;
}

export async function hasFakeVisitCardSetup(visitId: string, consent: TestVisitConsent) {
  if (!visitBillingConsentTestEnabled()) return false;
  const fixture = buildFixture(visitId, consent);
  return fixture ? readFixture(fixture.setup) : false;
}

export async function recordFakeVisitArrival(visitId: string, consent: TestVisitConsent) {
  if (!visitBillingConsentTestEnabled()) return false;
  const fixture = buildFixture(visitId, consent);
  if (!fixture || !await readFixture(fixture.setup)) return false;
  return recordFixture(fixture.arrival);
}


export async function recordFakeVisitCheckout(visitId: string, consent: TestVisitConsent, startedAt: string, endedAt: string) {
  if (!visitBillingConsentTestEnabled()) return { outcome: 'unverified' } as const;
  const fixture = buildFixture(visitId, consent);
  if (!fixture || !await readFixture(fixture.setup) || !await readFixture(fixture.arrival)) {
    return { outcome: 'unverified' } as const;
  }
  const plan = prepareVisitCheckout({
    agreement: fixture.agreement, expectedSetupIntent: fixture.setup.intentId, setupEvidence: fixture.setupEvidence,
    expectedArrivalIntent: fixture.arrival.intentId, arrivalEvidence: fixture.arrivalEvidence, startedAt, endedAt,
  });
  if (plan.outcome !== 'charge-balance') return plan;
  const charge = plan.charge.parameters;
  const intentId = 'pi_FakeCheckout' + visitId.replace(/-/g, '');
  if (!verifyVisitPaymentSuccess(plan.charge, intentId, {
    id: intentId, object: 'payment_intent', livemode: false, status: 'succeeded', currency: 'usd',
    amount: charge.amount, amount_received: charge.amount, customer: charge.customer,
    payment_method: charge.payment_method, metadata: charge.metadata,
  }) || !await recordFixture({
    operation: checkoutOperation, idempotencyKey: plan.charge.idempotencyKey, intentId,
    requestMetadata: { ...fixture.arrival.requestMetadata, billing_started_at: startedAt, billing_ended_at: endedAt },
    responseMetadata: { simulated: true, mode: 'payment', amount_cents: charge.amount, currency: 'usd' },
  })) return { outcome: 'unverified' } as const;
  return { outcome: 'paid', settlement: plan.settlement } as const;
}
