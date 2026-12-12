import 'server-only';

import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import Stripe from 'stripe';
import { z } from 'zod';
import { TIMEOUT_LIMITS } from '@/lib/api-timeout';
import { loadOrdinaryStripeCustomerLink } from '@/lib/ordinary-booking-stripe-customer-link-loader';
import { readOrdinaryStripeTestCardSetupSettings } from '@/lib/ordinary-stripe-test-card-setup-settings';
import { ordinaryBookingHoldEvidence, ordinaryBookingHoldRequestKey, readExactOrdinaryBookingHoldClaim, planOrdinaryBookingHoldCheckout,
  readOrdinaryTestHoldCaptureDispatch, stageOrdinaryTestHoldCapture, type OrdinaryTestHoldCaptureDispatch,
  stageOrdinaryTestHoldReplacement, ordinaryTestHoldReplacementRequestKey, planOrdinaryTestHoldReplacementProgress, readOrdinaryTestHoldReplacement, ordinaryTestHoldTipChoice, ordinaryTestHoldTipBase } from '@/lib/ordinary-visit-booking-hold';
import { isVerifiedAttachedSetupCard } from '@/lib/visit-card-setup';
import { stripeTestHoldIssuerVerificationResult, stripeTestTipIssuerVerificationResult } from '@/lib/visit-payment-review';
import { visitReceiptPath } from '@/lib/visit-receipt-link';
import { previewVisitTip } from '@/lib/visit-feedback';
import { visitBookingHoldPolicy as policy } from '@/lib/visit-pricing';

const intentId = z.string().regex(/^pi_[A-Za-z0-9]{1,120}$/);
const maxClaimAge = 20 * 60 * 60 * 1000;
const seconds = z.number().int().positive().max(Math.floor(Number.MAX_SAFE_INTEGER / 1000));
const charge = z.object({
  object: z.literal('charge'), livemode: z.literal(false), payment_intent: intentId,
  payment_method: z.string(), amount: z.literal(policy.amountCents), currency: z.literal(policy.currency),
  captured: z.literal(false), amount_captured: z.literal(0),
  payment_method_details: z.object({ type: z.literal('card'), card: z.object({ capture_before: seconds }) }),
});
const result = z.object({
  id: intentId, object: z.literal('payment_intent'), livemode: z.literal(false),
  amount: z.literal(policy.amountCents), amount_received: z.literal(0), currency: z.literal(policy.currency),
  capture_method: z.literal('manual'), confirmation_method: z.literal('automatic'),
  customer: z.string(), payment_method: z.string(), payment_method_types: z.tuple([z.literal('card')]),
  status: ordinaryBookingHoldEvidence.shape.status, amount_capturable: z.number().int().nonnegative(),
  cancellation_reason: z.string().min(1).nullable(), canceled_at: seconds.nullable(),
  metadata: z.record(z.string(), z.string()), latest_charge: z.unknown(),
});
type Input = { origin: string; ownerId: string; currentBooking: unknown; savedConsent: unknown; savedAttempt: unknown };
type Scope = NonNullable<ReturnType<typeof scope>>;

function settings() {
  const setup = readOrdinaryStripeTestCardSetupSettings();
  const key = z.string().regex(/^rk_test_[A-Za-z0-9]+$/).safeParse(process.env.CALMER_ORDINARY_STRIPE_TEST_BOOKING_HOLD_SECRET_KEY);
  if (!setup || !key.success || process.env.CALMER_ORDINARY_STRIPE_TEST_BOOKING_HOLD_ENABLED !== 'true') return null;
  return { origin: setup.origin, ownerId: setup.ownerId, stripeAccountId: setup.stripeAccountId, key: key.data };
}
export function ordinaryStripeTestBookingHoldEnabled(origin: string) {
  return settings()?.origin === origin;
}

function scope(input: Input, now: number, phase: 'booking' | 'checkout' = 'booking') {
  const config = settings();
  const saved = readExactOrdinaryBookingHoldClaim(input.currentBooking, input.savedConsent, input.savedAttempt, now, phase);
  if (!saved || !config || input.origin !== config.origin || input.ownerId !== config.ownerId
    || saved.booking.userId.toLowerCase() === config.ownerId || saved.booking.card.mode !== 'test'
    || saved.booking.card.stripeAccountId !== config.stripeAccountId) return null;
  return { ...saved, config, metadata: {
    calmer_purpose: 'ordinary_booking_hold_test_v1', calmer_hold_digest: saved.digest,
    calmer_hold_generation: String(saved.attempt.generation),
  } };
}

function evidence(raw: unknown, expected: Scope, now: number) {
  const parsed = result.safeParse(raw);
  if (!parsed.success) return null;
  const found = parsed.data;
  const { card } = expected.booking;
  if ((expected.attempt.intentId && found.id !== expected.attempt.intentId) || found.customer !== card.stripeCustomerId
    || found.payment_method !== card.paymentMethodId || !isDeepStrictEqual(found.metadata, expected.metadata)
    || found.status === 'succeeded' || found.amount_capturable !== (found.status === 'requires_capture' ? policy.amountCents : 0)) return null;
  let captureBeforeMs: number | null = null;
  if (found.status === 'requires_capture') {
    const last = charge.safeParse(found.latest_charge);
    if (!last.success || last.data.payment_intent !== found.id || last.data.payment_method !== card.paymentMethodId
      || found.canceled_at !== null || found.cancellation_reason !== null) return null;
    captureBeforeMs = last.data.payment_method_details.card.capture_before * 1000;
  }
  const safe = ordinaryBookingHoldEvidence.safeParse({
    bindingDigest: expected.digest, generation: expected.attempt.generation, intentId: found.id,
    card, readAtMs: now, captureMethod: 'manual', amountCents: found.amount, currency: found.currency,
    status: found.status, captureBeforeMs, amountCapturable: found.amount_capturable, amountReceived: found.amount_received,
    cancellationReason: found.cancellation_reason, canceledAtMs: found.canceled_at === null ? null : found.canceled_at * 1000,
  });
  return safe.success ? safe.data : null;
}
const stripeClient = (config: Scope['config']) => new Stripe(config.key, { timeout: TIMEOUT_LIMITS.EXTERNAL_API, maxNetworkRetries: 0 });

/** Test preview only. Caller must verify the quote/card setup and win a
 * durable, one-time dispatch claim in canDispatch. Never capture or retry.
 */
