import 'server-only';

import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import Stripe from 'stripe';
import { z } from 'zod';
import { findExactlyOneStripeHoldIntent } from '@/lib/stripe-hold-intent-lookup';
import { loadOrdinaryStripeCustomerLink } from '@/lib/ordinary-booking-stripe-customer-link-loader';
import { TIMEOUT_LIMITS } from '@/lib/api-timeout';
import { readOrdinaryBookedLiveCard } from '@/lib/ordinary-booked-live-card';
import { ordinaryFinalPaymentAuthorizationKey } from '@/lib/ordinary-final-payment-authorization';
import { confirmationDispatchKey, ordinaryPaidWitnessKey } from '@/lib/ordinary-live-paid-witness';
import { ordinaryLiveBookingHoldAttemptKey, ordinaryLiveBookingHoldConsentKey, ordinaryLiveBookingHoldDispatchKey } from '@/lib/ordinary-live-booking-hold-gate';
import type { ReceiptRow } from '@/lib/operational-visit-receipt';
import { ordinaryVisitPaymentApprovalBasis, ordinaryVisitPaymentReview } from '@/lib/ordinary-visit-payment-approval';
import { ordinaryPaymentStageKey } from '@/lib/ordinary-visit-payment-stage';
import { ordinaryUnconfirmedStripeKey } from '@/lib/ordinary-visit-unconfirmed-stripe';
import { operationalVisitBookingSettings } from '@/lib/operational-visit-booking';
import { ordinaryLiveCardSetupEnabled, recheckOrdinaryBookedLiveCard } from '@/lib/ordinary-stripe-live-card-adapter';
import {
  ordinaryBookingHoldEvidence, ordinaryBookingHoldRequestKey, planOrdinaryBookingHoldCheckout, planOrdinaryVisitBookingHold, readExactOrdinaryBookingHoldClaim,
} from '@/lib/ordinary-visit-booking-hold';
import { visitBookingHoldPolicy as policy } from '@/lib/visit-pricing';
import { stripeIssuerVerificationResult } from '@/lib/visit-payment-review';

const intentId = ordinaryBookingHoldEvidence.shape.intentId;
const seconds = z.number().int().positive().max(Math.floor(Number.MAX_SAFE_INTEGER / 1000));
const liveCharge = z.object({
  object: z.literal('charge'), livemode: z.literal(true), payment_intent: intentId,
  customer: z.string(), payment_method: z.string(), amount: z.literal(policy.amountCents), currency: z.literal(policy.currency),
  captured: z.literal(false), amount_captured: z.literal(0), amount_refunded: z.literal(0),
  payment_method_details: z.object({ type: z.literal('card'), card: z.object({ capture_before: seconds }) }),
});
const liveIntent = z.object({
  id: intentId, object: z.literal('payment_intent'), livemode: z.literal(true),
  amount: z.literal(policy.amountCents), amount_received: z.literal(0), currency: z.literal(policy.currency),
  capture_method: z.literal('manual'), confirmation_method: z.literal('automatic'),
  customer: z.string(), payment_method: z.string(), payment_method_types: z.tuple([z.literal('card')]),
  status: ordinaryBookingHoldEvidence.shape.status, amount_capturable: z.number().int().nonnegative(),
  cancellation_reason: z.string().min(1).nullable(), canceled_at: seconds.nullable(),
  metadata: z.record(z.string(), z.string()), latest_charge: z.unknown(),
});
type HoldInput = {
  origin: string; ownerId: string; currentBooking: unknown; savedConsent: unknown; savedAttempt: unknown;
  savedDispatch?: unknown;
};

function configuration(origin: string) {
  const env = process.env;
  const booking = operationalVisitBookingSettings();
  const key = z.string().regex(/^rk_live_[A-Za-z0-9]+$/).safeParse(env.CALMER_ORDINARY_STRIPE_LIVE_BOOKING_HOLD_SECRET_KEY);
  const account = ordinaryBookingHoldEvidence.shape.card.shape.stripeAccountId.safeParse(env.CALMER_ORDINARY_STRIPE_LIVE_CARD_ACCOUNT_ID);
  if (!booking || !key.success || !account.success || booking.origin !== origin
    || env.CALMER_ORDINARY_STRIPE_LIVE_BOOKING_HOLD_ENABLED !== 'true'
    || env.CALMER_ORDINARY_STRIPE_LIVE_BOOKING_HOLD_ORIGIN !== origin
    || env.CALMER_ORDINARY_STRIPE_TEST_BOOKING_HOLD_ENABLED === 'true'
    || !ordinaryLiveCardSetupEnabled(origin)) return null;
  return { origin, ownerId: booking.ownerId, key: key.data, account: account.data };
}

function scoped(input: HoldInput, now: number, phase: 'booking' | 'checkout' = 'booking') {
  const config = configuration(input.origin);
  const claim = readExactOrdinaryBookingHoldClaim(input.currentBooking, input.savedConsent, input.savedAttempt, now, phase);
  if (!config || !claim || config.ownerId !== input.ownerId || claim.booking.userId.toLowerCase() === config.ownerId.toLowerCase()
    || claim.booking.card.mode !== 'live' || claim.booking.card.stripeAccountId !== config.account) return null;
  const dispatch = { bindingDigest: claim.digest, generation: claim.attempt.generation };
  return { ...claim, config, dispatch, metadata: {
    calmer_purpose: 'ordinary_booking_hold_live_v1', calmer_hold_digest: claim.digest,
    calmer_hold_generation: String(claim.attempt.generation),
  } };
}
type Scope = NonNullable<ReturnType<typeof scoped>>;
type Dispatch = Scope['dispatch'];

function evidence(raw: unknown, expected: Scope, now: number) {
  const parsed = liveIntent.safeParse(raw);
  if (!parsed.success) return null;
  const found = parsed.data;
  const card = expected.booking.card;
  if ((expected.attempt.intentId && expected.attempt.intentId !== found.id)
    || found.customer !== card.stripeCustomerId || found.payment_method !== card.paymentMethodId
    || !isDeepStrictEqual(found.metadata, expected.metadata) || found.status === 'succeeded'
    || found.amount_capturable !== (found.status === 'requires_capture' ? policy.amountCents : 0)) return null;
  let captureBeforeMs: number | null = null;
  if (found.status === 'requires_capture') {
    const charge = liveCharge.safeParse(found.latest_charge);
    if (!charge.success || charge.data.payment_intent !== found.id || charge.data.customer !== card.stripeCustomerId
      || charge.data.payment_method !== card.paymentMethodId || found.canceled_at !== null || found.cancellation_reason !== null) return null;
    captureBeforeMs = charge.data.payment_method_details.card.capture_before * 1000;
  }
  const normalized = ordinaryBookingHoldEvidence.safeParse({
    ...expected.dispatch, intentId: found.id, card, readAtMs: now, captureMethod: found.capture_method,
    amountCents: found.amount, currency: found.currency, status: found.status, captureBeforeMs,
    amountCapturable: found.amount_capturable, amountReceived: found.amount_received,
    cancellationReason: found.cancellation_reason, canceledAtMs: found.canceled_at === null ? null : found.canceled_at * 1000,
  });
  return normalized.success ? normalized.data : null;
}
const stripe = (s: Scope) => new Stripe(s.config.key, { timeout: TIMEOUT_LIMITS.EXTERNAL_API, maxNetworkRetries: 0 });

