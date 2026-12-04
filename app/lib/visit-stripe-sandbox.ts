import 'server-only';

import { createHash } from 'node:crypto';
import Stripe from 'stripe';
import { z } from 'zod';
import { withTimeout, TIMEOUT_LIMITS } from '@/lib/api-timeout';
import { visitSandboxCheckoutUrl } from '@/lib/visit-sandbox-checkout-url';
import { getSupabaseAdmin } from '@/lib/supabase';
import { prepareVisitArrivalPayment, prepareVisitCardSetup, prepareVisitCheckout, verifyVisitPaymentSuccess, visitBillingAgreementSchema } from '@/lib/visit-billing';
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
    return arrival ? { sessionId: session.id, setupIntentId: session.setup_intent, arrival, intent } : null;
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
async function readPinnedSettlementSetup(agreement: unknown) {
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
  return setup ? { context, setup } : null;
}

export async function prepareRecordedVisitSandboxArrival(agreement: unknown) {
  const pinned = await readPinnedSettlementSetup(agreement);
  return pinned ? sandboxArrivalPlan(pinned) : null;
}

function sandboxArrivalPlan({ context, setup }: NonNullable<Awaited<ReturnType<typeof readPinnedSettlementSetup>>>) {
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
  return reserveSandboxSettlement(plan, 'arrival');
}

async function reserveSandboxSettlement(plan: SettlementPlan, phase: SettlementPhase) {
  const result = await withTimeout(Promise.resolve(getSupabaseAdmin().from('provider_operations').insert({
    provider: 'stripe',
    operation_type: settlementTypes[phase],
    idempotency_key: plan.idempotencyKey,
    status: 'pending',
    provider_reference: null,
    request_metadata: settlementRequest(plan),
  })), TIMEOUT_LIMITS.DATABASE, 'Reserve sandbox ' + phase + ' operation');
  if (result.error?.code === '23505') return { outcome: 'reconcile' } as const;
  if (result.error) throw new Error('Sandbox ' + phase + ' reservation could not be recorded.');
  return { outcome: 'reserved', plan } as const;
}

type ArrivalPlan = NonNullable<Awaited<ReturnType<typeof prepareRecordedVisitSandboxArrival>>>;
type CheckoutPlan = Extract<ReturnType<typeof prepareVisitCheckout>, { outcome: 'charge-balance' }>['charge'];
type SettlementPlan = ArrivalPlan | CheckoutPlan;
const settlementTypes = { arrival: 'visit_arrival_charge_sandbox', checkout: 'visit_checkout_charge_sandbox' } as const;
type SettlementPhase = keyof typeof settlementTypes;
const paymentId = z.string().regex(/^pi_[A-Za-z0-9]+$/);

function settlementRequest(plan: SettlementPlan) {
  const { metadata, amount, currency } = plan.parameters;
  return {
    visit_id: metadata.visit_id, agreement_id: metadata.visit_agreement_id, amount_cents: amount, currency,
    sandbox: true, payment_plan_sha256: createHash('sha256').update(JSON.stringify(plan.parameters)).digest('hex'),
  };
}

function settlementRow(plan: SettlementPlan) {
  const expected = settlementRequest(plan);
  return z.object({
    status: z.enum(['pending', 'succeeded']),
    provider_reference: paymentId.nullable(),
    request_metadata: z.object({
      visit_id: z.literal(expected.visit_id), agreement_id: z.literal(expected.agreement_id),
      amount_cents: z.literal(expected.amount_cents), currency: z.literal(expected.currency),
      sandbox: z.literal(true), payment_plan_sha256: z.literal(expected.payment_plan_sha256),
    }).strict(),
  });
}

async function readSettlementReference(plan: SettlementPlan, phase: SettlementPhase) {
  const result = await withTimeout(Promise.resolve(getSupabaseAdmin().from('provider_operations')
    .select('status,provider_reference,request_metadata').eq('provider', 'stripe')
    .eq('operation_type', settlementTypes[phase]).eq('idempotency_key', plan.idempotencyKey).maybeSingle()),
  TIMEOUT_LIMITS.DATABASE, 'Read sandbox ' + phase + ' reference');
  if (result.error) throw new Error('Sandbox ' + phase + ' evidence could not be read.');
  const row = settlementRow(plan).safeParse(result.data);
  return row.success ? row.data : null;
}

async function updatePendingSettlement(plan: SettlementPlan, phase: SettlementPhase, reference: string | null, next: {
  provider_reference: string; status?: 'succeeded'; completed_at?: string;
}) {
  let update = getSupabaseAdmin().from('provider_operations').update({ ...next, updated_at: new Date().toISOString() })
    .eq('provider', 'stripe').eq('operation_type', settlementTypes[phase]).eq('idempotency_key', plan.idempotencyKey)
    .eq('status', 'pending').contains('request_metadata', settlementRequest(plan));
  update = reference === null ? update.is('provider_reference', null) : update.eq('provider_reference', reference);
  const changed = await withTimeout(Promise.resolve(update.select('provider_reference').maybeSingle()),
    TIMEOUT_LIMITS.DATABASE, 'Commit sandbox ' + phase + ' evidence');
  if (changed.error) throw new Error('Sandbox ' + phase + ' evidence could not be recorded.');
  return changed.data?.provider_reference === next.provider_reference;
}

async function recordSettlementSuccess(plan: SettlementPlan, phase: SettlementPhase, reference: string, result: unknown) {
  if (!verifyVisitPaymentSuccess(plan, reference, result)) return false;
  if (await updatePendingSettlement(plan, phase, reference, {
    status: 'succeeded', provider_reference: reference, completed_at: new Date().toISOString(),
  })) return true;
  const row = await readSettlementReference(plan, phase);
  return row?.status === 'succeeded' && row.provider_reference === reference;
}