export async function startOrdinaryStripeTestBookingHold(input: Input, canDispatch: () => Promise<boolean>) {
  const target = scope(input, Date.now());
  if (!target || target.attempt.intentId !== null || target.attempt.captureBeforeMs !== null) return null;
  const { config, attempt, booking, digest, metadata } = target;
  const fresh = () => Date.now() < attempt.claimedAtMs + maxClaimAge && isDeepStrictEqual(scope(input, Date.now()), target);
  if (!fresh()) return null;
  const { stripeCustomerId, paymentMethodId } = booking.card;
  const stripeAccount = config.stripeAccountId;
  try {
    const link = await loadOrdinaryStripeCustomerLink({ userId: booking.userId, stripeAccountId: stripeAccount, mode: 'test' }, 'ordinary-test-preview');
    if (link?.customerId !== stripeCustomerId || !fresh()) return null;
    const stripe = stripeClient(config);
    const method = await stripe.customers.retrievePaymentMethod(stripeCustomerId, paymentMethodId, { stripeAccount });
    if (!isVerifiedAttachedSetupCard({ customerId: stripeCustomerId, methodId: paymentMethodId, mode: 'test' }, method, Date.now())
      || !fresh() || !await canDispatch() || !fresh()) return null;
    const returnUrl = new URL('/my-visits', config.origin);
    returnUrl.searchParams.set('visit', booking.visitId);
    const raw = await stripe.paymentIntents.create({
      amount: policy.amountCents, currency: policy.currency, capture_method: 'manual', confirmation_method: 'automatic',
      customer: stripeCustomerId, payment_method: paymentMethodId, payment_method_types: ['card'],
      confirm: true, metadata, expand: ['latest_charge'],
      ...(attempt.generation === 1 ? { use_stripe_sdk: true, return_url: returnUrl.href } : { off_session: true }),
    }, { stripeAccount, idempotencyKey: ordinaryBookingHoldRequestKey(digest, attempt.generation) });
    return fresh() ? evidence(raw, target, Date.now()) : null;
  } catch { return null; }
}

/** A fresh read of the linked hold. Returns no client secrets or raw Stripe data. */
export async function readOrdinaryStripeTestBookingHold(input: Input) {
  const target = scope(input, Date.now());
  if (!target?.attempt.intentId) return null;
  try {
    const raw = await stripeClient(target.config).paymentIntents.retrieve(target.attempt.intentId, { expand: ['latest_charge'] },
      { stripeAccount: target.config.stripeAccountId });
    return isDeepStrictEqual(scope(input, Date.now()), target) ? evidence(raw, target, Date.now()) : null;
  } catch { return null; }
}

/** Reconcile an interrupted test hold after the caller verifies the saved
 * dispatch marker. The original claim is never replayed or changed here. */
export async function recoverOrdinaryStripeTestBookingHold(input: Input) {
  const now = Date.now();
  const target = scope(input, now);
  if (!target || target.attempt.intentId !== null || target.attempt.captureBeforeMs !== null) return null;
  const { stripeAccountId: stripeAccount, stripeCustomerId } = target.booking.card;
  const created = { gte: Math.floor(target.attempt.claimedAtMs / 1000),
    lte: Math.floor(Math.min(now, target.attempt.claimedAtMs + maxClaimAge) / 1000) };
  const fresh = () => isDeepStrictEqual(scope(input, Date.now()), target);
  try {
    const link = await loadOrdinaryStripeCustomerLink({ userId: target.booking.userId, stripeAccountId: stripeAccount, mode: 'test' },
      'ordinary-test-preview');
    if (link?.customerId !== stripeCustomerId || !fresh()) return null;
    const stripe = stripeClient(target.config);
    const selected = await findExactlyOneTestIntent(stripe, target, created, target.metadata);
    if (!selected || !fresh()) return null;
    const raw = await stripe.paymentIntents.retrieve(selected.id, { expand: ['latest_charge'] }, { stripeAccount });
    if (!fresh() || raw.id !== selected.id || raw.created !== selected.created) return null;
    return evidence(raw, target, Date.now());
  } catch { return null; }
}

/** Never create an authorization here or expose secrets through status reads. */
export async function readOrdinaryStripeTestBookingHoldIssuerHandoff(input: Input, revision: number) {
  const key = process.env.CALMER_ORDINARY_STRIPE_TEST_BOOKING_HOLD_PUBLISHABLE_KEY;
  const target = scope(input, Date.now());
  if (!key || !/^pk_test_[A-Za-z0-9]+$/.test(key) || !target?.attempt.intentId) return null;
  try {
    const raw = await stripeClient(target.config).paymentIntents.retrieve(target.attempt.intentId,
      { stripeAccount: target.config.stripeAccountId });
    if (!isDeepStrictEqual(scope(input, Date.now()), target)
      || process.env.CALMER_ORDINARY_STRIPE_TEST_BOOKING_HOLD_PUBLISHABLE_KEY !== key
      || evidence(raw, target, Date.now())?.status !== 'requires_action'
      || raw.next_action?.type !== 'use_stripe_sdk'
      || !raw.client_secret?.startsWith(target.attempt.intentId + '_secret_')) return null;
    const handoff = stripeTestHoldIssuerVerificationResult.safeParse({
      outcome: 'verify_test_hold_with_bank', revision, amountCents: policy.amountCents,
      account: target.config.stripeAccountId, publishableKey: key, clientSecret: raw.client_secret,
    });
    return handoff.success ? handoff.data : null;
  } catch { return null; }
}


const capturedCharge = charge.omit({ payment_method_details: true }).extend({
  amount: z.number().int().positive().max(policy.amountCents), captured: z.literal(true),
  amount_captured: z.number().int().positive().max(policy.amountCents), refunded: z.literal(false), amount_refunded: z.literal(0),
});
const capturedIntent = result.extend({ amount: z.number().int().positive().max(policy.amountCents),
  amount_received: z.number().int().positive().max(policy.amountCents), status: z.literal('succeeded'),
  amount_capturable: z.literal(0), latest_charge: capturedCharge });

function verifiedCapture(raw: unknown, target: Scope, totalCents: number) {
  const parsed = capturedIntent.safeParse(raw);
  if (!parsed.success) return null;
  const found = parsed.data;
  const { card } = target.booking;
  const paid = found.latest_charge;
  // Check what was actually received, not just the amount on the original hold.
  if (found.id !== target.attempt.intentId || found.customer !== card.stripeCustomerId || found.payment_method !== card.paymentMethodId
    || !isDeepStrictEqual(found.metadata, target.metadata) || found.canceled_at !== null || found.cancellation_reason !== null
    || (found.amount !== policy.amountCents && found.amount !== totalCents) || found.amount_received !== totalCents
    || paid.payment_intent !== found.id || paid.payment_method !== card.paymentMethodId || paid.amount_captured !== totalCents
    || (paid.amount !== policy.amountCents && paid.amount !== totalCents)) return null;
  return { outcome: 'test_hold_capture_verified', totalCents, releasedRemainderCents: policy.amountCents - totalCents } as const;
}

type Checkout = Parameters<typeof planOrdinaryBookingHoldCheckout>[0]['checkout'];
type CaptureBinding = Extract<ReturnType<typeof planOrdinaryBookingHoldCheckout>, { outcome: 'capture_existing_hold' }>;
const captureEnabled = () => process.env.CALMER_ORDINARY_STRIPE_TEST_BOOKING_HOLD_CAPTURE_ENABLED === 'true';
export const ordinaryStripeTestBookingHoldCaptureEnabled = (origin: string) =>
  captureEnabled() && ordinaryStripeTestBookingHoldEnabled(origin);

/** Not called by a route. Checkout must independently load the frozen approval
 * and atomically claim this exact dispatch. Only a separate provider read
 * verifies capture. Never fall back to a new charge after an uncertain result. */