export function ordinaryLiveBookingHoldAvailable(origin: string) {
  return configuration(origin) !== null;
}

/** A signed-in scope may request bank verification explicitly. Never attach
 * bank secrets to a quote, status read, or otherwise cacheable response. */
export async function readOrdinaryLiveBookingHoldIssuer(input: HoldInput, revision: number) {
  const target = scoped(input, Date.now());
  const key = process.env.CALMER_ORDINARY_STRIPE_LIVE_BOOKING_HOLD_PUBLISHABLE_KEY;
  if (!target?.attempt.intentId || !key || !/^pk_live_[A-Za-z0-9]{1,150}$/.test(key)
    || !isDeepStrictEqual(input.savedDispatch, target.dispatch)) return null;
  try {
    const raw = await stripe(target).paymentIntents.retrieve(target.attempt.intentId,
      { stripeAccount: target.config.account });
    const now = Date.now();
    if (!isDeepStrictEqual(scoped(input, now), target)
      || key !== process.env.CALMER_ORDINARY_STRIPE_LIVE_BOOKING_HOLD_PUBLISHABLE_KEY
      || evidence(raw, target, now)?.status !== 'requires_action' || raw.next_action?.type !== 'use_stripe_sdk'
      || typeof raw.client_secret !== 'string'
      || !raw.client_secret.startsWith(target.attempt.intentId + '_secret_')
      || raw.client_secret.length > 255) return null;
    return { outcome: 'verify_live_hold_with_bank', revision, amountCents: policy.amountCents,
      account: target.config.account, publishableKey: key, clientSecret: raw.client_secret } as const;
  } catch { return null; }
}

/** Read only: requires an already linked attempt and its exact durable dispatch. */
export async function readOrdinaryStripeLiveBookingHold(input: HoldInput) {
  const target = scoped(input, Date.now());
  if (!target?.attempt.intentId || !isDeepStrictEqual(input.savedDispatch, target.dispatch)) return null;
  try {
    const raw = await stripe(target).paymentIntents.retrieve(target.attempt.intentId, { expand: ['latest_charge'] },
      { stripeAccount: target.config.account });
    const now = Date.now();
    return isDeepStrictEqual(scoped(input, now), target) ? evidence(raw, target, now) : null;
  } catch { return null; }
}

/** Reconcile a lost authorization reply only after its exact claim was stored.
 * This path cannot create, capture, cancel, or guess between matching holds. */
export async function recoverOrdinaryStripeLiveBookingHold(input: HoldInput) {
  const now = Date.now();
  const target = scoped(input, now);
  if (!target || target.attempt.intentId !== null || target.attempt.captureBeforeMs !== null
    || !isDeepStrictEqual(input.savedDispatch, target.dispatch)) return null;
  const { stripeAccountId: stripeAccount, stripeCustomerId: customer } = target.booking.card;
  const created = { gte: Math.floor(target.attempt.claimedAtMs / 1000),
    lte: Math.floor(Math.min(now, target.attempt.claimedAtMs + 60_000) / 1000) };
  const fresh = () => isDeepStrictEqual(scoped(input, Date.now()), target);
  try {
    const account = await loadOrdinaryStripeCustomerLink({ userId: target.booking.userId, stripeAccountId: stripeAccount, mode: 'live' });
    if (account?.customerId !== customer || !fresh()) return null;
    const client = stripe(target);
    const selected = await findExactlyOneStripeHoldIntent(client, stripeAccount, customer, created, target.metadata, true);
    if (!selected || !fresh()) return null;
    const raw = await client.paymentIntents.retrieve(selected.id, { expand: ['latest_charge'] }, { stripeAccount });
    if (!fresh() || raw.id !== selected.id || raw.created !== selected.created) return null;
    return evidence(raw, target, Date.now());
  } catch { return null; }
}

/** The caller must atomically claim and read back this exact dispatch on the
 * unchanged owned row. Returning an existing dispatch is not sufficient.
 * There is no retry, capture, or cancellation here. The caller must persist the
 * returned intent identity and independently read it before admitting booking.
 */
export async function startOrdinaryStripeLiveBookingHold(input: HoldInput, claimDispatch: (expected: Dispatch) => Promise<unknown>,
  previous?: { savedAttempt: unknown; savedDispatch: unknown }) {
  const target = scoped(input, Date.now());
  if (!target || target.attempt.intentId !== null || target.attempt.captureBeforeMs !== null || input.savedDispatch !== undefined
    || (target.attempt.generation === 1 ? previous !== undefined : !previous)) return null;
  const fresh = () => Date.now() - target.attempt.claimedAtMs <= 60_000 && isDeepStrictEqual(scoped(input, Date.now()), target);
  const card = target.booking.card;
  try {
    if (!fresh()) return null;
    if (previous) {
      // Do not renew based on the timer or a caller-supplied provider result.
      const old = { ...input, savedAttempt: previous.savedAttempt, savedDispatch: previous.savedDispatch };
      const providerHold = await readOrdinaryStripeLiveBookingHold(old);
      const renewal = planOrdinaryVisitBookingHold({ ...old, providerHold, now: Date.now(), bookingState: 'confirmed' });
      if (renewal.outcome !== 'claim_authorization' || renewal.next.generation !== target.attempt.generation
        || renewal.next.bindingDigest !== target.digest) return null;
    }
    if (!fresh() || !await recheckOrdinaryBookedLiveCard(target.booking.userId, target.config.origin, card)
      || !fresh() || !isDeepStrictEqual(await claimDispatch(target.dispatch), target.dispatch) || !fresh()) return null;
    const returnUrl = new URL('/my-visits', target.config.origin);
    returnUrl.searchParams.set('visit', target.booking.visitId);
    const raw = await stripe(target).paymentIntents.create({
      amount: policy.amountCents, currency: policy.currency, capture_method: 'manual', confirmation_method: 'automatic',
      customer: card.stripeCustomerId, payment_method: card.paymentMethodId, payment_method_types: ['card'],
      confirm: true, metadata: target.metadata, expand: ['latest_charge'],
      ...(previous ? { off_session: true } : { use_stripe_sdk: true, return_url: returnUrl.href }),
    }, { stripeAccount: target.config.account, idempotencyKey: ordinaryBookingHoldRequestKey(target.digest, target.attempt.generation) });
    return fresh() ? evidence(raw, target, Date.now()) : null;
  } catch { return null; }
}


