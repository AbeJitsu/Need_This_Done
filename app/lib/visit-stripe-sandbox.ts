import 'server-only';

import { createHash } from 'node:crypto';
import Stripe from 'stripe';
import { z } from 'zod';
import { withTimeout, TIMEOUT_LIMITS } from '@/lib/api-timeout';
import { visitSandboxCheckoutUrl } from '@/lib/visit-sandbox-checkout-url';
import { getSupabaseAdmin } from '@/lib/supabase';
import { prepareVisitArrivalPayment, prepareVisitCardSetup, visitBillingAgreementSchema } from '@/lib/visit-billing';
import { visitRequestTestEnabled } from '@/lib/visit-request-test-mode';

// Provision a distinct sandbox secret only for an independently approved,
// disposable setup run. Never enable this adapter for hosted requests.
function sandboxKey() {
  if (!visitRequestTestEnabled()
    || process.env.VISIT_STRIPE_SANDBOX_MODE !== 'approved-test'
    || process.env.OFFLINE_ASSEMBLY_PROOF !== 'false'
    || process.env.STRIPE_INVOICE_PROVIDER !== 'disabled'
    || !['disabled', 'fake'].includes(process.env.TRANSACTIONAL_RESEND_PROVIDER ?? '')
    || process.env.SKIP_EMAILS !== 'true') return null;
  const key = process.env.VISIT_STRIPE_SANDBOX_SECRET_KEY ?? '';
  if (!/^(?:rk|sk)_test_[A-Za-z0-9]+$/.test(key)) return null;
  return key;
}

export function visitStripeSandboxEnabled() {
  return sandboxKey() !== null;
}

function sandboxStripe() {
  const key = sandboxKey();
  return key ? new Stripe(key, { timeout: 8_000, maxNetworkRetries: 0 }) : null;
}

const sessionId = z.string().regex(/^cs_test_[A-Za-z0-9]+$/);
const setupId = z.string().regex(/^seti_[A-Za-z0-9]+$/);
const sessionSchema = z.object({
  id: sessionId, object: z.literal('checkout.session'), mode: z.literal('setup'),
  livemode: z.literal(false), status: z.enum(['open', 'complete', 'expired']),
  payment_status: z.enum(['unpaid', 'no_payment_required']),
  // Setup mode may represent the absence of an amount with null or zero.
  amount_total: z.union([z.null(), z.literal(0)]), payment_intent: z.null(),
  customer: z.string(), client_reference_id: z.string(), metadata: z.record(z.string(), z.string()),
  setup_intent: setupId.nullable(), url: z.string().nullable(),
});

type SetupPlan = NonNullable<ReturnType<typeof prepareVisitCardSetup>>;

function verifySession(value: unknown, plan: SetupPlan, expectedId?: string) {
  const result = sessionSchema.safeParse(value);
  if (!result.success) return null;
  const session = result.data;
  const expected = plan.parameters;
  return (expectedId === undefined || session.id === expectedId) && session.customer === expected.customer
    && session.client_reference_id === expected.client_reference_id
    && Object.entries(expected.metadata ?? {}).every(([key, val]) => session.metadata[key] === val)
    ? session : null;
}


export async function createVisitSandboxSetup(agreement: unknown) {
  const plan = prepareVisitCardSetup(agreement, process.env.NEXT_PUBLIC_SITE_URL ?? '');
  if (!plan) return null;
  const stripe = sandboxStripe();
  if (!stripe) return null;
  try {
    const result = await stripe.checkout.sessions.create(plan.parameters, { idempotencyKey: plan.idempotencyKey.replace('visit-billing:test:', 'visit-billing:sandbox:') });
    const session = verifySession(result, plan);
    const url = session?.status === 'open' ? visitSandboxCheckoutUrl(session.url) : null;
    return session && url ? { sessionId: session.id, checkoutUrl: url } : null;
  } catch {
    // A retry must use the same saved agreement and logical key. Do not
    // expose a raw provider error, which may include request details.
    throw new Error('Sandbox card setup could not be started.');
  }
}

async function readVisitSandboxSetupPlan(agreement: unknown, expectedSessionId: string, expectedSetupIntentId?: string) {
  if (!sessionId.safeParse(expectedSessionId).success) return null;
  const plan = prepareVisitCardSetup(agreement, process.env.NEXT_PUBLIC_SITE_URL ?? '');
  if (!plan) return null;
  const stripe = sandboxStripe();
  if (!stripe) return null;
  try {
    const session = verifySession(await stripe.checkout.sessions.retrieve(expectedSessionId), plan, expectedSessionId);
    if (!session || session.status !== 'complete' || session.payment_status !== 'no_payment_required' || !session.setup_intent) return null;
    if (expectedSetupIntentId !== undefined && session.setup_intent !== expectedSetupIntentId) return null;
    const intent = await stripe.setupIntents.retrieve(session.setup_intent);
    const arrival = prepareVisitArrivalPayment(agreement, session.setup_intent, intent);
    return arrival ? { sessionId: session.id, setupIntentId: session.setup_intent, arrival } : null;
  } catch {
    throw new Error('Sandbox card setup could not be verified.');
  }
}

