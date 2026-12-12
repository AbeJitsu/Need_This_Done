import 'server-only';

import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { ordinaryLiveCardWitness } from '@/lib/ordinary-booked-live-card';
import { ordinaryVisitPaymentApprovalBasis } from '@/lib/ordinary-visit-payment-approval';
import { visitTipPercent } from '@/lib/visit-feedback';
import { visitBookingHoldPolicy as policy } from '@/lib/visit-pricing';

const instant = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const sequence = z.number().int().positive().max(Number.MAX_SAFE_INTEGER - 1);
const intentId = z.string().regex(/^pi_[A-Za-z0-9]{1,120}$/);
const cents = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const holdCard = ordinaryLiveCardWitness.extend({ mode: z.enum(['test', 'live']) });
const binding = z.object({
  visitId: z.uuid(), userId: z.uuid(), proposalId: z.uuid(), quoteRevision: sequence,
  startsAtMs: instant, card: holdCard,
}).strict();

const consentSchema = z.object({
  booking: binding, policy: z.literal(policy.version), amountCents: z.literal(policy.amountCents),
  currency: z.literal(policy.currency), acceptedAtMs: instant, renewAfterExpiry: z.literal(true),
}).strict();

export function readOrdinaryBookingHoldConsent(value: unknown) {
  const saved = consentSchema.safeParse(value);
  return saved.success ? saved.data : null;
}

export function createOrdinaryBookingHoldConsent(booking: unknown, now: number) {
  return readOrdinaryBookingHoldConsent({ booking, policy: policy.version, amountCents: policy.amountCents,
    currency: policy.currency, acceptedAtMs: now, renewAfterExpiry: true });
}

export const ordinaryBookingHoldConsentKey = 'operationalOrdinaryStripeTestHoldConsent';
export const ordinaryBookingHoldAttemptKey = 'operationalOrdinaryStripeTestHoldAttempt';
export const ordinaryBookingHoldAttempt = z.object({
  bindingDigest: z.string().regex(/^[a-f0-9]{64}$/), generation: sequence,
  claimedAtMs: instant, intentId: intentId.nullable(), captureBeforeMs: instant.nullable(),
}).strict();

export const ordinaryBookingHoldEvidence = z.object({
  bindingDigest: z.string().regex(/^[a-f0-9]{64}$/), generation: sequence,
  intentId, card: holdCard, readAtMs: instant,
  captureMethod: z.literal('manual'), amountCents: z.literal(policy.amountCents), currency: z.literal(policy.currency),
  status: z.enum(['requires_capture', 'canceled', 'requires_action', 'requires_confirmation', 'processing', 'requires_payment_method', 'succeeded']),
  captureBeforeMs: instant.nullable(), amountCapturable: cents, amountReceived: cents,
  cancellationReason: z.string().min(1).nullable(), canceledAtMs: instant.nullable(),
}).strict();
function matchHoldConsent(currentBooking: unknown, savedConsent: unknown, now: number, beforeVisit = true) {
  const current = binding.safeParse(currentBooking);
  const consent = consentSchema.safeParse(savedConsent);
  if (!current.success || !consent.success || !instant.safeParse(now).success
    || !isDeepStrictEqual(current.data, consent.data.booking)
    || consent.data.acceptedAtMs > now || consent.data.acceptedAtMs >= current.data.startsAtMs
    || (beforeVisit && now >= current.data.startsAtMs)) return null;
  const digest = createHash('sha256').update(JSON.stringify(consent.data)).digest('hex');
  return { booking: current.data, acceptedAtMs: consent.data.acceptedAtMs, digest };
}

export function ordinaryBookingHoldRequestKey(digest: string, generation: number) {
  return ['calmer-booking-hold-v1', digest, generation].join(':');
}