// A different dispatch from authorization or ordinary automatic-card checkout.
export const ordinaryLiveHoldFinalCaptureKey = 'operationalOrdinaryLiveHoldFinalCapture';
const captureInput = z.object({ revision: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER - 1),
  totalCents: z.number().int().positive().max(policy.amountCents), authorizeExactCharge: z.literal(true) }).strict();
export const ordinaryLiveHoldReplacementKey = 'operationalOrdinaryLiveHoldReplacement';
export const ordinaryLiveHoldReplacementInput = captureInput.extend({
  totalCents: z.number().int().min(policy.amountCents + 1).max(Number.MAX_SAFE_INTEGER),
  acknowledgeHoldOverlap: z.literal(true),
}).strict();
const atMs = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const captureDispatch = z.object({
  kind: z.literal('ordinary_live_hold_final_capture_v1'),
  bindingDigest: ordinaryBookingHoldEvidence.shape.bindingDigest,
  generation: ordinaryBookingHoldEvidence.shape.generation,
  intentId, deadlineMs: atMs, revision: captureInput.shape.revision, approvedAtMs: atMs,
  basis: ordinaryVisitPaymentApprovalBasis, dispatchedAtMs: atMs,
}).strict();
type CaptureDispatch = z.infer<typeof captureDispatch>;
export const ordinaryLiveHoldPaidWitnessKey = 'operationalOrdinaryLiveHoldPaidWitness';
const captureWitness = z.object({
  kind: z.literal('ordinary_live_hold_paid_witness_v1'),
  bindingDigest: captureDispatch.shape.bindingDigest,
  generation: captureDispatch.shape.generation,
  intentId, chargeId: z.string().regex(/^ch_[A-Za-z0-9]{1,120}$/),
  stripeAccountId: ordinaryBookingHoldEvidence.shape.card.shape.stripeAccountId,
  totalCents: captureInput.shape.totalCents, currency: z.literal(policy.currency),
  dispatchedAtMs: atMs, verifiedAtMs: atMs,
}).strict();

const captureEnabled = () => process.env.CALMER_ORDINARY_STRIPE_LIVE_BOOKING_HOLD_CAPTURE_ENABLED === 'true';

const replacementEnabled = () => process.env.CALMER_ORDINARY_STRIPE_LIVE_BOOKING_HOLD_REPLACEMENT_ENABLED === 'true';
export const ordinaryLiveHoldCaptureEnabled = (origin: string) =>
  (captureEnabled() || replacementEnabled()) && Boolean(configuration(origin));

function captureScope(row: ReceiptRow, ownerId: string, origin: string, requested: unknown, now: number,
  lane: 'existing' | 'replacement' = 'existing') {
  const isReplacement = lane === 'replacement';
  const selected = (isReplacement ? ordinaryLiveHoldReplacementInput : captureInput).safeParse(requested);
  const enabled = isReplacement ? replacementEnabled() : captureEnabled();
  const context = row.intake_context;
  const conflicting = [ordinaryPaymentStageKey, ordinaryUnconfirmedStripeKey, ordinaryFinalPaymentAuthorizationKey,
    confirmationDispatchKey, ordinaryPaidWitnessKey,
    ...(isReplacement ? [ordinaryLiveHoldFinalCaptureKey, ordinaryLiveHoldPaidWitnessKey] : [ordinaryLiveHoldReplacementKey])];
  if (!enabled || !selected.success || conflicting.some(key => Object.prototype.hasOwnProperty.call(context, key))) return null;
  const review = ordinaryVisitPaymentReview(row, ownerId, now);
  if (!review || !review.approvedAt || review.view.approval !== 'approved' || review.view.revision !== selected.data.revision
    || review.basis.totalCents !== selected.data.totalCents) return null;
  const card = readOrdinaryBookedLiveCard(context, review.terms);
  if (!card) return null;
  const input = { origin, ownerId, currentBooking: { visitId: row.id, userId: row.user_id, proposalId: review.basis.bookingId,
    quoteRevision: review.basis.approvalRevision, startsAtMs: Date.parse(row.visit_scheduled_start), card },
    savedConsent: context[ordinaryLiveBookingHoldConsentKey], savedAttempt: context[ordinaryLiveBookingHoldAttemptKey],
    savedDispatch: context[ordinaryLiveBookingHoldDispatchKey] };
  // A correctly frozen travel cancellation can occur before the reserved start.
  const target = scoped(input, now, review.view.travelCancellation && now < input.currentBooking.startsAtMs ? 'booking' : 'checkout');
  if (!target?.attempt.intentId || !target.attempt.captureBeforeMs || !isDeepStrictEqual(target.dispatch, input.savedDispatch)) return null;
  const approvedAtMs = Date.parse(review.approvedAt);
  const binding = { kind: 'ordinary_live_hold_final_capture_v1', ...target.dispatch, intentId: target.attempt.intentId,
    deadlineMs: target.attempt.captureBeforeMs, revision: review.view.revision, approvedAtMs, basis: review.basis } as const;
  return { target, input, binding, ...(review.view.travelCancellation ? { verifiedTravelCancellation: true as const } : {}) };
}
type CaptureScope = NonNullable<ReturnType<typeof captureScope>>;

const captured = liveIntent.omit({ latest_charge: true }).extend({
  amount: z.number().int().positive().max(policy.amountCents), amount_received: captureInput.shape.totalCents,
  status: z.literal('succeeded'), amount_capturable: z.literal(0), cancellation_reason: z.null(), canceled_at: z.null(),
  latest_charge: liveCharge.omit({ payment_method_details: true }).extend({
    id: z.string().regex(/^ch_[A-Za-z0-9]{1,120}$/),
    amount: z.number().int().positive().max(policy.amountCents), amount_captured: captureInput.shape.totalCents,
    captured: z.literal(true), disputed: z.literal(false), refunded: z.literal(false),
    paid: z.literal(true), status: z.literal('succeeded'),
  }),
});

