import 'server-only';

import { createHash } from 'node:crypto';
import Stripe from 'stripe';
import { z } from 'zod';
import { bookingCardSetupRequired, preparePreBookingTestCard, verifyPreBookingTestCard } from '@/lib/operational-booking-card-gate';
import { operationalTestCheckoutLoopbackOrigin } from '@/lib/operational-test-card-browser-settings';
import type { prepareOperationalBookedStripeTestCheckout } from '@/lib/operational-visit-booked-stripe-test-checkout';
import { operationalVisitCheckoutMetadata, operationalVisitCheckoutScope } from '@/lib/operational-visit-checkout-evidence';
import { verifyTestVisitPaymentIntent } from '@/lib/visit-billing';
import { APPROVED_CLOUD_SUPABASE_URL } from '@/lib/request-only-staging-profile.mjs';
import { stripeTestPreviewOrigin, verifiedTestSetupMethod } from '@/lib/visit-card-setup';
import { visitRequestTestEnabled } from '@/lib/visit-request-test-mode';
import { visitSandboxCheckoutUrl } from '@/lib/visit-sandbox-checkout-url';

type Binding = Parameters<typeof preparePreBookingTestCard>[0];
type Plan = NonNullable<ReturnType<typeof preparePreBookingTestCard>>;

const ids = z.object({ visitId: z.uuid(), userId: z.uuid(), ownerId: z.uuid(),
  customerId: z.string().regex(/^cus_[A-Za-z0-9]+$/) }).strict();
const sessionId = z.string().regex(/^cs_test_[A-Za-z0-9]+$/);
const sessionSchema = z.object({
  id: sessionId, object: z.literal('checkout.session'), livemode: z.literal(false),
  mode: z.literal('setup'), status: z.enum(['open', 'complete', 'expired']),
  payment_status: z.enum(['unpaid', 'no_payment_required']),
  amount_total: z.union([z.null(), z.literal(0)]), payment_intent: z.null(),
  client_reference_id: z.uuid(), customer: z.string(),
  setup_intent: z.string().regex(/^seti_[A-Za-z0-9]+$/).nullable(),
  metadata: z.record(z.string(), z.string()), url: z.string().nullable(),
});

function readSettings() {
  const env = process.env;
  if (!visitRequestTestEnabled() || env.VERCEL_ENV === 'production'
    || !bookingCardSetupRequired(env) || env.CALMER_OPERATIONAL_VISIT_BOOKING_ENABLED !== 'true'
    || env.CALMER_PRE_BOOKING_STRIPE_TEST_ENABLED !== 'true'
    || env.OFFLINE_ASSEMBLY_PROOF !== 'false' || env.VISIT_STRIPE_SANDBOX_MODE === 'approved-test'
    || env.STRIPE_INVOICE_PROVIDER !== 'disabled' || env.TRANSACTIONAL_RESEND_PROVIDER !== 'disabled'
    || env.SKIP_EMAILS !== 'true') return null;
  const origin = operationalTestCheckoutLoopbackOrigin(env.NEXT_PUBLIC_SITE_URL);
  const key = env.VISIT_STRIPE_SANDBOX_SECRET_KEY ?? '';
  const pin = ids.safeParse({
    visitId: env.CALMER_LOCAL_TEST_CARD_EVIDENCE_VISIT_ID, userId: env.CALMER_LOCAL_TEST_CARD_EVIDENCE_USER_ID,
    ownerId: env.CALMER_REQUEST_PILOT_OWNER_ID, customerId: env.CALMER_PRE_BOOKING_STRIPE_TEST_CUSTOMER_ID,
  });
  if (!origin || !/^rk_test_[A-Za-z0-9]+$/.test(key) || !pin.success || pin.data.ownerId === pin.data.userId) return null;
  return { key, origin, pin: pin.data };
}