export function readExactOrdinaryBookingHoldClaim(currentBooking: unknown, savedConsent: unknown, savedAttempt: unknown, now: number,
  phase: 'booking' | 'checkout' = 'booking') {
  const scope = matchHoldConsent(currentBooking, savedConsent, now, phase === 'booking');
  const saved = ordinaryBookingHoldAttempt.safeParse(savedAttempt);
  return scope && saved.success && saved.data.bindingDigest === scope.digest
    && saved.data.claimedAtMs >= scope.acceptedAtMs && saved.data.claimedAtMs <= now
    && (phase === 'booking' || (now >= scope.booking.startsAtMs && saved.data.claimedAtMs < scope.booking.startsAtMs))
    ? { ...scope, attempt: saved.data } : null;
}

const attention = { outcome: 'needs_review' } as const;

/** Pure planning for an owned, fresh booking and a server-normalized Stripe
 * read. The caller must CAS a new claim before contacting Stripe and must
 * never pass client-supplied payment evidence. This module doesn't send,
 * reserve, authorize, renew, cancel, capture, or persist anything.
 */
export function planOrdinaryVisitBookingHold(args: {
  currentBooking: unknown; savedConsent: unknown; savedAttempt: unknown;
  providerHold: unknown; now: number; bookingState: 'pending' | 'confirmed' | 'closed';
}) {
  const now = args.now;
  const scope = matchHoldConsent(args.currentBooking, args.savedConsent, now);
  if (!scope || (args.bookingState !== 'pending' && args.bookingState !== 'confirmed')) return attention;
  const { booking, digest } = scope;
  const claim = (generation: number) => ({
    outcome: 'claim_authorization', policyVersion: policy.version, amountCents: policy.amountCents,
    currency: policy.currency, captureMethod: 'manual',
    idempotencyKey: ordinaryBookingHoldRequestKey(digest, generation),
    next: { bindingDigest: digest, generation, claimedAtMs: now, intentId: null, captureBeforeMs: null },
  }) as const;
  if (args.savedAttempt === undefined) {
    return args.bookingState === 'pending' && args.providerHold === undefined ? claim(1) : attention;
  }
  const saved = ordinaryBookingHoldAttempt.safeParse(args.savedAttempt);
  if (!saved.success || saved.data.bindingDigest !== digest || saved.data.claimedAtMs < scope.acceptedAtMs
    || saved.data.claimedAtMs > now) return attention;
  if (saved.data.intentId === null) {
    return saved.data.captureBeforeMs === null && args.providerHold === undefined
      ? { outcome: 'awaiting_readback' } as const : attention;
  }
  const result = exactHoldReadback(args.providerHold, { booking, digest }, saved.data, now);
  if (!result) return attention;

  if (activeUncapturedHold(result, saved.data, now)) {
    return { outcome: 'held', amountCents: policy.amountCents, captureBeforeMs: result.captureBeforeMs } as const;
  }
  if (result.status === 'requires_action' && result.amountCapturable === 0 && result.cancellationReason === null && result.canceledAtMs === null) {
    return { outcome: 'bank_verification_required' } as const;
  }
  // The clock alone is insufficient. Require an exact fresh provider read
  // proving the old authorization expired, was canceled automatically, and
  // has nothing captured or capturable. Do not renew a manually voided hold.
  if (result.status === 'canceled' && result.cancellationReason === 'automatic' && result.amountCapturable === 0
    && saved.data.captureBeforeMs !== null && saved.data.captureBeforeMs > saved.data.claimedAtMs
    && result.canceledAtMs !== null && saved.data.captureBeforeMs <= result.canceledAtMs
    && result.canceledAtMs <= result.readAtMs
    && (result.captureBeforeMs === null || result.captureBeforeMs === saved.data.captureBeforeMs)
    && sequence.safeParse(saved.data.generation + 1).success) return claim(saved.data.generation + 1);
  return attention;
}


function exactHoldReadback(providerHold: unknown, scope: Pick<NonNullable<ReturnType<typeof matchHoldConsent>>, 'booking' | 'digest'>,
  saved: z.infer<typeof ordinaryBookingHoldAttempt>, now: number) {
  const provider = ordinaryBookingHoldEvidence.safeParse(providerHold);
  if (!provider.success || provider.data.bindingDigest !== scope.digest || provider.data.generation !== saved.generation
    || provider.data.intentId !== saved.intentId || !isDeepStrictEqual(provider.data.card, scope.booking.card)
    || provider.data.readAtMs < saved.claimedAtMs || now - provider.data.readAtMs > 60_000
    || provider.data.readAtMs > now || provider.data.amountReceived !== 0) return null;
  return provider.data;
}