function verifiedLiveHoldCapture(raw: unknown, scope: CaptureScope, dispatch: CaptureDispatch, now: number) {
  const settled = captured.safeParse(raw);
  if (!settled.success) return null;
  const result = settled.data;
  const { binding, target } = scope;
  const card = target.booking.card;
  const totalCents = binding.basis.totalCents;
  const charge = result.latest_charge;
  if (result.id !== binding.intentId || result.customer !== card.stripeCustomerId || result.payment_method !== card.paymentMethodId
    || !isDeepStrictEqual(result.metadata, target.metadata) || result.amount_received !== totalCents
    || (result.amount !== policy.amountCents && result.amount !== totalCents)
    || charge.payment_intent !== binding.intentId || charge.customer !== card.stripeCustomerId || charge.payment_method !== card.paymentMethodId
    || (charge.amount !== policy.amountCents && charge.amount !== totalCents) || charge.amount_captured !== totalCents) return null;
  return captureWitness.parse({
    kind: 'ordinary_live_hold_paid_witness_v1', bindingDigest: binding.bindingDigest, generation: binding.generation,
    intentId: result.id, chargeId: charge.id, stripeAccountId: target.config.account, totalCents,
    currency: policy.currency, dispatchedAtMs: dispatch.dispatchedAtMs, verifiedAtMs: now,
  });
}

function exactStoredCapture(row: ReceiptRow, scope: CaptureScope, now: number) {
  const saved = captureDispatch.safeParse(row.intake_context[ordinaryLiveHoldFinalCaptureKey]);
  if (!saved.success) return null;
  const { dispatchedAtMs, ...binding } = saved.data;
  return dispatchedAtMs >= binding.approvedAtMs && dispatchedAtMs < binding.deadlineMs && dispatchedAtMs <= now
    && isDeepStrictEqual(binding, scope.binding) ? saved.data : null;
}

/** Read only: the auth-scoped caller supplies the current row containing the exact
 * durable capture dispatch. Uncertain results never trigger another capture. */
export async function readOrdinaryStripeLiveBookingHoldCaptureWitness(row: ReceiptRow, ownerId: string, origin: string, requested: unknown) {
  if (Object.prototype.hasOwnProperty.call(row.intake_context, ordinaryLiveHoldReplacementKey)) {
    return readOrdinaryLiveHoldReplacementSettlement(row, ownerId, origin, requested);
  }
  const now = Date.now();
  const scope = captureScope(row, ownerId, origin, requested, now);
  const dispatch = scope && exactStoredCapture(row, scope, now);
  if (!scope || !dispatch) return null;
  try {
    const raw = await stripe(scope.target).paymentIntents.retrieve(scope.binding.intentId, { expand: ['latest_charge'] },
      { stripeAccount: scope.target.config.account });
    const readAt = Date.now();
    return isDeepStrictEqual(captureScope(row, ownerId, origin, requested, readAt), scope)
      ? verifiedLiveHoldCapture(raw, scope, dispatch, readAt) : null;
  } catch { return null; }
}

export async function readOrdinaryStripeLiveBookingHoldCapture(row: ReceiptRow, ownerId: string, origin: string, requested: unknown) {
  const verified = await readOrdinaryStripeLiveBookingHoldCaptureWitness(row, ownerId, origin, requested);
  return verified ? { outcome: 'live_hold_capture_verified', totalCents: verified.totalCents, currency: verified.currency } as const : null;
}

function matchedHoldCaptureWitness(row: ReceiptRow, ownerId: string, origin: string, witness: unknown, now: number) {
  if (Object.prototype.hasOwnProperty.call(row.intake_context, ordinaryLiveHoldReplacementKey)) {
    return matchedReplacementWitness(row, ownerId, origin, witness, now);
  }
  const parsed = captureWitness.safeParse(witness);
  const dispatch = captureDispatch.safeParse(row.intake_context[ordinaryLiveHoldFinalCaptureKey]);
  if (!parsed.success || !dispatch.success) return null;
  const data = parsed.data;
  const requested = { revision: dispatch.data.revision, totalCents: dispatch.data.basis.totalCents, authorizeExactCharge: true };
  const scope = captureScope(row, ownerId, origin, requested, now);
  const exact = scope && exactStoredCapture(row, scope, now);
  if (!scope || !exact || data.intentId !== exact.intentId || data.bindingDigest !== exact.bindingDigest
    || data.generation !== exact.generation || data.dispatchedAtMs !== exact.dispatchedAtMs
    || data.totalCents !== exact.basis.totalCents || data.stripeAccountId !== scope.target.config.account
    || data.verifiedAtMs < exact.dispatchedAtMs || data.verifiedAtMs > now) return null;
  return { witness: data, basis: exact.basis, revision: exact.revision, card: scope.target.booking.card, requested };
}

/** Internal verified binding used by the existing separate-tip adapter. */
export function readOrdinaryLiveHoldPaidTipBase(row: ReceiptRow, ownerId: string, origin: string, now: number) {
  return matchedHoldCaptureWitness(row, ownerId, origin, row.intake_context[ordinaryLiveHoldPaidWitnessKey], now);
}

/** Read immutable paid-at-checkout receipt evidence. No provider access or mutations. */
export function readOrdinaryLiveHoldPaidCheckout(row: ReceiptRow, ownerId: string, origin: string, now: number) {
  const result = matchedHoldCaptureWitness(row, ownerId, origin, row.intake_context[ordinaryLiveHoldPaidWitnessKey], now);
  return result ? { basis: result.basis, revision: result.revision } : null;
}

/** Use only with a fresh independent provider witness obtained by the server.
 * Caller must CAS the exact owned row and read it back before reporting paid.
 */
export function planOrdinaryLiveHoldPaidWitness(row: ReceiptRow, ownerId: string, origin: string, observed: unknown, now: number) {
  const verified = matchedHoldCaptureWitness(row, ownerId, origin, observed, now);
  if (!verified) return null;
  const context = row.intake_context;
  if (Object.prototype.hasOwnProperty.call(context, ordinaryLiveHoldPaidWitnessKey)) {
    const existing = matchedHoldCaptureWitness(row, ownerId, origin, context[ordinaryLiveHoldPaidWitnessKey], now);
    if (!existing || existing.witness.verifiedAtMs > verified.witness.verifiedAtMs
      || !isDeepStrictEqual({ ...existing.witness, verifiedAtMs: verified.witness.verifiedAtMs }, verified.witness)) return null;
    return { state: 'unchanged' } as const;
  }
  return { state: 'new', next: { ...context, [ordinaryLiveHoldPaidWitnessKey]: verified.witness } } as const;
}

/** Auth-scoped caller must CAS a freshly won exact dispatch and return the
 * independently reread row, preserving every other part of the frozen checkout.
 * Over-policy totals and competing intents fail closed; no replacement is created.
 */