function hostedSettings() {
  const env = process.env;
  if (env.ENV_TARGET !== 'cloud' || env.VERCEL_ENV !== 'preview'
    || env.NEXT_PUBLIC_SUPABASE_URL !== APPROVED_CLOUD_SUPABASE_URL
    || !bookingCardSetupRequired(env) || env.CALMER_OPERATIONAL_VISIT_BOOKING_ENABLED !== 'true'
    || env.CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_ENABLED !== 'true'
    || env.OFFLINE_ASSEMBLY_PROOF !== 'false' || env.VISIT_STRIPE_SANDBOX_MODE === 'approved-test'
    || env.STRIPE_INVOICE_PROVIDER !== 'disabled' || env.TRANSACTIONAL_RESEND_PROVIDER !== 'disabled'
    || env.SKIP_EMAILS !== 'true') return null;
  const origin = stripeTestPreviewOrigin(env.NEXT_PUBLIC_SITE_URL);
  const host = origin?.slice('https://'.length);
  if (!origin || !host || host === env.VERCEL_PROJECT_PRODUCTION_URL
    || (host !== env.VERCEL_URL && host !== env.VERCEL_BRANCH_URL)) return null;

  const key = env.VISIT_STRIPE_SANDBOX_SECRET_KEY ?? '';
  const pin = ids.safeParse({
    visitId: env.CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_VISIT_ID, userId: env.CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_USER_ID,
    ownerId: env.CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_OWNER_ID, customerId: env.CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_CUSTOMER_ID,
  });
  if (!/^rk_test_[A-Za-z0-9]+$/.test(key) || !pin.success || pin.data.ownerId === pin.data.userId) return null;
  return { key, origin, pin: pin.data };
}

export function hostedStripeTestPreBookingCardSettings() {
  const config = hostedSettings();
  if (!config) return null;
  const { visitId, userId, ownerId } = config.pin;
  return { visitId, userId, ownerId, origin: config.origin };
}

type PreBookingLane = 'local' | 'hosted-preview';

export function localStripeTestPreBookingCardSettings() {
  const config = readSettings();
  if (!config) return null;
  const { visitId, userId, ownerId } = config.pin;
  return { visitId, userId, ownerId };
}

function configuration(binding: Binding, lane: PreBookingLane = 'local') {
  const config = lane === 'hosted-preview' ? hostedSettings() : readSettings();
  if (!config || config.pin.visitId !== binding.visitId || config.pin.userId !== binding.userId) return null;
  const previewDigest = lane === 'hosted-preview'
    ? createHash('sha256').update(config.origin).update(':').update(config.pin.ownerId).digest('hex')
    : undefined;
  const plan = preparePreBookingTestCard(binding, config.pin.customerId, config.origin, previewDigest);
  // Keep the provider/customer mapping stable across start, verification and
  // reservation without exposing customer IDs or the restricted key.
  const digest = createHash('sha256').update(config.key).update(':').update(config.pin.customerId);
  if (previewDigest) digest.update(':hosted-preview:').update(previewDigest);
  const fixtureDigest = digest.digest('hex');
  return plan ? { key: config.key, plan, fixtureDigest, previewDigest } : null;
}