export async function captureOrdinaryStripeTestBookingHold(input: Input, checkout: Checkout,
  canDispatch: (plan: CaptureBinding, record: OrdinaryTestHoldCaptureDispatch) => Promise<boolean>) {
  if (!captureEnabled()) return null;
  const target = scope(input, Date.now(), 'checkout');
  if (!target?.attempt.intentId) return null;
  const stripeAccount = target.config.stripeAccountId;
  const stripe = stripeClient(target.config);
  const id = target.attempt.intentId;
  const retrieve = () => stripe.paymentIntents.retrieve(id, { expand: ['latest_charge'] }, { stripeAccount });
  const fresh = () => captureEnabled() && isDeepStrictEqual(scope(input, Date.now(), 'checkout'), target);
  try {
    const raw = await retrieve();
    if (!fresh()) return null;
    const verifiedAt = Date.now();
    const plan = planOrdinaryBookingHoldCheckout({ ...input, checkout,
      providerHold: evidence(raw, target, verifiedAt), now: verifiedAt });
    if (plan.outcome !== 'capture_existing_hold') return null;
    const dispatch = stageOrdinaryTestHoldCapture({ ...input, checkout, now: Date.now() });
    if (!dispatch || !await canDispatch(plan, dispatch)
      || !fresh() || Date.now() >= Math.min(plan.deadlineMs, verifiedAt + 60_000)) return null;
    const idempotencyKey = ordinaryBookingHoldRequestKey(target.digest, target.attempt.generation) + ':final-capture';
    await stripe.paymentIntents.capture(id, { amount_to_capture: plan.totalCents, final_capture: true }, { stripeAccount, idempotencyKey });
    const confirmed = await retrieve();
    return fresh() ? verifiedCapture(confirmed, target, plan.totalCents) : null;
  } catch {
    return null;
  }
}


/** Recover an uncertain capture without issuing another request to capture or
 * setting up another charge. The receipt must supply the saved dispatch and
 * the independently recomputed, already-approved frozen checkout. */
export async function readOrdinaryStripeTestBookingHoldCapture(input: Input, checkout: Checkout, storedDispatch: unknown) {
  if (!captureEnabled()) return null;
  const now = Date.now();
  const target = scope(input, now, 'checkout');
  const old = readOrdinaryTestHoldCaptureDispatch({ ...input, checkout, now }, storedDispatch);
  if (!target?.attempt.intentId || !old) return null;
  try {
    const raw = await stripeClient(target.config).paymentIntents.retrieve(old.intentId,
      { expand: ['latest_charge'] }, { stripeAccount: target.config.stripeAccountId });
    const readAt = Date.now();
    if (!captureEnabled() || !isDeepStrictEqual(scope(input, readAt, 'checkout'), target)
      || !isDeepStrictEqual(readOrdinaryTestHoldCaptureDispatch({ ...input, checkout, now: readAt }, storedDispatch), old)) return null;
    return verifiedCapture(raw, target, old.basis.totalCents);
  } catch { return null; }
}


const replacementEnabled = () => process.env.CALMER_ORDINARY_STRIPE_TEST_BOOKING_HOLD_REPLACEMENT_ENABLED === 'true';
export const ordinaryStripeTestBookingHoldReplacementEnabled = (origin: string) =>
  replacementEnabled() && ordinaryStripeTestBookingHoldEnabled(origin);
type ReplacementDispatch = NonNullable<ReturnType<typeof stageOrdinaryTestHoldReplacement>>;
const uncapturedReplacementCharge = charge.extend({ amount: z.number().int().min(policy.amountCents + 1) });
const uncapturedReplacementIntent = result.extend({
  amount: uncapturedReplacementCharge.shape.amount, status: z.literal('requires_capture'),
  canceled_at: z.null(), cancellation_reason: z.null(), latest_charge: uncapturedReplacementCharge,
});

function replacementMetadata(dispatch: ReplacementDispatch) {
  return { calmer_purpose: 'ordinary_booking_hold_replacement_test_v1',
    calmer_hold_replacement_key: ordinaryTestHoldReplacementRequestKey(dispatch) };
}

function normalizeReplacement(raw: unknown, expectedId: string, target: Scope, dispatch: ReplacementDispatch, now: number) {
  const parsed = uncapturedReplacementIntent.safeParse(raw);
  if (!parsed.success) return null;
  const found = parsed.data;
  const { card } = target.booking;
  const total = dispatch.basis.totalCents;
  if (found.id !== expectedId || found.id === dispatch.intentId || found.customer !== card.stripeCustomerId
    || found.payment_method !== card.paymentMethodId || found.amount !== total || found.amount_capturable !== total
    || !isDeepStrictEqual(found.metadata, replacementMetadata(dispatch))
    || found.latest_charge.payment_intent !== found.id || found.latest_charge.payment_method !== card.paymentMethodId
    || found.latest_charge.amount !== total) return null;
  return { intentId: found.id, requestKey: found.metadata.calmer_hold_replacement_key, card, readAtMs: now,
    status: found.status, captureMethod: found.capture_method, currency: found.currency, amountCents: found.amount,
    amountCapturable: found.amount_capturable, amountReceived: found.amount_received,
    captureBeforeMs: found.latest_charge.payment_method_details.card.capture_before * 1000 };
}

/** Test preview only. Creates one full replacement authorization after the
 * receipt wins a durable dispatch. Never cancels, captures, or retries. An
 * ambiguous reply leaves the original hold alone for read-only recovery. */
export async function startOrdinaryStripeTestBookingHoldReplacement(input: Input, checkout: Checkout,
  canDispatch: (dispatch: ReplacementDispatch) => Promise<boolean>) {
  if (!replacementEnabled() || checkout.settlementState !== 'none') return null;
  const target = scope(input, Date.now(), 'checkout');
  if (!target?.attempt.intentId) return null;
  const stripe = stripeClient(target.config);
  const { stripeCustomerId, paymentMethodId, stripeAccountId: stripeAccount } = target.booking.card;
  const retrieve = (id: string) => stripe.paymentIntents.retrieve(id, { expand: ['latest_charge'] }, { stripeAccount });
  const fresh = () => replacementEnabled() && isDeepStrictEqual(scope(input, Date.now(), 'checkout'), target);
  try {
    const link = await loadOrdinaryStripeCustomerLink({ userId: target.booking.userId, stripeAccountId: stripeAccount, mode: 'test' },
      'ordinary-test-preview');
    if (!fresh() || link?.customerId !== stripeCustomerId) return null;
    const method = await stripe.customers.retrievePaymentMethod(stripeCustomerId, paymentMethodId, { stripeAccount });
    if (!fresh() || !isVerifiedAttachedSetupCard({ customerId: stripeCustomerId, methodId: paymentMethodId, mode: 'test' }, method, Date.now())) return null;
    const original = await retrieve(target.attempt.intentId);
    if (!fresh()) return null;
    const now = Date.now();
    const providerHold = evidence(original, target, now);
    const dispatch = stageOrdinaryTestHoldReplacement({ ...input, checkout, providerHold, now });
    if (!dispatch || !await canDispatch(dispatch) || !fresh()
      || Date.now() >= Math.min(dispatch.deadlineMs, dispatch.dispatchedAtMs + 60_000)) return null;
    const returnUrl = new URL('/my-visits', target.config.origin);
    returnUrl.searchParams.set('receipt', target.booking.visitId);
    const attempted = await stripe.paymentIntents.create({
      amount: dispatch.basis.totalCents, currency: policy.currency, capture_method: 'manual', confirmation_method: 'automatic',
      customer: stripeCustomerId, payment_method: paymentMethodId, payment_method_types: ['card'],
      confirm: true, use_stripe_sdk: true, return_url: returnUrl.href, metadata: replacementMetadata(dispatch),
    }, { stripeAccount, idempotencyKey: ordinaryTestHoldReplacementRequestKey(dispatch) });
    if (!fresh() || attempted.livemode !== false || !intentId.safeParse(attempted.id).success || attempted.id === dispatch.intentId) return null;
    const raw = await retrieve(attempted.id);
    if (!fresh()) return null;
    const readAt = Date.now();
    const providerReplacement = normalizeReplacement(raw, attempted.id, target, dispatch, readAt);
    const advanced = planOrdinaryTestHoldReplacementProgress({ ...input, now: readAt, checkout: { ...checkout, settlementState: 'started' },
      storedDispatch: dispatch, providerHold: null, providerReplacement });
    // This private record still has to be saved and read back, never returned to the browser.
    return advanced.outcome === 'record_replacement' ? advanced.next : null;
  } catch { return null; }
}