export async function captureOrdinaryStripeLiveBookingHold(row: ReceiptRow, ownerId: string, origin: string, requested: unknown,
  claimDispatch: (expected: CaptureDispatch) => Promise<ReceiptRow | null>) {
  const scope = captureScope(row, ownerId, origin, requested, Date.now());
  if (!scope || Object.prototype.hasOwnProperty.call(row.intake_context, ordinaryLiveHoldFinalCaptureKey)) return null;
  const { target, binding } = scope;
  const stripeClient = stripe(target);
  const stripeAccount = target.config.account;
  try {
    const raw = await stripeClient.paymentIntents.retrieve(binding.intentId, { expand: ['latest_charge'] }, { stripeAccount });
    const now = Date.now();
    if (!isDeepStrictEqual(captureScope(row, ownerId, origin, requested, now), scope)) return null;
    const plan = planOrdinaryBookingHoldCheckout({ ...scope.input, verifiedTravelCancellation: scope.verifiedTravelCancellation, now, providerHold: evidence(raw, target, now),
      checkout: { approvedBasis: binding.basis, approvedAtMs: binding.approvedAtMs,
        authorizedTotalCents: binding.basis.totalCents, settlementState: 'none' } });
    if (plan.outcome !== 'capture_existing_hold') return null;
    const dispatch = captureDispatch.parse({ ...binding, dispatchedAtMs: now });
    const saved = await claimDispatch(dispatch);
    const claimedAt = Date.now();
    if (!saved || saved.id !== row.id || saved.user_id !== row.user_id || saved.email !== row.email
      || saved.visit_scheduled_start !== row.visit_scheduled_start || saved.visit_scheduled_end !== row.visit_scheduled_end
      || saved.visit_change_request !== row.visit_change_request
      || !isDeepStrictEqual(saved.intake_context, { ...row.intake_context, [ordinaryLiveHoldFinalCaptureKey]: dispatch })
      || !isDeepStrictEqual(captureScope(saved, ownerId, origin, requested, claimedAt), scope)
      || claimedAt >= Math.min(binding.deadlineMs, now + 60_000)) return null;
    await stripeClient.paymentIntents.capture(binding.intentId,
      { amount_to_capture: plan.totalCents, final_capture: true },
      { stripeAccount, idempotencyKey: ordinaryBookingHoldRequestKey(binding.bindingDigest, binding.generation) + ':live-final-capture' });
    return readOrdinaryStripeLiveBookingHoldCapture(saved, ownerId, origin, requested);
  } catch { return null; }
}

/** Safe UI capability; does not verify charge or reveal authorization identifiers. */
export function ordinaryLiveHoldCaptureAvailability(row: ReceiptRow, ownerId: string, origin: string,
  revision: number, totalCents: number, now: number) {
  const scope = captureScope(row, ownerId, origin, { revision, totalCents, authorizeExactCharge: true }, now);
  if (!scope) return null;
  if (Object.prototype.hasOwnProperty.call(row.intake_context, ordinaryLiveHoldFinalCaptureKey)) {
    return exactStoredCapture(row, scope, now) ? 'check_payment' as const : null;
  }
  return now < scope.binding.deadlineMs ? 'ready_to_pay' as const : null;
}


const replacementRecord = captureDispatch.omit({ kind: true }).extend({
  kind: z.literal('ordinary_live_hold_replacement_v1'),
  overlapAcknowledged: z.literal(true),
  replacementIntentId: intentId.nullable(),
  replacementDeadlineMs: atMs.nullable(),
  releaseDispatchedAtMs: atMs.nullable(),
  originalReleasedAtMs: atMs.nullable(),
  captureDispatchedAtMs: atMs.nullable(),
}).strict();
type ReplacementRecord = z.infer<typeof replacementRecord>;
type ReplacementClaim = (next: ReplacementRecord) => Promise<ReceiptRow | null>;

function replacementBinding(scope: CaptureScope) {
  return { ...scope.binding, kind: 'ordinary_live_hold_replacement_v1', overlapAcknowledged: true } as const;
}

function readReplacementRecord(row: ReceiptRow, scope: CaptureScope, now: number) {
  const parsed = replacementRecord.safeParse(row.intake_context[ordinaryLiveHoldReplacementKey]);
  if (!parsed.success) return null;
  const { dispatchedAtMs, replacementIntentId, replacementDeadlineMs, releaseDispatchedAtMs, originalReleasedAtMs,
    captureDispatchedAtMs, ...binding } = parsed.data;
  if (!isDeepStrictEqual(binding, replacementBinding(scope)) || dispatchedAtMs < binding.approvedAtMs
    || dispatchedAtMs >= binding.deadlineMs || dispatchedAtMs > now || replacementIntentId === binding.intentId
    || (!replacementIntentId && replacementDeadlineMs !== null) || (replacementDeadlineMs !== null && replacementDeadlineMs <= dispatchedAtMs)
    || (releaseDispatchedAtMs !== null && (!replacementIntentId || !replacementDeadlineMs || releaseDispatchedAtMs < dispatchedAtMs
      || releaseDispatchedAtMs > now || releaseDispatchedAtMs >= replacementDeadlineMs))
    || (originalReleasedAtMs !== null && (releaseDispatchedAtMs === null
      || originalReleasedAtMs < Math.floor(releaseDispatchedAtMs / 1000) * 1000 || originalReleasedAtMs > now))
    || (captureDispatchedAtMs !== null && (originalReleasedAtMs === null || releaseDispatchedAtMs === null
      || !replacementDeadlineMs || captureDispatchedAtMs < Math.max(originalReleasedAtMs, releaseDispatchedAtMs)
      || captureDispatchedAtMs >= replacementDeadlineMs || captureDispatchedAtMs > now))) return null;
  return parsed.data;
}

const replacementAmount = ordinaryLiveHoldReplacementInput.shape.totalCents;
const liveReplacementCharge = liveCharge.extend({ amount: replacementAmount });
const liveReplacementIntent = liveIntent.extend({ amount: replacementAmount });
const replacementCaptured = captured.extend({
  amount: replacementAmount, amount_received: replacementAmount,
  latest_charge: captured.shape.latest_charge.extend({ amount: replacementAmount, amount_captured: replacementAmount }),
});
function replacementOperationKey(scope: CaptureScope, record: ReplacementRecord) {
  return 'calmer-live-replacement-v1:' + createHash('sha256').update(JSON.stringify([
    scope.target.config.account, record.bindingDigest, record.generation, record.intentId, record.basis,
    record.revision, record.approvedAtMs, record.dispatchedAtMs,
  ])).digest('hex');
}
const replacementMetadata = (scope: CaptureScope, record: ReplacementRecord) => ({
  calmer_purpose: 'ordinary_booking_hold_replacement_live_v1',
  calmer_hold_replacement_key: replacementOperationKey(scope, record),
});
function exactReplacementIdentity(data: { id: string; customer: string; payment_method: string; amount: number; metadata: unknown },
  scope: CaptureScope, record: ReplacementRecord) {
  const card = scope.target.booking.card;
  return data.id !== record.intentId && (!record.replacementIntentId || data.id === record.replacementIntentId)
    && data.customer === card.stripeCustomerId && data.payment_method === card.paymentMethodId
    && data.amount === record.basis.totalCents && isDeepStrictEqual(data.metadata, replacementMetadata(scope, record));
}