function createdSettlementReference(value: unknown, plan: SettlementPlan, phase: SettlementPhase) {
  const { amount, currency, customer, payment_method, metadata } = plan.parameters;
  const result = z.object({
    id: paymentId, object: z.literal('payment_intent'), livemode: z.literal(false),
    status: z.literal('requires_confirmation'), amount: z.literal(amount), currency: z.literal(currency),
    customer: z.literal(customer), payment_method: z.literal(payment_method), amount_received: z.literal(0),
    metadata: z.object({
      visit_id: z.literal(metadata.visit_id), visit_agreement_id: z.literal(metadata.visit_agreement_id),
      visit_payment_purpose: z.literal(phase),
    }),
  }).safeParse(value);
  return result.success ? result.data.id : null;
}

type ArrivalOutcome = 'not-ready' | 'reconcile' | 'succeeded';

/**
 * Sandbox infrastructure only: no route calls this. Any future caller must
 * own the operator lifecycle claim and re-read it before confirming. A second
 * call can retrieve only a previously recorded intent; it cannot charge again.
 * A pending row without a reference, or an unconfirmed referenced intent, is
 * intentionally held rather than recreated/reconfirmed automatically.
 */
export async function settleRecordedVisitSandboxArrival(
  agreement: unknown, stillAuthorized: () => Promise<boolean>,
): Promise<ArrivalOutcome> {
  if (process.env.VISIT_STRIPE_SANDBOX_ARRIVAL_EXECUTION !== 'approved-test') return 'not-ready';
  if (!await stillAuthorized()) return 'not-ready';
  const plan = await prepareRecordedVisitSandboxArrival(agreement);
  return plan ? executeSandboxSettlement(plan, 'arrival', stillAuthorized) : 'not-ready';
}

async function executeSandboxSettlement(
  plan: SettlementPlan, phase: SettlementPhase, stillAuthorized: () => Promise<boolean>,
): Promise<ArrivalOutcome> {
  const stripe = sandboxStripe();
  if (!stripe) return 'not-ready';

  try {
    const reserved = await reserveSandboxSettlement(plan, phase);
    if (reserved.outcome === 'reconcile') {
      const row = await readSettlementReference(plan, phase);
      if (!row?.provider_reference) return 'reconcile';
      const intent = await stripe.paymentIntents.retrieve(row.provider_reference);
      if (!await stillAuthorized()) return 'reconcile';
      return await recordSettlementSuccess(plan, phase, row.provider_reference, intent) ? 'succeeded' : 'reconcile';
    }
    if (!await stillAuthorized()) return 'reconcile';
    const { amount, currency, customer, payment_method, metadata } = plan.parameters;
    const created = await stripe.paymentIntents.create(
      { amount, currency, customer, payment_method, metadata, payment_method_types: ['card'], confirm: false },
      { idempotencyKey: plan.idempotencyKey + ':create' });
    const reference = createdSettlementReference(created, plan, phase);
    if (!reference || !await updatePendingSettlement(plan, phase, null, { provider_reference: reference })) return 'reconcile';
    if (!await stillAuthorized()) return 'reconcile';
    const confirmed = await stripe.paymentIntents.confirm(reference, { off_session: true },
      { idempotencyKey: plan.idempotencyKey + ':confirm' });
    return await recordSettlementSuccess(plan, phase, reference, confirmed) ? 'succeeded' : 'reconcile';
  } catch {
    // Never include provider exception contents or tell the caller to charge
    // again. The ledger, not the error, controls what can be recovered.
    return 'reconcile';
  }
}

/**
 * Reuse exact verified arrival and frozen owner timestamps for test checkout.
 * A route must own and validate that frozen lifecycle claim before invoking.
 * A zero balance never makes any checkout reservation or charge.
 */
export async function settleRecordedVisitSandboxCheckout(
  input: { agreement: unknown; startedAt: string; endedAt: string },
  stillAuthorized: () => Promise<boolean>,
) {
  if (process.env.VISIT_STRIPE_SANDBOX_CHECKOUT_EXECUTION !== 'approved-test'
    || !await stillAuthorized()) return { outcome: 'not-ready' } as const;
  const pinned = await readPinnedSettlementSetup(input.agreement);
  if (!pinned) return { outcome: 'not-ready' } as const;
  const arrival = await readSettlementReference(sandboxArrivalPlan(pinned), 'arrival');
  if (arrival?.status !== 'succeeded' || !arrival.provider_reference) return { outcome: 'not-ready' } as const;
  const stripe = sandboxStripe();
  if (!stripe) return { outcome: 'not-ready' } as const;

  try {
    const plan = prepareVisitCheckout({
      ...input, agreement: pinned.context.agreement,
      expectedSetupIntent: pinned.setup.setupIntentId, setupEvidence: pinned.setup.intent,
      expectedArrivalIntent: arrival.provider_reference,
      arrivalEvidence: await stripe.paymentIntents.retrieve(arrival.provider_reference),
    });
    if (plan.outcome === 'arrival-not-verified' || plan.outcome === 'invalid') return { outcome: 'not-ready' } as const;
    if (!await stillAuthorized()) return { outcome: 'reconcile' } as const;
    if (plan.outcome !== 'charge-balance') return plan;
    const outcome = await executeSandboxSettlement({
      ...plan.charge, idempotencyKey: 'visit-billing:sandbox:' + pinned.context.agreement.visitId + ':checkout',
    }, 'checkout', stillAuthorized);
    return outcome === 'succeeded' ? { outcome, settlement: plan.settlement } as const : { outcome };
  } catch {
    return { outcome: 'reconcile' } as const;
  }
}