const replacementLookupLimit = 20;
const boundedReplacementList = z.object({
  object: z.literal('list'), has_more: z.literal(false), data: z.array(z.unknown()).max(replacementLookupLimit),
});
const replacementLookupTag = z.object({ metadata: z.record(z.string(), z.string()) });
const replacementLookupCandidate = z.object({ id: intentId, created: seconds, livemode: z.literal(false) });

async function findExactlyOneTestIntent(stripe: Stripe, target: Scope, created: { gte: number; lte: number }, tags: Record<string, string>) {
  const options = { stripeAccount: target.config.stripeAccountId };
  const listing = boundedReplacementList.safeParse(await stripe.paymentIntents.list({
    customer: target.booking.card.stripeCustomerId, created, limit: replacementLookupLimit,
  }, options));
  if (!listing.success) return null;
  const matches = listing.data.data.filter(item => {
    const parsed = replacementLookupTag.safeParse(item);
    return parsed.success && Object.entries(tags).every(([name, value]) => parsed.data.metadata[name] === value);
  });
  const candidate = matches.length === 1 ? replacementLookupCandidate.safeParse(matches[0]) : null;
  return candidate?.success && candidate.data.created >= created.gte && candidate.data.created <= created.lte ? candidate.data : null;
}

/** Read only, scoped to the saved dispatch and exact linked test customer.
 * One unambiguous candidate must pass a fresh separate server read. */
export async function recoverOrdinaryStripeTestBookingHoldReplacement(input: Input, checkout: Checkout, storedDispatch: unknown) {
  if (!replacementEnabled()) return null;
  const now = Date.now();
  const exact = readOrdinaryTestHoldReplacement({ ...input, checkout, now }, storedDispatch);
  const target = scope(input, now, 'checkout');
  if (!exact || !target || exact.dispatch.replacementIntentId) return null;
  const { dispatch } = exact;
  const { stripeAccountId: stripeAccount, stripeCustomerId } = target.booking.card;
  const stripe = stripeClient(target.config);
  const fresh = () => replacementEnabled() && isDeepStrictEqual(scope(input, Date.now(), 'checkout'), target);
  const created = { gte: Math.floor(dispatch.dispatchedAtMs / 1000),
    lte: Math.floor(Math.min(dispatch.deadlineMs, dispatch.dispatchedAtMs + 60_000) / 1000) };
  const metadata = replacementMetadata(dispatch);
  try {
    const link = await loadOrdinaryStripeCustomerLink({ userId: target.booking.userId, stripeAccountId: stripeAccount, mode: 'test' },
      'ordinary-test-preview');
    if (!fresh() || link?.customerId !== stripeCustomerId) return null;
    const selected = await findExactlyOneTestIntent(stripe, target, created, { calmer_hold_replacement_key: metadata.calmer_hold_replacement_key });
    if (!selected || !fresh() || selected.id === dispatch.intentId) return null;
    const raw = await stripe.paymentIntents.retrieve(selected.id, { expand: ['latest_charge'] }, { stripeAccount });
    if (!fresh() || raw.created !== selected.created) return null;
    const readAt = Date.now();
    const providerReplacement = normalizeReplacement(raw, selected.id, target, dispatch, readAt);
    const advanced = planOrdinaryTestHoldReplacementProgress({ ...input, now: readAt, checkout, storedDispatch,
      providerHold: null, providerReplacement });
    return advanced.outcome === 'record_replacement' ? advanced.next : null;
  } catch { return null; }
}

const replacementSettlementEnabled = () => replacementEnabled()
  && process.env.CALMER_ORDINARY_STRIPE_TEST_BOOKING_HOLD_REPLACEMENT_SETTLEMENT_ENABLED === 'true';
export const ordinaryStripeTestBookingHoldReplacementSettlementEnabled = (origin: string) =>
  replacementSettlementEnabled() && ordinaryStripeTestBookingHoldEnabled(origin);
export const testHoldReplacementStep = z.object({
  phase: z.enum(['release', 'capture']), replacementKey: z.string().regex(/^calmer-test-hold-replacement-v1:[a-f0-9]{64}$/),
  originalIntentId: intentId, replacementIntentId: intentId, totalCents: uncapturedReplacementCharge.shape.amount,
  captureBeforeMs: z.number().int().positive(), dispatchedAtMs: z.number().int().positive(),
}).strict();
export type TestHoldReplacementStep = z.infer<typeof testHoldReplacementStep>;
const settledReplacement = capturedIntent.extend({
  amount: uncapturedReplacementCharge.shape.amount, amount_received: uncapturedReplacementCharge.shape.amount,
  latest_charge: capturedCharge.extend({ amount: uncapturedReplacementCharge.shape.amount,
    amount_captured: uncapturedReplacementCharge.shape.amount }),
});

function verifiedReplacementCapture(raw: unknown, target: Scope, attempt: ReplacementDispatch) {
  const parsed = settledReplacement.safeParse(raw);
  if (!parsed.success) return null;
  const found = parsed.data;
  const totalCents = attempt.basis.totalCents;
  const payment = found.latest_charge;
  if (found.id !== attempt.replacementIntentId || found.customer !== target.booking.card.stripeCustomerId
    || found.payment_method !== target.booking.card.paymentMethodId || !isDeepStrictEqual(found.metadata, replacementMetadata(attempt))
    || found.canceled_at !== null || found.cancellation_reason !== null || found.amount !== totalCents || found.amount_received !== totalCents
    || payment.payment_intent !== found.id || payment.payment_method !== found.payment_method
    || payment.amount !== totalCents || payment.amount_captured !== totalCents) return null;
  return { outcome: 'test_hold_replacement_capture_verified', totalCents } as const;
}