function normalizedReplacement(raw: unknown, scope: CaptureScope, record: ReplacementRecord, now: number) {
  const result = liveReplacementIntent.safeParse(raw);
  if (!result.success || !exactReplacementIdentity(result.data, scope, record)) return null;
  const found = result.data;
  if (found.status === 'requires_action' && found.amount_capturable === 0
    && found.canceled_at === null && found.cancellation_reason === null && record.replacementDeadlineMs === null) {
    return { intentId: found.id, deadlineMs: null };
  }
  const charge = liveReplacementCharge.safeParse(found.latest_charge);
  const amount = record.basis.totalCents;
  if (found.status !== 'requires_capture' || found.amount_capturable !== amount || found.canceled_at !== null || found.cancellation_reason !== null
    || !charge.success || charge.data.payment_intent !== found.id || charge.data.customer !== found.customer
    || charge.data.payment_method !== found.payment_method || charge.data.amount !== amount) return null;
  const deadlineMs = charge.data.payment_method_details.card.capture_before * 1000;
  return deadlineMs > now && (record.replacementDeadlineMs === null || deadlineMs === record.replacementDeadlineMs)
    ? { intentId: found.id, deadlineMs } : null;
}

function replacementClient(scope: CaptureScope) {
  const client = stripe(scope.target);
  const stripeAccount = scope.target.config.account;
  const retrieve = (id: string) => client.paymentIntents.retrieve(id, { expand: ['latest_charge'] }, { stripeAccount });
  return { client, stripeAccount, retrieve };
}

async function wonReplacementClaim(row: ReceiptRow, scope: CaptureScope, requested: unknown,
  next: ReplacementRecord, claim: ReplacementClaim) {
  const saved = await claim(next);
  const now = Date.now();
  if (!saved || saved.id !== row.id || saved.user_id !== row.user_id || saved.email !== row.email
    || saved.visit_scheduled_start !== row.visit_scheduled_start || saved.visit_scheduled_end !== row.visit_scheduled_end
    || saved.visit_change_request !== row.visit_change_request
    || !isDeepStrictEqual(saved.intake_context, { ...row.intake_context, [ordinaryLiveHoldReplacementKey]: next })
    || !isDeepStrictEqual(captureScope(saved, scope.target.config.ownerId, scope.target.config.origin, requested, now, 'replacement'), scope)
    || !isDeepStrictEqual(readReplacementRecord(saved, scope, now), next)) return null;
  return saved;
}

function replacementPlan(scope: CaptureScope, providerHold: unknown, now: number) {
  const { basis, approvedAtMs } = scope.binding;
  return planOrdinaryBookingHoldCheckout({ ...scope.input, verifiedTravelCancellation: scope.verifiedTravelCancellation, providerHold, now, checkout: {
    approvedBasis: basis, approvedAtMs, authorizedTotalCents: basis.totalCents, settlementState: 'none',
  } });
}

function releasedOriginal(raw: unknown, scope: CaptureScope, record: ReplacementRecord, now: number) {
  const result = evidence(raw, scope.target, now);
  if (!result || record.releaseDispatchedAtMs === null || result.status !== 'canceled' || result.amountCapturable !== 0
    || result.amountReceived !== 0 || result.canceledAtMs === null || !result.cancellationReason
    || result.canceledAtMs < Math.floor(record.releaseDispatchedAtMs / 1000) * 1000 || result.canceledAtMs > now
    || (record.originalReleasedAtMs !== null && record.originalReleasedAtMs !== result.canceledAtMs)) return null;
  return result.canceledAtMs;
}

/** Replace the whole hold, never just the difference. Caller must win and
 * independently read the exact CAS in claim; returned progress is not paid.
 */
export async function startOrdinaryLiveHoldReplacement(row: ReceiptRow, ownerId: string, origin: string, requested: unknown,
  claim: ReplacementClaim) {
  const scope = captureScope(row, ownerId, origin, requested, Date.now(), 'replacement');
  if (!scope || Object.prototype.hasOwnProperty.call(row.intake_context, ordinaryLiveHoldReplacementKey)) return null;
  try {
    const { client, stripeAccount, retrieve } = replacementClient(scope);
    const raw = await retrieve(scope.binding.intentId);
    const now = Date.now();
    const fresh = () => isDeepStrictEqual(captureScope(row, ownerId, origin, requested, Date.now(), 'replacement'), scope);
    const planned = replacementPlan(scope, evidence(raw, scope.target, now), now);
    if (planned.outcome !== 'authorize_replacement' || !fresh()) return null;
    const card = scope.target.booking.card;
    if (!await recheckOrdinaryBookedLiveCard(row.user_id, origin, card) || !fresh()) return null;
    const record = replacementRecord.parse({ ...replacementBinding(scope), dispatchedAtMs: Date.now(),
      replacementIntentId: null, replacementDeadlineMs: null, releaseDispatchedAtMs: null,
      originalReleasedAtMs: null, captureDispatchedAtMs: null });
    if (!await wonReplacementClaim(row, scope, requested, record, claim)
      || Date.now() >= Math.min(record.deadlineMs, now + 60_000)) return null;
    const returnUrl = new URL('/my-visits', origin);
    returnUrl.searchParams.set('visit', row.id);
    const replacement = await client.paymentIntents.create({
      customer: card.stripeCustomerId, payment_method: card.paymentMethodId, payment_method_types: ['card'],
      amount: record.basis.totalCents, currency: policy.currency, capture_method: 'manual', confirmation_method: 'automatic',
      metadata: replacementMetadata(scope, record), confirm: true, use_stripe_sdk: true, return_url: returnUrl.href, expand: ['latest_charge'],
    }, { stripeAccount, idempotencyKey: replacementOperationKey(scope, record) });
    const checked = fresh() && normalizedReplacement(replacement, scope, record, Date.now());
    return checked ? { ...record, replacementIntentId: checked.intentId, replacementDeadlineMs: checked.deadlineMs } : null;
  } catch { return null; }
}

/** Reconcile an unlinked intent, or a now-completed bank challenge; no retries
 * or additional authorizations. Exact bounded search fails closed on ambiguity.
 */
