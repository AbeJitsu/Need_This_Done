import 'server-only';

import { isDeepStrictEqual } from 'node:util';
import Stripe from 'stripe';
import { z } from 'zod';
import { TIMEOUT_LIMITS } from '@/lib/api-timeout';
import { loadOrdinaryStripeCustomerLink } from '@/lib/ordinary-booking-stripe-customer-link-loader';
import { readOrdinaryStripeTestCardSetupSettings } from '@/lib/ordinary-stripe-test-card-setup-settings';
import { ordinaryBookingHoldEvidence, ordinaryBookingHoldRequestKey, readExactOrdinaryBookingHoldClaim, planOrdinaryBookingHoldCheckout,
  readOrdinaryTestHoldCaptureDispatch, stageOrdinaryTestHoldCapture, type OrdinaryTestHoldCaptureDispatch,
  stageOrdinaryTestHoldReplacement, ordinaryTestHoldReplacementRequestKey, planOrdinaryTestHoldReplacementProgress, readOrdinaryTestHoldReplacement } from '@/lib/ordinary-visit-booking-hold';
import { isVerifiedAttachedSetupCard } from '@/lib/visit-card-setup';
import { stripeTestHoldIssuerVerificationResult } from '@/lib/visit-payment-review';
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
    const listing = boundedReplacementList.safeParse(await stripe.paymentIntents.list({
      customer: stripeCustomerId, created, limit: replacementLookupLimit,
    }, { stripeAccount }));
    if (!listing.success || !fresh()) return null;
    const matches = listing.data.data.filter(item => {
      const parsed = replacementLookupTag.safeParse(item);
      return parsed.success && parsed.data.metadata.calmer_hold_replacement_key === metadata.calmer_hold_replacement_key;
    });
    if (matches.length !== 1) return null;
    const selected = replacementLookupCandidate.safeParse(matches[0]);
    if (!selected.success || selected.data.created < created.gte || selected.data.created > created.lte
      || selected.data.id === dispatch.intentId) return null;
    const raw = await stripe.paymentIntents.retrieve(selected.data.id, { expand: ['latest_charge'] }, { stripeAccount });
    if (!fresh() || raw.created !== selected.data.created) return null;
    const readAt = Date.now();
    const providerReplacement = normalizeReplacement(raw, selected.data.id, target, dispatch, readAt);
    const advanced = planOrdinaryTestHoldReplacementProgress({ ...input, now: readAt, checkout, storedDispatch,
      providerHold: null, providerReplacement });
    return advanced.outcome === 'record_replacement' ? advanced.next : null;
  } catch { return null; }
}