function linkedReplacement(input: Input, checkout: Checkout, stored: unknown) {
  const now = Date.now();
  if (!replacementSettlementEnabled()) return null;
  const target = scope(input, now, 'checkout');
  const exact = readOrdinaryTestHoldReplacement({ ...input, checkout, now }, stored);
  const replacementId = exact?.dispatch.replacementIntentId;
  if (!target?.attempt.intentId || !exact || !replacementId) return null;
  const originalId = target.attempt.intentId;
  const stripeAccount = target.config.stripeAccountId;
  const stripe = stripeClient(target.config);
  const retrieve = (id: string) => stripe.paymentIntents.retrieve(id, { expand: ['latest_charge'] }, { stripeAccount });
  const fresh = () => replacementSettlementEnabled() && isDeepStrictEqual(scope(input, Date.now(), 'checkout'), target);
  const replacementKey = ordinaryTestHoldReplacementRequestKey(exact.dispatch);
  return { target, dispatch: exact.dispatch, originalId, replacementId, replacementKey, stripe, stripeAccount, retrieve, fresh };
}

/** Test only. Each step wins its own durable claim. Releasing can never
 * capture; capture independently verifies the original was closed unpaid. */
export async function advanceOrdinaryStripeTestBookingHoldReplacement(input: Input, checkout: Checkout, stored: unknown,
  phase: TestHoldReplacementStep['phase'], canDispatch: (step: TestHoldReplacementStep) => Promise<boolean>) {
  const linked = linkedReplacement(input, checkout, stored);
  if (!linked) return null;
  const { target, dispatch, originalId, replacementId, replacementKey, stripe, stripeAccount, retrieve, fresh } = linked;
  try {
    const [original, replacement] = await Promise.all([retrieve(originalId), retrieve(replacementId)]);
    if (!fresh()) return null;
    const now = Date.now();
    const next = normalizeReplacement(replacement, replacementId, target, dispatch, now);
    const plan = planOrdinaryTestHoldReplacementProgress({ ...input, checkout, storedDispatch: dispatch, now,
      providerHold: evidence(original, target, now), providerReplacement: next });
    if (!next) return null;
    const released = { outcome: 'test_original_hold_release_verified', totalCents: dispatch.basis.totalCents } as const;
    // A later explicit status check can report a confirmed release, even if
    // the request raced an automatic expiry. It never cancels twice.
    if (phase === 'release' && plan.outcome === 'capture_replacement') return released;
    if ((phase === 'release' && plan.outcome !== 'release_original')
      || (phase === 'capture' && plan.outcome !== 'capture_replacement')) return null;
    const dispatchStep = { phase, replacementKey, originalIntentId: originalId, replacementIntentId: replacementId,
      totalCents: dispatch.basis.totalCents, captureBeforeMs: next.captureBeforeMs, dispatchedAtMs: now };
    const idempotencyKey = replacementKey + ':' + phase;
    if (!await canDispatch(dispatchStep) || !fresh() || Date.now() >= Math.min(next.captureBeforeMs, now + 60_000,
      phase === 'release' ? dispatch.deadlineMs : Number.MAX_SAFE_INTEGER)) return null;
    if (phase === 'release') {
      await stripe.paymentIntents.cancel(originalId, { cancellation_reason: 'requested_by_customer' }, { stripeAccount, idempotencyKey });
      const readback = await retrieve(originalId);
      if (!fresh()) return null;
      const readAt = Date.now();
      return planOrdinaryTestHoldReplacementProgress({ ...input, checkout, storedDispatch: dispatch, now: readAt,
        providerHold: evidence(readback, target, readAt), providerReplacement: next }).outcome === 'capture_replacement' ? released : null;
    }
    await stripe.paymentIntents.capture(replacementId, { amount_to_capture: dispatch.basis.totalCents, final_capture: true },
      { stripeAccount, idempotencyKey });
    const readback = await retrieve(replacementId);
    return fresh() ? verifiedReplacementCapture(readback, target, dispatch) : null;
  } catch { return null; }
}

/** Read a lost capture response without issuing any provider write. */
export async function readOrdinaryStripeTestBookingHoldReplacementCapture(input: Input, checkout: Checkout, stored: unknown, step: unknown) {
  const linked = linkedReplacement(input, checkout, stored);
  const saved = testHoldReplacementStep.safeParse(step);
  if (!linked || !saved.success) return null;
  const { target, dispatch, originalId, replacementId, replacementKey, retrieve, fresh } = linked;
  const { phase, originalIntentId, replacementIntentId, dispatchedAtMs, captureBeforeMs, totalCents } = saved.data;
  if (phase !== 'capture' || saved.data.replacementKey !== replacementKey || originalIntentId !== originalId
    || replacementIntentId !== replacementId || totalCents !== dispatch.basis.totalCents
    || dispatchedAtMs < dispatch.dispatchedAtMs || dispatchedAtMs > Date.now() || captureBeforeMs <= dispatchedAtMs) return null;
  try {
    const [original, replacement] = await Promise.all([retrieve(originalId), retrieve(replacementId)]);
    if (!fresh()) return null;
    const now = Date.now();
    const old = evidence(original, target, now);
    if (!old || old.status !== 'canceled' || old.amountCapturable !== 0 || !old.cancellationReason || old.canceledAtMs === null
      || old.canceledAtMs < Math.floor(dispatch.dispatchedAtMs / 1000) * 1000 || old.canceledAtMs > dispatchedAtMs) return null;
    return verifiedReplacementCapture(replacement, target, dispatch);
  } catch { return null; }
}


const testTipPreparationEnabled = () => process.env.CALMER_ORDINARY_STRIPE_TEST_BOOKING_HOLD_TIP_ENABLED === 'true'
  && process.env.CALMER_ORDINARY_STRIPE_TEST_BOOKING_HOLD_TIP_PAYMENT_ENABLED === 'true';
const positiveCents = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const testTipPreparedIntent = result.extend({
  amount: positiveCents, capture_method: z.literal('automatic'), status: z.literal('requires_confirmation'),
  amount_capturable: z.literal(0), latest_charge: z.null(), cancellation_reason: z.null(), canceled_at: z.null(),
});
export const testHoldTipPaymentDispatch = ordinaryTestHoldTipChoice.extend({
  kind: z.literal('ordinary_test_hold_tip_payment_v1'), baseIntentId: intentId, dispatchMs: z.number().int().positive(),
}).strict();
export type TestHoldTipPaymentDispatch = z.infer<typeof testHoldTipPaymentDispatch>;
export const ordinaryStripeTestHoldTipPaymentEnabled = (origin: string) =>
  testTipPreparationEnabled() && ordinaryStripeTestBookingHoldEnabled(origin);
export type TestHoldBase = { kind: 'original'; capture: unknown } | { kind: 'replacement'; replacement: unknown; capture: unknown };

export const testHoldTipPaymentRecord = z.object({ dispatch: testHoldTipPaymentDispatch, tipIntentId: intentId.nullable() }).strict();
type TestHoldTipPaymentRecord = z.infer<typeof testHoldTipPaymentRecord>;