/** Supply only a session ID already recorded for the authenticated agreement. */
export async function verifyVisitSandboxSetup(agreement: unknown, expectedSessionId: string) {
  const setup = await readVisitSandboxSetupPlan(agreement, expectedSessionId);
  return setup ? { sessionId: setup.sessionId, setupIntentId: setup.setupIntentId } : null;
}

const ledgerFields = 'operation_type,status,provider_reference,request_metadata,response_metadata';
const phaseDetails = {
  session: { operation_type: 'visit_card_setup_sandbox_session', status: 'accepted', reference: sessionId },
  verified: { operation_type: 'visit_card_setup_sandbox_verified', status: 'succeeded', reference: setupId },
} as const;
type Phase = keyof typeof phaseDetails;

function ledgerContext(input: unknown) {
  if (!sandboxKey()) return null;
  const agreement = visitBillingAgreementSchema.safeParse(input);
  if (!agreement.success || !prepareVisitCardSetup(agreement.data, process.env.NEXT_PUBLIC_SITE_URL ?? '')) return null;
  const { visitId, agreementId } = agreement.data;
  // Hash the validated server snapshot so a retry can't substitute a
  // different customer or consent under the same visit and agreement IDs.
  const digest = createHash('sha256').update(JSON.stringify(agreement.data)).digest('hex');
  return { agreement: agreement.data, request: { visit_id: visitId, agreement_id: agreementId, agreement_sha256: digest } };
}

type LedgerContext = NonNullable<ReturnType<typeof ledgerContext>>;
type Evidence = { mode: 'setup'; sandbox: true; amount_cents: 0; session_id: string };

function operationKey(context: LedgerContext, phase: Phase) {
  return 'visit-billing:sandbox:' + context.agreement.visitId + ':setup:' + context.agreement.agreementId + ':' + phase;
}

async function readOperation(context: LedgerContext, phase: Phase) {
  const result = await withTimeout(Promise.resolve(getSupabaseAdmin().from('provider_operations')
    .select(ledgerFields).eq('provider', 'stripe').eq('idempotency_key', operationKey(context, phase)).maybeSingle()),
  TIMEOUT_LIMITS.DATABASE, 'Read sandbox visit setup record');
  if (result.error) throw new Error('Sandbox setup evidence could not be checked.');
  if (!result.data) return null;
  const expected = phaseDetails[phase];
  const row = z.object({
    operation_type: z.literal(expected.operation_type), status: z.literal(expected.status),
    provider_reference: expected.reference,
    request_metadata: z.object({ visit_id: z.literal(context.request.visit_id), agreement_id: z.literal(context.request.agreement_id), agreement_sha256: z.literal(context.request.agreement_sha256) }).strict(),
    response_metadata: z.object({ mode: z.literal('setup'), sandbox: z.literal(true), amount_cents: z.literal(0), session_id: sessionId }).strict(),
  }).safeParse(result.data);
  if (!row.success || (phase === 'session' && row.data.provider_reference !== row.data.response_metadata.session_id)) {
    throw new Error('Stored sandbox setup evidence did not match the visit.');
  }
  return row.data;
}

async function recordOperation(context: LedgerContext, phase: Phase, reference: string, session: string) {
  const responseMetadata: Evidence = { mode: 'setup', sandbox: true, amount_cents: 0, session_id: session };
  // The generic upsert can replace responses. These two evidence records are
  // insert-only: a racing or retried write may only reuse the identical row.
  const result = await withTimeout(Promise.resolve(getSupabaseAdmin().from('provider_operations').insert({
    provider: 'stripe',
    operation_type: phaseDetails[phase].operation_type,
    idempotency_key: operationKey(context, phase),
    status: phaseDetails[phase].status,
    provider_reference: reference,
    request_metadata: context.request,
    response_metadata: responseMetadata,
    completed_at: phase === 'verified' ? new Date().toISOString() : null,
  })), TIMEOUT_LIMITS.DATABASE, 'Record sandbox visit setup evidence');
  if (!result.error) return;
  if (result.error.code === '23505') {
    const existing = await readOperation(context, phase);
    if (existing?.provider_reference === reference && existing.response_metadata.session_id === session) return;
  }
  throw new Error('Sandbox setup evidence could not be recorded.');
}