type HoldEvidence = z.infer<typeof ordinaryBookingHoldEvidence>;
function activeUncapturedHold(result: HoldEvidence, saved: z.infer<typeof ordinaryBookingHoldAttempt>, now: number):
  result is HoldEvidence & { captureBeforeMs: number } {
  return result.status === 'requires_capture' && result.amountCapturable === policy.amountCents
    && result.cancellationReason === null && result.canceledAtMs === null
    && result.captureBeforeMs !== null && result.captureBeforeMs > now
    && (saved.captureBeforeMs === null || result.captureBeforeMs === saved.captureBeforeMs);
}

type Checkout = {
  approvedBasis: unknown; approvedAtMs: number; authorizedTotalCents: number;
  settlementState: 'none' | 'started' | 'unknown';
};
type CheckoutInput = {
  currentBooking: unknown; savedConsent: unknown; savedAttempt: unknown; now: number; checkout: Checkout;
  verifiedTravelCancellation?: true;
};

function exactCheckoutScope(args: CheckoutInput) {
  const { now, checkout } = args;
  const basis = ordinaryVisitPaymentApprovalBasis.safeParse(checkout.approvedBasis);
  const parsedBooking = binding.safeParse(args.currentBooking);
  const travel = args.verifiedTravelCancellation === true && basis.success
    && basis.data.onSiteCents === 0 && basis.data.onSiteMinutes === 0;
  const scope = readExactOrdinaryBookingHoldClaim(args.currentBooking, args.savedConsent, args.savedAttempt, now,
    travel && parsedBooking.success && now < parsedBooking.data.startsAtMs ? 'booking' : 'checkout');
  if (!scope || !basis.success || scope.attempt.captureBeforeMs === null || !scope.attempt.intentId
    || basis.data.visitId !== scope.booking.visitId || basis.data.userId !== scope.booking.userId
    || basis.data.bookingId !== scope.booking.proposalId || basis.data.approvalRevision !== scope.booking.quoteRevision
    || basis.data.travelCents + basis.data.onSiteCents !== basis.data.totalCents
    || basis.data.endedAtMs < (travel ? scope.attempt.claimedAtMs : scope.booking.startsAtMs) || !instant.safeParse(checkout.approvedAtMs).success
    || checkout.approvedAtMs < basis.data.endedAtMs || checkout.approvedAtMs > now
    || checkout.authorizedTotalCents !== basis.data.totalCents) return null;
  return { scope, basis: basis.data, deadlineMs: scope.attempt.captureBeforeMs, intentId: scope.attempt.intentId };
}

/** Server-only decision; never sends, writes, or pays. The caller must pass
 * an independently verified booking, frozen approval, and fresh provider read. */
export function planOrdinaryBookingHoldCheckout(args: CheckoutInput & { providerHold: unknown }) {
  const { now, checkout } = args;
  const scoped = exactCheckoutScope(args);
  if (!scoped || checkout.settlementState !== 'none') return attention;
  const { scope, basis } = scoped;
  const result = exactHoldReadback(args.providerHold, scope, scope.attempt, now);
  if (!result || !activeUncapturedHold(result, scope.attempt, now) || result.readAtMs < checkout.approvedAtMs) return attention;

  const { totalCents, agreementId, rateVersion, currency } = basis;
  const binding = { intentId: result.intentId, generation: scope.attempt.generation, deadlineMs: result.captureBeforeMs,
    agreementId, rateVersion, totalCents, currency };
  if (totalCents <= policy.amountCents) return { outcome: 'capture_existing_hold', ...binding,
    releaseRemainderCents: policy.amountCents - totalCents } as const;
  // Never capture $50 plus a second charge. If replacement is later wired, it
  // must be a full manual authorization, with the original released before settlement.
  return { outcome: 'authorize_replacement', ...binding, releaseOriginalBeforeCapture: true,
    replacementCaptureMethod: 'manual' } as const;
}