function testTipPaymentScope(input: Input, checkout: Checkout, basePayment: TestHoldBase, savedChoice: unknown) {
  const now = Date.now();
  const target = scope(input, now, 'checkout');
  if (!testTipPreparationEnabled() || !target) return null;
  const choice = ordinaryTestHoldTipChoice.safeParse(savedChoice);
  if (!choice.success || choice.data.percent === 0 || choice.data.cents <= 0) return null;
  const args = { ...input, checkout, now };
  const original = basePayment.kind === 'original' && readOrdinaryTestHoldCaptureDispatch(args, basePayment.capture);
  const replacement = basePayment.kind === 'replacement' && readOrdinaryTestHoldReplacement(args, basePayment.replacement);
  const captured = basePayment.kind === 'replacement' && testHoldReplacementStep.safeParse(basePayment.capture);
  const basis = original ? original.basis : replacement ? replacement.binding.basis : null;
  const witness = original || (captured && captured.success ? captured.data : null);
  const baseIntentId = original ? original.intentId : replacement ? replacement.dispatch.replacementIntentId : null;
  if (!basis || !witness || !baseIntentId || choice.data.base !== ordinaryTestHoldTipBase(checkout.approvedBasis, checkout.approvedAtMs, witness)
    || previewVisitTip(basis.onSiteCents, choice.data.percent) !== choice.data.cents) return null;
  return { now, target, choice: choice.data, basis, baseIntentId };
}

export function ordinaryTestHoldTipPreparationKey(stripeAccountId: string, visitId: string, dispatch: TestHoldTipPaymentDispatch) {
  return 'calmer-test-hold-tip-v1:' + createHash('sha256').update(JSON.stringify([
    stripeAccountId, visitId, dispatch.base, dispatch.baseIntentId, dispatch.percent, dispatch.cents,
  ])).digest('hex');
}

function tipPaymentMetadata(target: Scope, visitId: string, dispatch: TestHoldTipPaymentDispatch) {
  return { calmer_purpose: 'ordinary_booking_hold_tip_test_v1',
    calmer_hold_tip_key: ordinaryTestHoldTipPreparationKey(target.config.stripeAccountId, visitId, dispatch) };
}

function verifiedPreparedTip(raw: unknown, target: Scope, id: string, amount: number, metadata: Record<string, string>) {
  const verified = testTipPreparedIntent.safeParse(raw);
  return verified.success && verified.data.id === id && verified.data.amount === amount
    && verified.data.customer === target.booking.card.stripeCustomerId
    && verified.data.payment_method === target.booking.card.paymentMethodId
    && isDeepStrictEqual(verified.data.metadata, metadata);
}

function readTestTipBasePayment(input: Input, checkout: Checkout, basePayment: TestHoldBase) {
  return basePayment.kind === 'original'
    ? readOrdinaryStripeTestBookingHoldCapture(input, checkout, basePayment.capture)
    : readOrdinaryStripeTestBookingHoldReplacementCapture(input, checkout, basePayment.replacement, basePayment.capture);
}

/** A durable claim must win before creating this separate unconfirmed
 * test intent. This helper never confirms, captures or collects a tip. */
export async function prepareOrdinaryStripeTestHoldTip(input: Input, checkout: Checkout, basePayment: TestHoldBase,
  savedChoice: unknown, canDispatch: (dispatch: TestHoldTipPaymentDispatch) => Promise<boolean>) {
  const exact = testTipPaymentScope(input, checkout, basePayment, savedChoice);
  if (!exact) return null;
  const { now, target, choice, basis, baseIntentId } = exact;
  const fresh = () => testTipPreparationEnabled() && isDeepStrictEqual(scope(input, Date.now(), 'checkout'), target);
  const { stripeCustomerId, stripeAccountId: stripeAccount, paymentMethodId } = target.booking.card;
  const stripe = stripeClient(target.config);
  try {
    const payment = await readTestTipBasePayment(input, checkout, basePayment);
    if (payment?.totalCents !== basis.totalCents || !fresh()) return null;
    const association = await loadOrdinaryStripeCustomerLink({ userId: target.booking.userId, stripeAccountId: stripeAccount, mode: 'test' },
      'ordinary-test-preview');
    if (association?.customerId !== stripeCustomerId || !fresh()) return null;
    const method = await stripe.customers.retrievePaymentMethod(stripeCustomerId, paymentMethodId, { stripeAccount });
    if (!isVerifiedAttachedSetupCard({ customerId: stripeCustomerId, methodId: paymentMethodId, mode: 'test' }, method, Date.now())
      || !fresh()) return null;
    const dispatch = { ...choice, kind: 'ordinary_test_hold_tip_payment_v1', baseIntentId, dispatchMs: Date.now() } as const;
    const metadata = tipPaymentMetadata(target, basis.visitId, dispatch);
    if (!await canDispatch(dispatch) || !fresh() || Date.now() >= now + 60_000) return null;
    const attempt = await stripe.paymentIntents.create({
      amount: dispatch.cents, currency: policy.currency, confirm: false, capture_method: 'automatic', payment_method_types: ['card'],
      customer: stripeCustomerId, payment_method: paymentMethodId, metadata,
    }, { stripeAccount, idempotencyKey: metadata.calmer_hold_tip_key });
    if (!fresh() || attempt.livemode !== false || !intentId.safeParse(attempt.id).success || (attempt.id === baseIntentId || attempt.id === target.attempt.intentId)) return null;
    const raw = await stripe.paymentIntents.retrieve(attempt.id, { stripeAccount });
    if (!fresh() || !verifiedPreparedTip(raw, target, attempt.id, dispatch.cents, metadata)) return null;
    return { dispatch, tipIntentId: attempt.id } as const;
  } catch { return null; }
}


function storedTestTipScope(input: Input, checkout: Checkout, basePayment: TestHoldBase, savedChoice: unknown, stored: unknown) {
  const exact = testTipPaymentScope(input, checkout, basePayment, savedChoice);
  const parsed = testHoldTipPaymentRecord.safeParse(stored);
  if (!exact || !parsed.success) return null;
  const { target, baseIntentId, choice, now } = exact;
  const { dispatch, tipIntentId } = parsed.data;
  if (dispatch.baseIntentId !== baseIntentId || dispatch.dispatchMs > now || dispatch.dispatchMs < checkout.approvedAtMs
    || dispatch.base !== choice.base || dispatch.cents !== choice.cents || dispatch.percent !== choice.percent
    || tipIntentId === baseIntentId || tipIntentId === target.attempt.intentId) return null;
  return { ...exact, dispatch, tipIntentId };
}

/** Read/check a prepared tip, using a limited read-only lookup only when its
 * provider reply was lost. The stored claim never grants creation again. */