export async function readOrdinaryLiveHoldReplacementAuthorization(row: ReceiptRow, ownerId: string, origin: string, requested: unknown) {
  const now = Date.now();
  const scope = captureScope(row, ownerId, origin, requested, now, 'replacement');
  const record = scope && readReplacementRecord(row, scope, now);
  if (!scope || !record || record.releaseDispatchedAtMs !== null) return null;
  try {
    const { client, stripeAccount, retrieve } = replacementClient(scope);
    const customer = scope.target.booking.card.stripeCustomerId;
    if (!await recheckOrdinaryBookedLiveCard(row.user_id, origin, scope.target.booking.card)) return null;
    const selected = record.replacementIntentId ? null : await findExactlyOneStripeHoldIntent(client, stripeAccount, customer, {
      gte: Math.floor(record.dispatchedAtMs / 1000), lte: Math.floor(Math.min(now, record.dispatchedAtMs + 60_000) / 1000),
    }, replacementMetadata(scope, record), true);
    const identity = record.replacementIntentId ?? selected?.id;
    if (!identity) return null;
    const raw = await retrieve(identity);
    const seen = Date.now();
    if (!isDeepStrictEqual(captureScope(row, ownerId, origin, requested, seen, 'replacement'), scope)
      || raw.id !== identity || (selected && raw.created !== selected.created)) return null;
    const checked = normalizedReplacement(raw, scope, record, seen);
    return checked ? { ...record, replacementIntentId: checked.intentId, replacementDeadlineMs: checked.deadlineMs } : null;
  } catch { return null; }
}

/** Claim release once, and independently verify the original is canceled and
 * collected nothing. Existing dispatch is read-only, even after lost reply.
 */
export async function releaseOrdinaryLiveHoldForReplacement(row: ReceiptRow, ownerId: string, origin: string, requested: unknown,
  claim: ReplacementClaim) {
  const now = Date.now();
  const scope = captureScope(row, ownerId, origin, requested, now, 'replacement');
  const record = scope && readReplacementRecord(row, scope, now);
  if (!scope || !record?.replacementIntentId || !record.replacementDeadlineMs || record.captureDispatchedAtMs !== null) return null;
  try {
    const { client, stripeAccount, retrieve } = replacementClient(scope);
    const fresh = () => isDeepStrictEqual(captureScope(row, ownerId, origin, requested, Date.now(), 'replacement'), scope);
    let released = record;
    if (record.releaseDispatchedAtMs === null) {
      const raw = await retrieve(record.replacementIntentId);
      const original = await retrieve(record.intentId);
      const seen = Date.now();
      if (!fresh() || seen - now > 60_000 || !normalizedReplacement(raw, scope, record, seen)?.deadlineMs
        || replacementPlan(scope, evidence(original, scope.target, seen), seen).outcome !== 'authorize_replacement') return null;
      released = { ...record, releaseDispatchedAtMs: seen };
      if (!await wonReplacementClaim(row, scope, requested, released, claim)
        || Date.now() >= Math.min(record.deadlineMs, record.replacementDeadlineMs, now + 60_000)) return null;
      // Cancellation cannot settle a hold. Only independent read below is evidence.
      try { await client.paymentIntents.cancel(record.intentId, { cancellation_reason: 'requested_by_customer' },
        { stripeAccount, idempotencyKey: replacementOperationKey(scope, record) + ':release-original' }); } catch { /* read only */ }
    }
    const raw = await retrieve(record.intentId);
    const checked = fresh() && releasedOriginal(raw, scope, released, Date.now());
    return checked ? { ...released, originalReleasedAtMs: checked } : null;
  } catch { return null; }
}

/** Read verified replacement payment only if the original is independently
 * confirmed released, exactly $0 collected, and this capture was durably claimed.
 */
export async function readOrdinaryLiveHoldReplacementSettlement(row: ReceiptRow, ownerId: string, origin: string, requested: unknown) {
  const now = Date.now();
  const scope = captureScope(row, ownerId, origin, requested, now, 'replacement');
  const record = scope && readReplacementRecord(row, scope, now);
  if (!scope || !record?.replacementIntentId || !record.captureDispatchedAtMs || !record.originalReleasedAtMs) return null;
  try {
    const { retrieve } = replacementClient(scope);
    const original = await retrieve(record.intentId);
    const raw = await retrieve(record.replacementIntentId);
    const readAt = Date.now();
    const parsed = replacementCaptured.safeParse(raw);
    if (!isDeepStrictEqual(captureScope(row, ownerId, origin, requested, readAt, 'replacement'), scope)
      || !releasedOriginal(original, scope, record, readAt) || !parsed.success || !exactReplacementIdentity(parsed.data, scope, record)) return null;
    const value = parsed.data;
    const charge = value.latest_charge;
    const totalCents = record.basis.totalCents;
    if (value.amount_received !== totalCents || charge.amount !== totalCents || charge.amount_captured !== totalCents
      || charge.payment_intent !== value.id || charge.customer !== value.customer || charge.payment_method !== value.payment_method) return null;
    return replacementWitness.parse({ kind: 'ordinary_live_hold_replacement_paid_witness_v1', intentId: value.id, chargeId: charge.id,
      stripeAccountId: scope.target.config.account, operationKey: replacementOperationKey(scope, record),
      bindingDigest: record.bindingDigest, generation: record.generation,
      totalCents, currency: policy.currency, dispatchedAtMs: record.captureDispatchedAtMs, verifiedAtMs: readAt });
  } catch { return null; }
}

export async function captureOrdinaryLiveHoldReplacement(row: ReceiptRow, ownerId: string, origin: string, requested: unknown,
  claim: ReplacementClaim) {
  const now = Date.now();
  const scope = captureScope(row, ownerId, origin, requested, now, 'replacement');
  const record = scope && readReplacementRecord(row, scope, now);
  if (!scope || !record?.replacementIntentId || !record.replacementDeadlineMs || !record.originalReleasedAtMs
    || record.captureDispatchedAtMs !== null) return null;
  try {
    const { client, stripeAccount, retrieve } = replacementClient(scope);
    const original = await retrieve(record.intentId);
    const raw = await retrieve(record.replacementIntentId);
    const checkedAt = Date.now();
    if (!isDeepStrictEqual(captureScope(row, ownerId, origin, requested, checkedAt, 'replacement'), scope)
      || checkedAt - now > 60_000 || !releasedOriginal(original, scope, record, checkedAt)
      || !normalizedReplacement(raw, scope, record, checkedAt)?.deadlineMs) return null;
    const saved = await wonReplacementClaim(row, scope, requested, { ...record, captureDispatchedAtMs: checkedAt }, claim);
    if (!saved || Date.now() >= Math.min(record.replacementDeadlineMs, now + 60_000)) return null;
    try { await client.paymentIntents.capture(record.replacementIntentId, {
      amount_to_capture: record.basis.totalCents, final_capture: true,
    }, { stripeAccount, idempotencyKey: replacementOperationKey(scope, record) + ':capture-replacement' }); } catch { /* read only */ }
    return readOrdinaryLiveHoldReplacementSettlement(saved, ownerId, origin, requested);
  } catch { return null; }
}

/** Privileged receipt caller only. This reads a challenge for the already
 * linked replacement, with no server-side confirmation or original release. */