/**
 * Caller must supply the current server-owned agreement after customer
 * ownership checks. The redirect is never stored or returned before the
 * setup session reference is durable.
 */
export async function startRecordedVisitSandboxSetup(agreement: unknown) {
  const context = ledgerContext(agreement);
  if (!context) return null;
  const previous = await readOperation(context, 'session');
  if (previous) {
    const stripe = sandboxStripe();
    const plan = prepareVisitCardSetup(context.agreement, process.env.NEXT_PUBLIC_SITE_URL ?? '');
    if (!stripe || !plan) return null;
    try {
      const known = verifySession(await stripe.checkout.sessions.retrieve(previous.provider_reference), plan, previous.provider_reference);
      return known?.status === 'open' ? visitSandboxCheckoutUrl(known.url) : null;
    } catch {
      throw new Error('Sandbox card setup could not be reopened.');
    }
  }
  const started = await createVisitSandboxSetup(context.agreement);
  if (!started) return null;
  await recordOperation(context, 'session', started.sessionId, started.sessionId);
  return started.checkoutUrl;
}

/** This never accepts a provider object ID or a success signal from the browser. */
export async function verifyRecordedVisitSandboxSetup(agreement: unknown) {
  const context = ledgerContext(agreement);
  if (!context) return false;
  const previous = await readOperation(context, 'session');
  if (!previous) return false;
  const confirmed = await readOperation(context, 'verified');
  if (confirmed) return confirmed.response_metadata.session_id === previous.provider_reference;
  const result = await verifyVisitSandboxSetup(context.agreement, previous.provider_reference);
  if (!result) return false;
  await recordOperation(context, 'verified', result.setupIntentId, result.sessionId);
  return true;
}

/**
 * Internal, read-only settlement preparation. The caller must load and
 * authorize the current accepted agreement. Never return this plan to a client.
 * No route calls this helper; it cannot create an intent or start the timer.
 */
export async function prepareRecordedVisitSandboxArrival(agreement: unknown) {
  if (process.env.VISIT_STRIPE_SANDBOX_SETTLEMENT_MODE !== 'approved-test'
    || process.env.SKIP_CACHE !== 'true') return null;
  const context = ledgerContext(agreement);
  if (!context || context.agreement.visitId !== process.env.VISIT_STRIPE_SANDBOX_VISIT_ID
    || context.agreement.agreementId !== process.env.VISIT_STRIPE_SANDBOX_AGREEMENT_ID
    || context.agreement.customerId !== process.env.VISIT_STRIPE_SANDBOX_CUSTOMER_ID) return null;

  const session = await readOperation(context, 'session');
  if (!session) return null;
  const verified = await readOperation(context, 'verified');
  if (verified?.response_metadata.session_id !== session.provider_reference) return null;
  const setup = await readVisitSandboxSetupPlan(context.agreement, session.provider_reference, verified.provider_reference);
  if (!setup) return null;
  return {
    ...setup.arrival,
    // Keep one arrival key per visit, independent of a fresh agreement,
    // and separate from the local fake and historical invoice namespaces.
    idempotencyKey: 'visit-billing:sandbox:' + context.agreement.visitId + ':arrival',
  };
}

/**
 * Reserve exactly one arrival attempt. Only the insert winner gets a plan;
 * even a matching duplicate must reconcile instead of trying to charge.
 * Currently has no caller and never submits a Stripe payment.
 */
export async function reserveRecordedVisitSandboxArrival(agreement: unknown) {
  const plan = await prepareRecordedVisitSandboxArrival(agreement);
  if (!plan) return { outcome: 'not-ready' } as const;
  const { metadata, amount, currency } = plan.parameters;
  const result = await withTimeout(Promise.resolve(getSupabaseAdmin().from('provider_operations').insert({
    provider: 'stripe',
    operation_type: 'visit_arrival_charge_sandbox',
    idempotency_key: plan.idempotencyKey,
    status: 'pending',
    provider_reference: null,
    request_metadata: {
      visit_id: metadata.visit_id,
      agreement_id: metadata.visit_agreement_id,
      amount_cents: amount,
      currency,
      sandbox: true,
      // Fingerprint the complete request without storing the card or customer.
      payment_plan_sha256: createHash('sha256').update(JSON.stringify(plan.parameters)).digest('hex'),
    },
  })), TIMEOUT_LIMITS.DATABASE, 'Reserve sandbox arrival operation');
  if (result.error?.code === '23505') return { outcome: 'reconcile' } as const;
  if (result.error) throw new Error('Sandbox arrival reservation could not be recorded.');
  return { outcome: 'reserved', plan } as const;
}