export async function readPreparedOrdinaryStripeTestHoldTip(input: Input, checkout: Checkout, basePayment: TestHoldBase,
  savedChoice: unknown, stored: unknown): Promise<TestHoldTipPaymentRecord | null> {
  const exact = storedTestTipScope(input, checkout, basePayment, savedChoice, stored);
  if (!exact) return null;
  const { target, basis, baseIntentId, dispatch, tipIntentId } = exact;
  const fresh = () => testTipPreparationEnabled() && isDeepStrictEqual(scope(input, Date.now(), 'checkout'), target);
  const stripe = stripeClient(target.config);
  const { stripeCustomerId, stripeAccountId: stripeAccount } = target.booking.card;
  const metadata = tipPaymentMetadata(target, basis.visitId, dispatch);
  try {
    const payment = await readTestTipBasePayment(input, checkout, basePayment);
    if (payment?.totalCents !== basis.totalCents || !fresh()) return null;
    const association = await loadOrdinaryStripeCustomerLink({ userId: target.booking.userId, stripeAccountId: stripeAccount, mode: 'test' },
      'ordinary-test-preview');
    if (association?.customerId !== stripeCustomerId || !fresh()) return null;
    const created = { gte: Math.floor(dispatch.dispatchMs / 1000), lte: Math.floor((dispatch.dispatchMs + 60_000) / 1000) };
    const candidate = !tipIntentId ? await findExactlyOneTestIntent(stripe, target, created, { calmer_hold_tip_key: metadata.calmer_hold_tip_key }) : null;
    const id = tipIntentId ?? candidate?.id;
    if (!id || id === baseIntentId || id === target.attempt.intentId || !fresh()) return null;
    const raw = await stripe.paymentIntents.retrieve(id, { stripeAccount });
    return fresh() && (!candidate || raw.created === candidate.created)
      && verifiedPreparedTip(raw, target, id, dispatch.cents, metadata) ? { dispatch, tipIntentId: id } : null;
  } catch { return null; }
}


const testTipConfirmationEnabled = () => process.env.CALMER_ORDINARY_STRIPE_TEST_BOOKING_HOLD_TIP_CONFIRMATION_ENABLED === 'true';
export const ordinaryStripeTestHoldTipConfirmationEnabled = (origin: string) =>
  testTipConfirmationEnabled() && ordinaryStripeTestHoldTipPaymentEnabled(origin);
export const testTipConfirmationChoice = z.object({
  confirmExactTestTip: z.literal(true), percent: ordinaryTestHoldTipChoice.shape.percent, tipCents: positiveCents,
}).strict();
export const testTipConfirmationClaim = z.object({
  kind: z.literal('ordinary_test_hold_tip_confirmation_v1'), tipIntentId: intentId,
  preparationKey: z.string().regex(/^calmer-test-hold-tip-v1:[a-f0-9]{64}$/),
  tipCents: positiveCents, confirmedAtMs: z.number().int().positive(),
}).strict();

const settledTestTipCharge = capturedCharge.extend({
  id: z.string().regex(/^ch_[A-Za-z0-9]+$/), created: seconds, amount: positiveCents, amount_captured: positiveCents,
  customer: z.string(), status: z.literal('succeeded'), paid: z.literal(true), disputed: z.literal(false),
});
const settledTestTipIntent = testTipPreparedIntent.extend({
  amount_received: positiveCents, status: z.literal('succeeded'), latest_charge: settledTestTipCharge,
});

/** Plans a durable confirmation claim for the exact opt-in; makes no provider call
 * or save. A caller must still win an insert-only claim in the private receipt. */
export function planOrdinaryStripeTestHoldTipConfirmation(input: Input, checkout: Checkout, basePayment: TestHoldBase,
  savedChoice: unknown, stored: unknown, explicitChoice: unknown) {
  if (!testTipConfirmationEnabled()) return null;
  const exact = storedTestTipScope(input, checkout, basePayment, savedChoice, stored);
  const choice = testTipConfirmationChoice.safeParse(explicitChoice);
  if (!exact?.tipIntentId || !choice.success || choice.data.percent !== exact.dispatch.percent
    || choice.data.tipCents !== exact.dispatch.cents) return null;
  return testTipConfirmationClaim.parse({
    kind: 'ordinary_test_hold_tip_confirmation_v1', tipIntentId: exact.tipIntentId, tipCents: exact.dispatch.cents,
    preparationKey: tipPaymentMetadata(exact.target, exact.basis.visitId, exact.dispatch).calmer_hold_tip_key,
    confirmedAtMs: exact.now,
  });
}

/** Read-only verifier for the exact test settlement. An unconfirmed, partial,
 * refunded, disputed, foreign, or otherwise ambiguous result cannot appear paid. */
export async function readSettledOrdinaryStripeTestHoldTip(input: Input, checkout: Checkout, basePayment: TestHoldBase,
  savedChoice: unknown, stored: unknown, confirmation: unknown) {
  if (!testTipConfirmationEnabled()) return null;
  const exact = storedTestTipScope(input, checkout, basePayment, savedChoice, stored);
  const claim = testTipConfirmationClaim.safeParse(confirmation);
  if (!exact?.tipIntentId || !claim.success) return null;
  const { target, basis, dispatch, tipIntentId } = exact;
  const metadata = tipPaymentMetadata(target, basis.visitId, dispatch);
  if (claim.data.tipIntentId !== tipIntentId || claim.data.tipCents !== dispatch.cents
    || claim.data.preparationKey !== metadata.calmer_hold_tip_key
    || claim.data.confirmedAtMs < dispatch.dispatchMs || claim.data.confirmedAtMs > exact.now) return null;
  const fresh = () => testTipConfirmationEnabled() && testTipPreparationEnabled()
    && isDeepStrictEqual(scope(input, Date.now(), 'checkout'), target);
  const { stripeCustomerId, stripeAccountId: stripeAccount, paymentMethodId } = target.booking.card;
  try {
    const payment = await readTestTipBasePayment(input, checkout, basePayment);
    if (payment?.totalCents !== basis.totalCents || !fresh()) return null;
    const link = await loadOrdinaryStripeCustomerLink({ userId: target.booking.userId, stripeAccountId: stripeAccount, mode: 'test' },
      'ordinary-test-preview');
    if (link?.customerId !== stripeCustomerId || !fresh()) return null;
    const raw = await stripeClient(target.config).paymentIntents.retrieve(tipIntentId, { expand: ['latest_charge'] }, { stripeAccount });
    const readback = settledTestTipIntent.safeParse(raw);
    if (!fresh() || !readback.success) return null;
    const tip = readback.data;
    const paid = tip.latest_charge;
    if (tip.id !== tipIntentId || tip.amount !== dispatch.cents || tip.amount_received !== dispatch.cents
      || tip.customer !== stripeCustomerId || tip.payment_method !== paymentMethodId || !isDeepStrictEqual(tip.metadata, metadata)
      || paid.payment_intent !== tip.id || paid.customer !== stripeCustomerId || paid.payment_method !== paymentMethodId
      || paid.amount !== dispatch.cents || paid.amount_captured !== dispatch.cents
      || paid.created < Math.floor(claim.data.confirmedAtMs / 1000) || paid.created > Math.floor(Date.now() / 1000)) return null;
    return { outcome: 'test_hold_tip_settlement_verified', tipCents: dispatch.cents } as const;
  } catch { return null; }
}

