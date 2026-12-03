import 'server-only';

import { z } from 'zod';
import { getSupabaseAdmin } from '@/lib/supabase';
import { withTimeout, TIMEOUT_LIMITS } from '@/lib/api-timeout';
import { prepareVisitArrivalPayment, prepareVisitCardSetup } from '@/lib/visit-billing';
import type { TestVisitConsent } from '@/lib/visit-billing-consent';
import { visitBillingConsentTestEnabled } from '@/lib/visit-request-test-mode';

// The existing ledger allowlists providers. Keep the fake operation inside
// the Stripe family but unreachable by legacy invoice operation keys and types.
const provider = 'stripe';
const operation = 'visit_card_setup_test';
const resultMetadata = { simulated: true, mode: 'setup', amount_cents: 0, currency: 'usd' } as const;
const resultSchema = z.object({
  simulated: z.literal(true), mode: z.literal('setup'), amount_cents: z.literal(0), currency: z.literal('usd'),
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
  if (!prepareVisitArrivalPayment(agreement, intentId, evidence)) return null;
  return { idempotencyKey: setup.idempotencyKey, intentId, requestMetadata };
}

const setupRow = z.object({
  provider: z.literal(provider), operation_type: z.literal(operation), idempotency_key: z.string(),
  status: z.literal('succeeded'), provider_reference: z.string(),
  request_metadata: z.object({ visit_id: z.string(), agreement_id: z.string(), approval_revision: z.number() }).strict(),
  response_metadata: resultSchema,
});

function matchesFixture(value: unknown, fixture: NonNullable<ReturnType<typeof buildFixture>>) {
  const row = setupRow.safeParse(value);
  return row.success && row.data.idempotency_key === fixture.idempotencyKey
    && row.data.provider_reference === fixture.intentId
    && row.data.request_metadata.visit_id === fixture.requestMetadata.visit_id
    && row.data.request_metadata.agreement_id === fixture.requestMetadata.agreement_id
    && row.data.request_metadata.approval_revision === fixture.requestMetadata.approval_revision;
}

async function readFixture(fixture: NonNullable<ReturnType<typeof buildFixture>>) {
  const stored = await withTimeout(Promise.resolve(getSupabaseAdmin().from('provider_operations')
    .select('provider,operation_type,idempotency_key,status,provider_reference,request_metadata,response_metadata')
    .eq('provider', provider).eq('operation_type', operation).eq('idempotency_key', fixture.idempotencyKey).maybeSingle()),
  TIMEOUT_LIMITS.DATABASE, 'Read simulated visit setup');
  if (stored.error) throw new Error('The simulated card setup could not be checked.');
  return matchesFixture(stored.data, fixture);
}

/** No Stripe client, payment details or provider call. Only the strictly local owner test may use this. */
export async function recordFakeVisitCardSetup(visitId: string, consent: TestVisitConsent) {
  if (!visitBillingConsentTestEnabled()) return false;
  const fixture = buildFixture(visitId, consent);
  if (!fixture) return false;
  const recorded = await withTimeout(Promise.resolve(getSupabaseAdmin().rpc('upsert_provider_operation', {
    target_provider: provider, target_operation_type: operation, target_idempotency_key: fixture.idempotencyKey,
    target_status: 'succeeded', target_provider_reference: fixture.intentId,
    target_request_metadata: fixture.requestMetadata, target_response_metadata: resultMetadata,
  })), TIMEOUT_LIMITS.DATABASE, 'Record simulated visit setup');
  // Two operator taps may race on the old RPC's first insert. The unique key
  // permits one write; only matching durable evidence may satisfy the loser.
  if (recorded.error?.code === '23505') return readFixture(fixture);
  if (recorded.error) throw new Error('The simulated card setup could not be recorded.');
  return matchesFixture(recorded.data, fixture);
}

export async function hasFakeVisitCardSetup(visitId: string, consent: TestVisitConsent) {
  if (!visitBillingConsentTestEnabled()) return false;
  const fixture = buildFixture(visitId, consent);
  return fixture ? readFixture(fixture) : false;
}