const checkoutDispatchFields = z.object({
  digest: z.string().regex(/^[a-f0-9]{64}$/), generation: sequence, intentId, deadlineMs: instant,
  basis: ordinaryVisitPaymentApprovalBasis, approvedAtMs: instant, dispatchedAtMs: instant,
}).strict();
export const ordinaryTestHoldCaptureDispatchSchema = checkoutDispatchFields.extend({
  kind: z.literal('ordinary_test_hold_capture_dispatch_v1'),
});
export type OrdinaryTestHoldCaptureDispatch = z.infer<typeof ordinaryTestHoldCaptureDispatchSchema>;
export const ordinaryTestHoldCaptureDispatchKey = 'operationalOrdinaryTestHoldCaptureDispatch';

function exactDispatchBinding(args: CheckoutInput) {
  const current = exactCheckoutScope(args);
  if (!current || current.scope.booking.card.mode !== 'test' || current.basis.totalCents > policy.amountCents) return null;
  return { kind: 'ordinary_test_hold_capture_dispatch_v1', digest: current.scope.digest,
    generation: current.scope.attempt.generation, intentId: current.intentId, deadlineMs: current.deadlineMs,
    basis: current.basis, approvedAtMs: args.checkout.approvedAtMs } as const;
}

export function stageOrdinaryTestHoldCapture(args: CheckoutInput): OrdinaryTestHoldCaptureDispatch | null {
  const binding = exactDispatchBinding(args);
  if (!binding || args.checkout.settlementState !== 'none' || args.now >= binding.deadlineMs) return null;
  return { ...binding, dispatchedAtMs: args.now };
}

/** The saved dispatch can be reconciled after expiry, never executed again. */
export function readOrdinaryTestHoldCaptureDispatch(args: CheckoutInput, stored: unknown) {
  const binding = exactDispatchBinding(args);
  const saved = ordinaryTestHoldCaptureDispatchSchema.safeParse(stored);
  if (!binding || !saved.success || args.checkout.settlementState !== 'started') return null;
  const { dispatchedAtMs, ...expected } = saved.data;
  return dispatchedAtMs >= binding.approvedAtMs && dispatchedAtMs < binding.deadlineMs && dispatchedAtMs <= args.now
    && isDeepStrictEqual(expected, binding) ? saved.data : null;
}


export const ordinaryTestHoldReplacementDispatchSchema = checkoutDispatchFields.extend({
  kind: z.literal('ordinary_test_hold_replacement_dispatch_v1'),
  replacementIntentId: intentId.nullable(),
});
type ReplacementDispatch = z.infer<typeof ordinaryTestHoldReplacementDispatchSchema>;
export const ordinaryTestHoldReplacementDispatchKey = 'operationalOrdinaryTestHoldReplacementDispatch';

function replacementBinding(args: CheckoutInput) {
  const current = exactCheckoutScope(args);
  if (!current || current.scope.booking.card.mode !== 'test' || current.basis.totalCents <= policy.amountCents) return null;
  return { current, binding: { kind: 'ordinary_test_hold_replacement_dispatch_v1', digest: current.scope.digest,
    generation: current.scope.attempt.generation, intentId: current.intentId, deadlineMs: current.deadlineMs,
    basis: current.basis, approvedAtMs: args.checkout.approvedAtMs } as const };
}

/** The future adapter must durably win this exact claim before creating the
 * full replacement authorization. No partial settlement and no I/O here. */
export function stageOrdinaryTestHoldReplacement(args: CheckoutInput & { providerHold: unknown }): ReplacementDispatch | null {
  const target = replacementBinding(args);
  if (!target || planOrdinaryBookingHoldCheckout(args).outcome !== 'authorize_replacement') return null;
  return { ...target.binding, dispatchedAtMs: args.now, replacementIntentId: null };
}

