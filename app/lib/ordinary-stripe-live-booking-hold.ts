import 'server-only';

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

export const ordinaryLiveHoldCaptureEnabled = (origin: string) => captureEnabled() && Boolean(configuration(origin));

function captureScope(row: ReceiptRow, ownerId: string, origin: string, requested: unknown, now: number) {
  const selected = captureInput.safeParse(requested);
  const context = row.intake_context;
  const conflicting = [ordinaryPaymentStageKey, ordinaryUnconfirmedStripeKey, ordinaryFinalPaymentAuthorizationKey,
    confirmationDispatchKey, ordinaryPaidWitnessKey];
  if (!captureEnabled() || !selected.success || conflicting.some(key => Object.prototype.hasOwnProperty.call(context, key))) return null;
  const review = ordinaryVisitPaymentReview(row, ownerId, now);
  if (!review || !review.approvedAt || review.view.approval !== 'approved' || review.view.revision !== selected.data.revision
    || review.basis.totalCents !== selected.data.totalCents) return null;
  const card = readOrdinaryBookedLiveCard(context, review.terms);
  if (!card) return null;
  const input = { origin, ownerId, currentBooking: { visitId: row.id, userId: row.user_id, proposalId: review.basis.bookingId,
    quoteRevision: review.basis.approvalRevision, startsAtMs: Date.parse(row.visit_scheduled_start), card },
    savedConsent: context[ordinaryLiveBookingHoldConsentKey], savedAttempt: context[ordinaryLiveBookingHoldAttemptKey],
    savedDispatch: context[ordinaryLiveBookingHoldDispatchKey] };
  const target = scoped(input, now, 'checkout');
  if (!target?.attempt.intentId || !target.attempt.captureBeforeMs || !isDeepStrictEqual(target.dispatch, input.savedDispatch)) return null;
  const approvedAtMs = Date.parse(review.approvedAt);
  const binding = { kind: 'ordinary_live_hold_final_capture_v1', ...target.dispatch, intentId: target.attempt.intentId,
    deadlineMs: target.attempt.captureBeforeMs, revision: review.view.revision, approvedAtMs, basis: review.basis } as const;
  return { target, input, binding };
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
    const plan = planOrdinaryBookingHoldCheckout({ ...scope.input, now, providerHold: evidence(raw, target, now),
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