export const ordinaryStripeTestHoldTipExecutionEnabled = (origin: string) =>
  process.env.CALMER_ORDINARY_STRIPE_TEST_BOOKING_HOLD_TIP_EXECUTION_ENABLED === 'true'
  && ordinaryStripeTestHoldTipConfirmationEnabled(origin);

function testTipIssuerKey(origin: string) {
  const key = process.env.CALMER_ORDINARY_STRIPE_TEST_BOOKING_HOLD_PUBLISHABLE_KEY;
  return process.env.CALMER_ORDINARY_STRIPE_TEST_BOOKING_HOLD_TIP_ISSUER_ENABLED === 'true'
    && ordinaryStripeTestHoldTipExecutionEnabled(origin) && key && /^pk_test_[A-Za-z0-9]+$/.test(key) ? key : null;
}
export const ordinaryStripeTestHoldTipIssuerEnabled = (origin: string) => Boolean(testTipIssuerKey(origin));

export const testTipExecutionMarker = testTipConfirmationClaim.extend({
  kind: z.literal('ordinary_test_hold_tip_execution_v1'), startedAtMs: z.number().int().positive(),
}).strict();

const pendingTestTipChallenge = testTipPreparedIntent.extend({
  status: z.literal('requires_action'), next_action: z.object({ type: z.literal('use_stripe_sdk') }),
  client_secret: z.string(),
});

export async function readOrdinaryStripeTestTipIssuerHandoff(input: Input, checkout: Checkout, basePayment: TestHoldBase,
  savedChoice: unknown, stored: unknown, confirmation: unknown, execution: unknown, revision: number) {
  const key = testTipIssuerKey(input.origin);
  const exact = storedTestTipScope(input, checkout, basePayment, savedChoice, stored);
  const claim = testTipConfirmationClaim.safeParse(confirmation);
  const started = testTipExecutionMarker.safeParse(execution);
  if (!key || !exact?.tipIntentId || !claim.success || !started.success) return null;
  const { target, basis, dispatch, tipIntentId } = exact;
  const metadata = tipPaymentMetadata(target, basis.visitId, dispatch);
  const { startedAtMs, kind: _executionKind, ...witness } = started.data;
  const { kind: _confirmationKind, ...expected } = claim.data;
  if (!isDeepStrictEqual(witness, expected) || claim.data.tipIntentId !== tipIntentId || claim.data.tipCents !== dispatch.cents
    || claim.data.preparationKey !== metadata.calmer_hold_tip_key
    || claim.data.confirmedAtMs < dispatch.dispatchMs || startedAtMs < claim.data.confirmedAtMs || startedAtMs > exact.now) return null;
  const fresh = () => testTipIssuerKey(input.origin) === key && isDeepStrictEqual(scope(input, Date.now(), 'checkout'), target);
  const { stripeCustomerId, paymentMethodId, stripeAccountId: stripeAccount } = target.booking.card;
  try {
    const paid = await readTestTipBasePayment(input, checkout, basePayment);
    if (paid?.totalCents !== basis.totalCents || !fresh()) return null;
    const link = await loadOrdinaryStripeCustomerLink({ userId: target.booking.userId, stripeAccountId: stripeAccount, mode: 'test' },
      'ordinary-test-preview');
    if (link?.customerId !== stripeCustomerId || !fresh()) return null;
    const stripe = stripeClient(target.config);
    const method = await stripe.customers.retrievePaymentMethod(stripeCustomerId, paymentMethodId, { stripeAccount });
    if (!fresh() || !isVerifiedAttachedSetupCard({ customerId: stripeCustomerId, methodId: paymentMethodId, mode: 'test' }, method, Date.now())) return null;
    const pending = pendingTestTipChallenge.safeParse(await stripe.paymentIntents.retrieve(tipIntentId, { stripeAccount }));
    if (!fresh() || !pending.success) return null;
    const tip = pending.data;
    if (tip.id !== tipIntentId || tip.amount !== dispatch.cents || tip.customer !== stripeCustomerId
      || tip.payment_method !== paymentMethodId || !isDeepStrictEqual(tip.metadata, metadata)
      || !tip.client_secret.startsWith(tipIntentId + '_secret_')) return null;
    const handoff = stripeTestTipIssuerVerificationResult.safeParse({ outcome: 'verify_test_tip_with_bank', revision,
      totalCents: basis.totalCents, tipCents: dispatch.cents, publishableKey: key, account: stripeAccount, clientSecret: tip.client_secret });
    return handoff.success ? handoff.data : null;
  } catch { return null; }
}

/** Confirm only the previously prepared restricted-test intent. Consume one
 * durable dispatch before confirmation; an uncertain response is read-only. */
export async function executeOrdinaryStripeTestHoldTip(input: Input, checkout: Checkout, basePayment: TestHoldBase,
  savedChoice: unknown, stored: unknown, confirmation: unknown, claimDispatch: () => Promise<boolean>) {
  const now = Date.now();
  const exact = storedTestTipScope(input, checkout, basePayment, savedChoice, stored);
  const claim = testTipConfirmationClaim.safeParse(confirmation);
  if (!ordinaryStripeTestHoldTipExecutionEnabled(input.origin) || !exact?.tipIntentId || !claim.success) return null;
  const { target, basis, dispatch, tipIntentId } = exact;
  const metadata = tipPaymentMetadata(target, basis.visitId, dispatch);
  if (claim.data.tipIntentId !== tipIntentId || claim.data.tipCents !== dispatch.cents
    || claim.data.preparationKey !== metadata.calmer_hold_tip_key
    || claim.data.confirmedAtMs < dispatch.dispatchMs || claim.data.confirmedAtMs > now) return null;

  const fresh = () => ordinaryStripeTestHoldTipExecutionEnabled(input.origin)
    && Date.now() < now + 60_000 && isDeepStrictEqual(scope(input, Date.now(), 'checkout'), target);
  try {
    if (!await readPreparedOrdinaryStripeTestHoldTip(input, checkout, basePayment, savedChoice, stored) || !fresh()) return null;
    const { stripeCustomerId, paymentMethodId, stripeAccountId: stripeAccount } = target.booking.card;
    const stripe = stripeClient(target.config);
    const method = await stripe.customers.retrievePaymentMethod(stripeCustomerId, paymentMethodId, { stripeAccount });
    if (!fresh() || !isVerifiedAttachedSetupCard({ customerId: stripeCustomerId, methodId: paymentMethodId, mode: 'test' }, method, Date.now())
      || !await claimDispatch() || !fresh()) return null;
    const issuer = testTipIssuerKey(input.origin);
    const receiptPath = visitReceiptPath(basis.visitId);
    await stripe.paymentIntents.confirm(tipIntentId, issuer && receiptPath
      ? { use_stripe_sdk: true, return_url: new URL(receiptPath, target.config.origin).href }
      : { error_on_requires_action: true }, { stripeAccount, idempotencyKey: metadata.calmer_hold_tip_key + ':confirm' });
    if (!fresh()) return null;
    return await readSettledOrdinaryStripeTestHoldTip(input, checkout, basePayment, savedChoice, stored, claim.data);
  } catch { return null; }
}