export function readOrdinaryTestHoldReplacement(args: CheckoutInput, stored: unknown) {
  const target = replacementBinding(args);
  const saved = ordinaryTestHoldReplacementDispatchSchema.safeParse(stored);
  if (!target || !saved.success || args.checkout.settlementState !== 'started') return null;
  const { dispatchedAtMs, replacementIntentId, ...actual } = saved.data;
  if (dispatchedAtMs < target.binding.approvedAtMs || dispatchedAtMs >= target.binding.deadlineMs || dispatchedAtMs > args.now
    || replacementIntentId === target.binding.intentId || !isDeepStrictEqual(actual, target.binding)) return null;
  return { ...target, dispatch: saved.data };
}

export function ordinaryTestHoldReplacementRequestKey(dispatch: ReplacementDispatch) {
  const digest = createHash('sha256').update(JSON.stringify([
    dispatch.digest, dispatch.generation, dispatch.intentId, dispatch.basis, dispatch.approvedAtMs,
  ])).digest('hex');
  return 'calmer-test-hold-replacement-v1:' + digest;
}

// Server-normalized provider evidence. Neither this object nor a provider ID
// may be supplied by the receipt browser. A lookup cannot create an intent.
const replacementEvidence = z.object({
  intentId, requestKey: z.string(), card: holdCard, readAtMs: instant,
  status: z.literal('requires_capture'), captureMethod: z.literal('manual'), currency: z.literal(policy.currency),
  amountCents: cents, amountCapturable: cents, amountReceived: z.literal(0), captureBeforeMs: instant,
}).strict();

export function planOrdinaryTestHoldReplacementProgress(args: CheckoutInput & {
  storedDispatch: unknown; providerHold: unknown; providerReplacement: unknown;
}) {
  const exact = readOrdinaryTestHoldReplacement(args, args.storedDispatch);
  const replacement = replacementEvidence.safeParse(args.providerReplacement);
  if (!exact || !replacement.success) return attention;
  const { dispatch, current } = exact;
  const next = replacement.data;
  if (next.intentId === dispatch.intentId || (dispatch.replacementIntentId && next.intentId !== dispatch.replacementIntentId)
    || next.requestKey !== ordinaryTestHoldReplacementRequestKey(dispatch)
    || !isDeepStrictEqual(next.card, current.scope.booking.card) || next.readAtMs < dispatch.dispatchedAtMs
    || next.readAtMs > args.now || args.now - next.readAtMs > 60_000 || next.captureBeforeMs <= args.now
    || next.amountCents !== current.basis.totalCents || next.amountCapturable !== current.basis.totalCents) return attention;

  // Persist the verified replacement identity before either subsequent action.
  if (!dispatch.replacementIntentId) return { outcome: 'record_replacement', next: { ...dispatch, replacementIntentId: next.intentId } } as const;
  const original = exactHoldReadback(args.providerHold, current.scope, current.scope.attempt, args.now);
  if (!original || original.readAtMs < dispatch.dispatchedAtMs) return attention;
  if (activeUncapturedHold(original, current.scope.attempt, args.now)) return { outcome: 'release_original', intentId: original.intentId } as const;
  if (original.status !== 'canceled' || original.amountCapturable !== 0 || !original.cancellationReason
    || original.canceledAtMs === null || original.canceledAtMs < Math.floor(dispatch.dispatchedAtMs / 1000) * 1000
    || original.canceledAtMs > original.readAtMs) return attention;
  return { outcome: 'capture_replacement', intentId: next.intentId, totalCents: current.basis.totalCents,
    deadlineMs: next.captureBeforeMs } as const;
}


export const ordinaryTestHoldTipChoice = z.object({
  base: z.string().regex(/^[a-f0-9]{64}$/), percent: visitTipPercent, cents,
}).strict();

export function ordinaryTestHoldTipBase(basis: unknown, approvedAtMs: number, witness: unknown) {
  return createHash('sha256').update(JSON.stringify([basis, approvedAtMs, witness])).digest('hex');
}