export async function readOrdinaryLiveHoldReplacementIssuerHandoff(row: ReceiptRow, ownerId: string, origin: string, requested: unknown) {
  const now = Date.now();
  const scope = captureScope(row, ownerId, origin, requested, now, 'replacement');
  const record = scope && readReplacementRecord(row, scope, now);
  const key = () => process.env.CALMER_ORDINARY_STRIPE_LIVE_BOOKING_HOLD_REPLACEMENT_ISSUER_ENABLED === 'true'
    ? process.env.CALMER_ORDINARY_STRIPE_LIVE_BOOKING_HOLD_PUBLISHABLE_KEY : undefined;
  const publishableKey = key();
  if (!scope || !record?.replacementIntentId || record.replacementDeadlineMs !== null || !publishableKey
    || !/^pk_live_[A-Za-z0-9]+$/.test(publishableKey)) return null;
  try {
    const raw = await replacementClient(scope).retrieve(record.replacementIntentId);
    const seen = Date.now();
    const identity = normalizedReplacement(raw, scope, record, seen);
    if (identity?.intentId !== record.replacementIntentId || identity.deadlineMs !== null
      || !isDeepStrictEqual(captureScope(row, ownerId, origin, requested, seen, 'replacement'), scope)
      || key() !== publishableKey || raw.next_action?.type !== 'use_stripe_sdk'
      || !raw.client_secret?.startsWith(record.replacementIntentId + '_secret_')) return null;
    const handoff = stripeIssuerVerificationResult.safeParse({ outcome: 'verify_with_bank', account: scope.target.config.account,
      clientSecret: raw.client_secret, publishableKey, revision: record.revision, totalCents: record.basis.totalCents });
    return handoff.success ? handoff.data : null;
  } catch { return null; }
}

const replacementWitness = captureWitness.extend({
  kind: z.literal('ordinary_live_hold_replacement_paid_witness_v1'), totalCents: replacementAmount,
  operationKey: z.string().regex(/^calmer-live-replacement-v1:[a-f0-9]{64}$/),
}).strict();

function matchedReplacementWitness(row: ReceiptRow, ownerId: string, origin: string, witness: unknown, now: number) {
  const parsed = replacementWitness.safeParse(witness);
  const linked = replacementRecord.safeParse(row.intake_context[ordinaryLiveHoldReplacementKey]);
  if (!parsed.success || !linked.success) return null;
  const requested = { revision: linked.data.revision, totalCents: linked.data.basis.totalCents, authorizeExactCharge: true,
    acknowledgeHoldOverlap: true } as const;
  const scope = captureScope(row, ownerId, origin, requested, now, 'replacement');
  const record = scope && readReplacementRecord(row, scope, now);
  const data = parsed.data;
  if (!scope || !record?.captureDispatchedAtMs || data.intentId !== record.replacementIntentId
    || data.bindingDigest !== record.bindingDigest || data.generation !== record.generation
    || data.operationKey !== replacementOperationKey(scope, record) || data.stripeAccountId !== scope.target.config.account
    || data.totalCents !== record.basis.totalCents || data.dispatchedAtMs !== record.captureDispatchedAtMs
    || data.verifiedAtMs < data.dispatchedAtMs || data.verifiedAtMs > now) return null;
  return { witness: data, basis: record.basis, revision: record.revision, card: scope.target.booking.card, requested };
}

/** Owned receipt projection; never reads or exposes raw Stripe information. */
export function ordinaryLiveHoldReplacementAvailability(row: ReceiptRow, ownerId: string, origin: string,
  revision: number, totalCents: number, now: number) {
  const scope = captureScope(row, ownerId, origin, { revision, totalCents, authorizeExactCharge: true,
    acknowledgeHoldOverlap: true }, now, 'replacement');
  if (!scope) return null;
  if (!Object.prototype.hasOwnProperty.call(row.intake_context, ordinaryLiveHoldReplacementKey)) {
    return now < scope.binding.deadlineMs ? 'authorize' as const : 'needs_attention' as const;
  }
  const record = readReplacementRecord(row, scope, now);
  if (!record) return 'needs_attention' as const;
  if (record.captureDispatchedAtMs) return 'check_payment' as const;
  if (!record.replacementIntentId) return 'check_authorization' as const;
  if (!record.replacementDeadlineMs) return 'verify_bank' as const;
  if (record.replacementDeadlineMs <= now || (!record.originalReleasedAtMs && record.deadlineMs <= now)) return 'needs_attention' as const;
  return record.releaseDispatchedAtMs && !record.originalReleasedAtMs ? 'check_payment' as const : 'ready_to_pay' as const;
}

export const ordinaryLiveBookingHoldReleaseEnabled = (origin: string) =>
  process.env.CALMER_ORDINARY_STRIPE_LIVE_BOOKING_HOLD_RELEASE_ENABLED === 'true' && ordinaryLiveBookingHoldAvailable(origin);

/** The authenticated cancellation orchestrator supplies an exact booked scope
 * and claims its one durable dispatch. Never capture, or interpret cancel's
 * own API reply as proof. Existing dispatch recovery uses the read-only adapter. */
export async function cancelExactOrdinaryStripeLiveBookingHold(input: HoldInput, claimDispatch: () => Promise<boolean>) {
  const now = Date.now();
  const target = scoped(input, now);
  if (!target?.attempt.intentId || !target.attempt.captureBeforeMs || !ordinaryLiveBookingHoldReleaseEnabled(input.origin)
    || !isDeepStrictEqual(input.savedDispatch, target.dispatch)) return null;
  const id = target.attempt.intentId;
  const stripeAccount = target.config.account;
  const fresh = () => ordinaryLiveBookingHoldReleaseEnabled(input.origin) && isDeepStrictEqual(scoped(input, Date.now()), target);
  try {
    const client = stripe(target);
    const active = await client.paymentIntents.retrieve(id, { expand: ['latest_charge'] }, { stripeAccount });
    const reviewed = Date.now();
    const plan = planOrdinaryVisitBookingHold({ ...input, providerHold: evidence(active, target, reviewed), now: reviewed, bookingState: 'confirmed' });
    if (plan.outcome !== 'held' || !fresh() || !await claimDispatch() || !fresh()
      || Date.now() >= Math.min(plan.captureBeforeMs, reviewed + 60_000)) return null;
    try {
      await client.paymentIntents.cancel(id, { cancellation_reason: 'requested_by_customer' }, {
        stripeAccount, idempotencyKey: ordinaryBookingHoldRequestKey(target.digest, target.attempt.generation) + ':cancel-booking-no-charge',
      });
    } catch { /* Stripe may have accepted; only retrieve below is evidence. */ }
    const latest = await client.paymentIntents.retrieve(id, { expand: ['latest_charge'] }, { stripeAccount });
    return fresh() ? evidence(latest, target, Date.now()) : null;
  } catch { return null; }
}