const savedCard = z.object({
  visitId: z.uuid(), userId: z.uuid(), suggestionId: z.uuid(), revision: z.number().int().positive(),
  fixtureDigest: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();
const savedStripeTestCard = z.discriminatedUnion('state', [
  savedCard.extend({ state: z.literal('started'), sessionId }).strict(),
  savedCard.extend({ state: z.literal('verified'), sessionId }).strict(),
]);

export function readSavedOperationalPreBookingStripeTest(binding: Binding, value: unknown, lane?: PreBookingLane) {
  const config = configuration(binding, lane);
  const saved = savedStripeTestCard.safeParse(value);
  if (!config || !saved.success || saved.data.fixtureDigest !== config.fixtureDigest
    || saved.data.visitId !== binding.visitId || saved.data.userId !== binding.userId
    || saved.data.suggestionId !== binding.suggestionId || saved.data.revision !== binding.revision) return null;
  return saved.data;
}

export function stagedOperationalPreBookingStripeTest(binding: Binding, startedSessionId: string, lane?: PreBookingLane) {
  const config = configuration(binding, lane);
  const id = sessionId.safeParse(startedSessionId);
  if (!config || !id.success) return null;
  return { ...binding, fixtureDigest: config.fixtureDigest, state: 'started', sessionId: id.data } as const;
}

export function verifiedOperationalPreBookingStripeTest(
  binding: Binding, savedSessionId: string, result: Awaited<ReturnType<typeof readOperationalPreBookingStripeTest>>, lane?: PreBookingLane,
) {
  const config = configuration(binding, lane);
  const session = sessionId.safeParse(savedSessionId);
  if (!config || !session.success || result.outcome !== 'verified' || result.witness.visitId !== binding.visitId
    || result.witness.userId !== binding.userId || result.witness.suggestionId !== binding.suggestionId
    || result.witness.revision !== binding.revision) return null;
  // Preserve the one opaque Checkout Session reference for this fixture;
  // card/PaymentMethod, SetupIntent and Customer IDs are never stored here.
  return { ...binding, fixtureDigest: config.fixtureDigest, state: 'verified', sessionId: session.data } as const;
}

export const operationalBookedStripeTestCardKey = 'operationalBookedStripeTestCard';
const bookedCardBinding = z.object({
  visitId: z.uuid(), userId: z.uuid(), bookingId: z.uuid(), agreementId: z.uuid(),
  approvalRevision: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  rateVersion: z.string().min(1).max(64),
}).strict();
type BookedCardBinding = z.infer<typeof bookedCardBinding>;
const bookedCard = bookedCardBinding.extend({
  kind: z.literal('booked_stripe_test_setup_v1'), sessionId,
  fixtureDigest: savedCard.shape.fixtureDigest,
}).strict();

const bookingSetupBinding = (value: BookedCardBinding): Binding => ({
  visitId: value.visitId, userId: value.userId, suggestionId: value.bookingId, revision: value.approvalRevision,
});

/** Only a verified and current Stripe-test proposal can supply this. */
export function associateOperationalBookedStripeTestCard(binding: BookedCardBinding, saved: unknown, lane?: PreBookingLane) {
  const scope = bookedCardBinding.safeParse(binding);
  if (!scope.success) return null;
  const proof = readSavedOperationalPreBookingStripeTest(bookingSetupBinding(scope.data), saved, lane);
  return proof?.state === 'verified' ? {
    ...scope.data, kind: 'booked_stripe_test_setup_v1', sessionId: proof.sessionId, fixtureDigest: proof.fixtureDigest,
  } as const : null;
}

/** Server-side only, from the exact accepted visit's saved association. */
function readBookedStripeTestCardAssociation(binding: BookedCardBinding, saved: unknown, lane: PreBookingLane): { sessionId: string } | null {
  const scope = bookedCardBinding.safeParse(binding);
  const proof = bookedCard.safeParse(saved);
  if (!scope.success || !proof.success) return null;
  const config = configuration(bookingSetupBinding(scope.data), lane);
  if (!config || proof.data.fixtureDigest !== config.fixtureDigest || proof.data.visitId !== scope.data.visitId
    || proof.data.userId !== scope.data.userId || proof.data.bookingId !== scope.data.bookingId
    || proof.data.agreementId !== scope.data.agreementId || proof.data.approvalRevision !== scope.data.approvalRevision
    || proof.data.rateVersion !== scope.data.rateVersion) return null;
  return { sessionId: proof.data.sessionId };
}

export function readOperationalBookedStripeTestCard(binding: BookedCardBinding, saved: unknown) {
  return readBookedStripeTestCardAssociation(binding, saved, 'local');
}

export function readHostedPreviewBookedStripeTestCard(binding: BookedCardBinding, saved: unknown) {
  return readBookedStripeTestCardAssociation(binding, saved, 'hosted-preview');
}

function matchingSession(value: unknown, plan: Plan, expectedId?: string) {
  const session = sessionSchema.safeParse(value);
  if (!session.success || (expectedId !== undefined && session.data.id !== expectedId)
    || session.data.client_reference_id !== plan.parameters.client_reference_id
    || session.data.customer !== plan.parameters.customer
    || !Object.entries(plan.parameters.metadata).every(([key, val]) => session.data.metadata[key] === val)) return null;
  return session.data;
}

export function operationalPreBookingStripeTestConfigured(binding: Binding, lane?: PreBookingLane) {
  return configuration(binding, lane) !== null;
}

/** Internal test-only port. Caller must load the current quote and authenticated
 * customer scope on the server. Persist the matching session before returning
 * its temporary Checkout URL; neither card inputs nor redirect data belong here.
 * A repeated start may only resume the already-recorded session. */
export async function startOperationalPreBookingStripeTest(binding: Binding, savedSessionId?: string, lane?: PreBookingLane) {
  const config = configuration(binding, lane);
  const savedId = sessionId.optional().safeParse(savedSessionId);
  if (!config || !savedId.success) return { outcome: 'unavailable' } as const;
  try {
    const stripe = new Stripe(config.key, { timeout: 8_000, maxNetworkRetries: 0 });
    const raw = savedId.data ? await stripe.checkout.sessions.retrieve(savedId.data)
      : await stripe.checkout.sessions.create(config.plan.parameters, { idempotencyKey: config.plan.idempotencyKey });
    const session = matchingSession(raw, config.plan, savedId.data);
    const checkoutUrl = session?.status === 'open' ? visitSandboxCheckoutUrl(session.url) : null;
    return session && checkoutUrl ? { outcome: 'started', sessionId: session.id, checkoutUrl } as const
      : { outcome: 'unverified' } as const;
  } catch {
    return { outcome: 'unverified' } as const;
  }
}

const hostedSetupCard = z.object({
  id: z.string().regex(/^pm_[A-Za-z0-9]+$/), object: z.literal('payment_method'),
  livemode: z.literal(false), type: z.literal('card'), customer: z.string(),
  card: z.object({ exp_month: z.number().int().min(1).max(12), exp_year: z.number().int().min(2000).max(9999) }),
});

async function readCurrentHostedSetupCard(stripe: Stripe, plan: Plan, setupIntentId: string, intent: unknown) {
  const customerId = plan.parameters.customer;
  const method = verifiedTestSetupMethod({ customerId, expectedIntent: setupIntentId, tags: plan.parameters.metadata }, intent);
  if (!method) return false;
  const card = hostedSetupCard.safeParse(await stripe.paymentMethods.retrieve(method));
  if (!card.success || card.data.id !== method || card.data.customer !== customerId) return false;
  const now = new Date();
  return card.data.card.exp_year * 12 + card.data.card.exp_month >= now.getUTCFullYear() * 12 + now.getUTCMonth() + 1;
}

/** Only pass a session ID already saved against this customer's current quote.
 * An open session, expired session, or redirected browser cannot prove setup. */
export async function readOperationalPreBookingStripeTest(binding: Binding, savedSessionId: unknown, lane?: PreBookingLane) {
  const config = configuration(binding, lane);
  const id = sessionId.safeParse(savedSessionId);
  if (!config || !id.success) return { outcome: 'unavailable' } as const;
  try {
    const stripe = new Stripe(config.key, { timeout: 8_000, maxNetworkRetries: 0 });
    const session = matchingSession(await stripe.checkout.sessions.retrieve(id.data), config.plan, id.data);
    if (session?.status === 'open') return { outcome: 'pending' } as const;
    if (session?.status !== 'complete' || session.payment_status !== 'no_payment_required' || !session.setup_intent) {
      return { outcome: 'unverified' } as const;
    }
    const intent = await stripe.setupIntents.retrieve(session.setup_intent);
    if (lane === 'hosted-preview' && !await readCurrentHostedSetupCard(stripe, config.plan, session.setup_intent, intent)) {
      return { outcome: 'unverified' } as const;
    }
    const witness = verifyPreBookingTestCard(binding, {
      customerId: config.plan.parameters.customer, expectedIntent: session.setup_intent,
    }, intent);
    return witness ? { outcome: 'verified', witness } as const : { outcome: 'unverified' } as const;
  } catch {
    return { outcome: 'unverified' } as const;
  }
}


type PreparedCheckout = NonNullable<ReturnType<typeof prepareOperationalBookedStripeTestCheckout>>;
const linkedIntentId = z.string().regex(/^pi_[A-Za-z0-9]+$/);
const testCheckoutAttemptId = z.string().regex(/^[a-f0-9]{64}$/);
const unconfirmedIntent = z.object({
  id: linkedIntentId,
  object: z.literal('payment_intent'),
  livemode: z.literal(false),
  status: z.literal('requires_confirmation'),
  amount: z.number().int().positive(),
  amount_received: z.literal(0),
  currency: z.literal('usd'),
  customer: z.string(),
  payment_method: z.string(),
  metadata: z.record(z.string(), z.string()),
});

function testCheckoutPreparation(prepared: PreparedCheckout, attemptId: string) {
  if (prepared.lane === 'hosted-preview') return null;
  const checkout = operationalVisitCheckoutScope.safeParse(prepared.scope);
  const savedSession = sessionId.safeParse(prepared.sessionId);
  if (!checkout.success || !savedSession.success || !testCheckoutAttemptId.safeParse(attemptId).success) return null;
  const scope = checkout.data;
  if (scope.travelCents + scope.onSiteCents !== scope.totalCents) return null;
  // Never pass the hosted setup lane to a payment SDK entrypoint.
  const config = configuration(bookingSetupBinding(scope), 'local');
  if (!config) return null;
  return {
    config, scope, savedSession: savedSession.data,
    metadata: { ...operationalVisitCheckoutMetadata(scope), visit_checkout_attempt_id: attemptId },
  };
}

async function readBookedTestCardMethod(stripe: Stripe, plan: Plan, savedSession: string) {
  const rawSession = await stripe.checkout.sessions.retrieve(savedSession);
  const session = matchingSession(rawSession, plan, savedSession);
  if (session?.status !== 'complete' || session.payment_status !== 'no_payment_required' || !session.setup_intent) return null;
  const rawSetup = await stripe.setupIntents.retrieve(session.setup_intent);
  return verifiedTestSetupMethod({
    customerId: plan.parameters.customer, expectedIntent: session.setup_intent, tags: plan.parameters.metadata,
  }, rawSetup);
}

/** Read only the one explicitly pinned hosted Stripe test settlement. The
 * prepared scope must come from the server-owned, closed, pinned visit. This
 * port never creates, confirms, retries or exposes a provider reference. */
export async function readHostedPreviewBookedStripeTestPayment(prepared: PreparedCheckout):
  Promise<'verified' | 'unverified' | 'unavailable'> {
  if (process.env.CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_RECEIPT_ENABLED !== 'true'
    || prepared.lane !== 'hosted-preview') return 'unavailable';
  const intentId = linkedIntentId.safeParse(process.env.CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_PAYMENT_INTENT_ID);
  const scope = operationalVisitCheckoutScope.safeParse(prepared.scope);
  const savedSession = sessionId.safeParse(prepared.sessionId);
  if (!intentId.success || !scope.success || !savedSession.success
    || scope.data.travelCents + scope.data.onSiteCents !== scope.data.totalCents) return 'unavailable';
  const config = configuration(bookingSetupBinding(scope.data), 'hosted-preview');
  if (!config?.previewDigest) return 'unavailable';

  try {
    const stripe = new Stripe(config.key, { timeout: 8_000, maxNetworkRetries: 0 });
    const method = await readBookedTestCardMethod(stripe, config.plan, savedSession.data);
    if (!method) return 'unverified';
    const metadata = {
      ...operationalVisitCheckoutMetadata(scope.data),
      visit_payment_purpose: 'operational_hosted_preview_test_checkout',
      visit_setup_preview_binding: config.previewDigest,
    };
    return verifyTestVisitPaymentIntent({
      intentId: intentId.data, customerId: config.plan.parameters.customer,
      paymentMethodId: method, amountCents: scope.data.totalCents, metadata,
    }, await stripe.paymentIntents.retrieve(intentId.data)) ? 'verified' : 'unverified';
  } catch {
    return 'unverified';
  }
}

function matchedUnconfirmedIntent(raw: unknown, expected: {
  customerId: string; paymentMethodId: string; amountCents: number; metadata: Readonly<Record<string, string>>;
}, expectedIntentId?: string) {
  const intent = unconfirmedIntent.safeParse(raw);
  if (!intent.success || (expectedIntentId !== undefined && intent.data.id !== expectedIntentId)
    || intent.data.customer !== expected.customerId || intent.data.payment_method !== expected.paymentMethodId
    || intent.data.amount !== expected.amountCents
    || !Object.entries(expected.metadata).every(([key, value]) =>
      Object.prototype.hasOwnProperty.call(intent.data.metadata, key) && intent.data.metadata[key] === value)) return null;
  return intent.data.id;
}

/**
 * Internal test-only staging port. The caller must first persist its claimed
 * attempt and match exact saved customer consent. Read only the booked setup
 * session, then create one unconfirmed intent. This port has no confirm path.
 */
export async function createOperationalBookedStripeTestIntent(prepared: PreparedCheckout, attemptId: string) {
  if (process.env.CALMER_OPERATIONAL_TEST_STRIPE_INTENT_CREATE_ENABLED !== 'true') return { outcome: 'unavailable' } as const;
  const input = testCheckoutPreparation(prepared, attemptId);
  if (!input) return { outcome: 'unavailable' } as const;
  const { config, scope, savedSession, metadata } = input;

  try {
    const stripe = new Stripe(config.key, { timeout: 8_000, maxNetworkRetries: 0 });
    const method = await readBookedTestCardMethod(stripe, config.plan, savedSession);
    if (!method) return { outcome: 'unverified' } as const;

    const customer = config.plan.parameters.customer;
    const rawIntent = await stripe.paymentIntents.create({
      amount: scope.totalCents, currency: 'usd', customer, payment_method: method,
      payment_method_types: ['card'], confirm: false, metadata,
    }, { idempotencyKey: ['calmer-test', 'operational-checkout', scope.visitId, attemptId].join(':') });
    const intentId = matchedUnconfirmedIntent(rawIntent, {
      customerId: customer, paymentMethodId: method, amountCents: scope.totalCents, metadata,
    });
    return intentId ? { outcome: 'intent_prepared', intentId } as const : { outcome: 'unverified' } as const;
  } catch {
    return { outcome: 'unverified' } as const;
  }
}

/** Recover an existing unconfirmed test intent only after the caller verifies a saved unlinked claim. */
export async function findOperationalBookedStripeTestIntent(prepared: PreparedCheckout, attemptId: string) {
  if (process.env.CALMER_OPERATIONAL_TEST_STRIPE_INTENT_LINK_RECOVERY_ENABLED !== 'true'
    || process.env.CALMER_OPERATIONAL_TEST_STRIPE_INTENT_CREATE_ENABLED !== 'true') return { outcome: 'unavailable' } as const;
  const input = testCheckoutPreparation(prepared, attemptId);
  if (!input) return { outcome: 'unavailable' } as const;
  const { config, scope, savedSession, metadata } = input;

  try {
    const stripe = new Stripe(config.key, { timeout: 8_000, maxNetworkRetries: 0 });
    const method = await readBookedTestCardMethod(stripe, config.plan, savedSession);
    if (!method) return { outcome: 'unverified' } as const;

    const customerId = config.plan.parameters.customer;
    const limit = 20;
    const list = await stripe.paymentIntents.list({
      customer: customerId, created: { gte: Math.floor(scope.endedAtMs / 1_000) }, limit,
    });
    if (list?.object !== 'list' || list.has_more !== false || !Array.isArray(list.data) || list.data.length > limit) {
      return { outcome: 'unverified' } as const;
    }
    // Count by attempt before detailed validation: a conflicting entry is
    // ambiguous, not an excuse to select whichever entry happens to verify.
    const candidates = list.data.filter(intent => intent?.metadata?.visit_checkout_attempt_id === attemptId);
    if (candidates.length !== 1) return { outcome: 'unverified' } as const;

    const expected = { customerId, paymentMethodId: method, amountCents: scope.totalCents, metadata };
    const candidateId = matchedUnconfirmedIntent(candidates[0], expected);
    if (!candidateId) return { outcome: 'unverified' } as const;
    const fresh = await stripe.paymentIntents.retrieve(candidateId);
    const intentId = matchedUnconfirmedIntent(fresh, expected, candidateId);
    return intentId ? { outcome: 'intent_prepared', intentId } as const : { outcome: 'unverified' } as const;
  } catch {
    return { outcome: 'unverified' } as const;
  }
}

function testCheckoutConfirmationPreparation(prepared: PreparedCheckout, attemptId: string, intentId: string) {
  if (process.env.CALMER_OPERATIONAL_TEST_STRIPE_INTENT_CONFIRM_ENABLED !== 'true'
    || process.env.CALMER_OPERATIONAL_TEST_STRIPE_INTENT_CREATE_ENABLED !== 'true'
    || !linkedIntentId.safeParse(intentId).success) return null;
  return testCheckoutPreparation(prepared, attemptId);
}

async function readExactBookedTestIntent(
  stripe: Stripe,
  input: NonNullable<ReturnType<typeof testCheckoutPreparation>>,
  intentId: string,
) {
  const method = await readBookedTestCardMethod(stripe, input.config.plan, input.savedSession);
  if (!method) return null;
  const expected = { intentId, customerId: input.config.plan.parameters.customer, paymentMethodId: method,
    amountCents: input.scope.totalCents, metadata: input.metadata };
  return { expected, current: await stripe.paymentIntents.retrieve(intentId) };
}

/** Read-only recovery for a previously claimed confirmation, using only saved server linkage.
 * An exact succeeded Stripe test intent is the only positive result; never perform a mutation here. */
export async function reconcileOperationalBookedStripeTestIntent(
  prepared: PreparedCheckout, attemptId: string, intentId: string,
) {
  const input = testCheckoutConfirmationPreparation(prepared, attemptId, intentId);
  if (!input) return { outcome: 'unavailable' } as const;

  try {
    const stripe = new Stripe(input.config.key, { timeout: 8_000, maxNetworkRetries: 0 });
    const evidence = await readExactBookedTestIntent(stripe, input, intentId);
    return evidence && verifyTestVisitPaymentIntent(evidence.expected, evidence.current)
      ? { outcome: 'test_payment_verified' } as const : { outcome: 'unverified' } as const;
  } catch {
    return { outcome: 'unverified' } as const;
  }
}

/**
 * Internal test-only confirmation port. Only pass server-read linkage after
 * claiming the durable confirmation transition and rechecking saved consent.
 * An exact succeeded result is read-only; uncertain evidence is not retried.
 */
export async function confirmOperationalBookedStripeTestIntent(prepared: PreparedCheckout, attemptId: string, intentId: string) {
  const input = testCheckoutConfirmationPreparation(prepared, attemptId, intentId);
  if (!input) return { outcome: 'unavailable' } as const;

  try {
    const stripe = new Stripe(input.config.key, { timeout: 8_000, maxNetworkRetries: 0 });
    const evidence = await readExactBookedTestIntent(stripe, input, intentId);
    if (!evidence) return { outcome: 'unverified' } as const;
    const { expected, current } = evidence;
    if (verifyTestVisitPaymentIntent(expected, current)) return { outcome: 'test_payment_verified' } as const;
    if (!matchedUnconfirmedIntent(current, expected, intentId)) return { outcome: 'unverified' } as const;
    const confirmed = await stripe.paymentIntents.confirm(intentId, { off_session: true }, {
      idempotencyKey: ['calmer-test', 'operational-checkout-confirm', input.scope.visitId, attemptId].join(':'),
    });
    return verifyTestVisitPaymentIntent(expected, confirmed)
      ? { outcome: 'test_payment_verified' } as const : { outcome: 'unverified' } as const;
  } catch {
    return { outcome: 'unverified' } as const;
  }
}
