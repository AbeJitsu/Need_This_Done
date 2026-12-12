import 'server-only';

import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { bindOrdinaryBookedLiveCard, ordinaryBookedLiveCardKey, readOrdinaryBookedLiveCard } from '@/lib/ordinary-booked-live-card';
import {
  ordinaryLiveBookingHoldAttemptKey, ordinaryLiveBookingHoldConsentKey, ordinaryLiveBookingHoldDispatchKey,
  ordinaryLiveCancelHoldReleaseKey, ordinaryLiveHoldRenewalHistoryKey, ordinaryPaidRescheduleSwapKey, readOrdinaryLiveBookingHoldForReservation,
} from '@/lib/ordinary-live-booking-hold-gate';
import {
  operationalChangeRow, operationalReschedulePreferenceKey, readOperationalChange, readOperationalReplacement,
} from '@/lib/operational-visit-change';
import { operationalBookingAgreement, sameOperationalBookingRoute } from '@/lib/operational-visit-booking';
import {
  createOrdinaryBookingHoldConsent, ordinaryBookingHoldAttempt, ordinaryBookingHoldAttemptKey, ordinaryBookingHoldConsentKey,
  ordinaryBookingHoldEvidence, planOrdinaryVisitBookingHold, readExactOrdinaryBookingHoldClaim, readOrdinaryBookingHoldConsent,
} from '@/lib/ordinary-visit-booking-hold';
import { protectedVisitNoticeAtRevision, protectedVisitNoticePatch } from '@/lib/protected-visit-notice-intents';
import { matchingTestMeteredConsent, testMeteredConsentHistory } from '@/lib/visit-billing-consent';
import { customerApprovedCheckoutMode, savedVisitTotalReviewTerms, visitTotalReviewTermsKey, visitTotalReviewTermsVersion }
  from '@/lib/visit-payment-review';
import { visitBookingHoldPolicy, visitMeteredRates } from '@/lib/visit-pricing';

export { ordinaryPaidRescheduleSwapKey } from '@/lib/ordinary-live-booking-hold-gate';
export const ordinaryPaidRescheduleHistoryKey = 'operationalOrdinaryPaidRescheduleHoldHistory';
export function hasUnresolvedOrdinaryPaidReschedule(context: Record<string, unknown>) {
  // Guard departure, cancellation and renewal even for a malformed dispatch.
  return Object.prototype.hasOwnProperty.call(context, ordinaryPaidRescheduleSwapKey);
}

const epoch = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
export const ordinaryPaidRescheduleAcceptance = z.object({
  action: z.literal('accept_paid_replacement'), revision: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER - 2),
  changeId: z.uuid(), suggestionId: z.uuid(), termsVersion: z.literal(visitMeteredRates.version),
  reviewTermsVersion: z.literal(visitTotalReviewTermsVersion), acceptTotalReviewTerms: z.literal(true),
  holdConsent: z.object({ amountCents: z.literal(visitBookingHoldPolicy.amountCents), policyVersion: z.literal(visitBookingHoldPolicy.version),
    renewAfterExpiry: z.literal(true) }).strict(),
}).strict();

const swapRecord = z.object({
  kind: z.literal('ordinary_paid_reschedule_swap_v1'), bindingDigest: ordinaryBookingHoldEvidence.shape.bindingDigest,
  input: ordinaryPaidRescheduleAcceptance, acceptedAtMs: epoch,
  oldReleaseDispatchedAtMs: epoch.nullable(),
  oldRelease: z.object({ canceledAtMs: epoch, readAtMs: epoch }).strict().nullable(),
  newAttempt: ordinaryBookingHoldAttempt.nullable(),
  newDispatch: z.object({ bindingDigest: ordinaryBookingHoldEvidence.shape.bindingDigest, generation: z.literal(1) }).strict().nullable(),
}).strict();
type StoredSwap = z.infer<typeof swapRecord>;
type Row = z.infer<typeof operationalChangeRow>;
type Scope = { customerId: string; ownerId: string };
const hash = (values: unknown) => createHash('sha256').update(JSON.stringify(values)).digest('hex');

function scope(raw: unknown, principal: Scope, requested: unknown, now: number) {
  const selection = ordinaryPaidRescheduleAcceptance.safeParse(requested);
  const parsed = operationalChangeRow.safeParse(raw);
  if (!selection.success || !parsed.success || parsed.data.user_id !== principal.customerId
    || parsed.data.user_id === principal.ownerId || !epoch.safeParse(now).success) return null;
  const row = parsed.data;
  const ctx = row.intake_context;
  if (ctx.operationalBookingPaymentMode !== customerApprovedCheckoutMode || ctx.operationalBookingHoldCheckoutFixture === true
    || [ordinaryLiveCancelHoldReleaseKey, ordinaryBookingHoldAttemptKey, ordinaryBookingHoldConsentKey]
      .some(key => Object.prototype.hasOwnProperty.call(ctx, key))) return null;
  const old = readOperationalChange(row, now);
  const choice = selection.data;
  const replacement = old && readOperationalReplacement(old, now);
  if (!old || !replacement || old.pending?.kind !== 'reschedule' || old.pending.id !== choice.changeId
    || old.workflow.revision !== choice.revision || replacement.suggestion.id !== choice.suggestionId
    || replacement.offer.rates.version !== choice.termsVersion) return null;
  const terms = savedVisitTotalReviewTerms.safeParse(ctx[visitTotalReviewTermsKey]);
  const agreement = matchingTestMeteredConsent(ctx.meteredBillingConsentHistory, row.user_id, old.offer);
  if (!terms.success || !agreement || terms.data.visitId !== row.id || terms.data.userId !== row.user_id
    || terms.data.bookingId !== old.current.id || terms.data.agreementId !== agreement.agreementId
    || terms.data.approvalRevision !== agreement.approvalRevision || terms.data.rateVersion !== agreement.rates.version
    || terms.data.acceptedAt !== agreement.consentedAt) return null;
  const card = readOrdinaryBookedLiveCard(ctx, terms.data);
  if (!card) return null;
  const oldBooking = { visitId: row.id, userId: row.user_id, proposalId: old.current.id,
    quoteRevision: agreement.approvalRevision, startsAtMs: Date.parse(old.current.start), card };
  const oldConsent = readOrdinaryBookingHoldConsent(ctx[ordinaryLiveBookingHoldConsentKey]);
  const oldClaim = readExactOrdinaryBookingHoldClaim(oldBooking, oldConsent, ctx[ordinaryLiveBookingHoldAttemptKey], now);
  if (!oldConsent || !oldClaim?.attempt.intentId || !oldClaim.attempt.captureBeforeMs
    || oldClaim.attempt.captureBeforeMs <= oldClaim.attempt.claimedAtMs
    || !isDeepStrictEqual(ctx[ordinaryLiveBookingHoldDispatchKey], { bindingDigest: oldClaim.digest, generation: oldClaim.attempt.generation })) return null;
  const newBooking = { visitId: row.id, userId: row.user_id, proposalId: replacement.suggestion.id,
    quoteRevision: replacement.offer.approvalRevision, startsAtMs: Date.parse(replacement.suggestion.start), card };
  const bindingDigest = hash([principal.ownerId, choice, old.pending, oldBooking, oldConsent, oldClaim.attempt, terms.data, replacement]);
  return { row, old, oldBooking, oldConsent, oldClaim, card, oldTerms: terms.data, replacement, newBooking, bindingDigest, choice };
}
type SwapScope = NonNullable<ReturnType<typeof scope>>;

function readSwap(target: SwapScope, now: number) {
  const parsed = swapRecord.safeParse(target.row.intake_context[ordinaryPaidRescheduleSwapKey]);
  if (!parsed.success) return null;
  const stored = parsed.data;
  if (stored.bindingDigest !== target.bindingDigest || !isDeepStrictEqual(stored.input, target.choice)
    || stored.acceptedAtMs < Date.parse(target.old.pending!.requestedAt) || stored.acceptedAtMs > now
    || stored.acceptedAtMs >= Math.min(target.newBooking.startsAtMs, target.oldBooking.startsAtMs)) return null;
  const newConsent = createOrdinaryBookingHoldConsent(target.newBooking, stored.acceptedAtMs);
  if (!newConsent || (stored.oldReleaseDispatchedAtMs !== null
    && (stored.oldReleaseDispatchedAtMs < stored.acceptedAtMs || stored.oldReleaseDispatchedAtMs > now
      || stored.oldReleaseDispatchedAtMs >= target.oldBooking.startsAtMs))) return null;
  if (!stored.oldRelease) return !stored.newAttempt && !stored.newDispatch ? { stored, newConsent, newClaim: null } : null;
  if (stored.oldRelease.canceledAtMs < Math.floor(target.oldClaim.attempt.claimedAtMs / 1000) * 1000
    || stored.oldRelease.readAtMs < Math.max(stored.oldRelease.canceledAtMs, stored.acceptedAtMs) || stored.oldRelease.readAtMs > now
    || (stored.oldReleaseDispatchedAtMs !== null
      && stored.oldRelease.canceledAtMs < Math.floor(stored.oldReleaseDispatchedAtMs / 1000) * 1000)) return null;
  if (!stored.newAttempt) return !stored.newDispatch ? { stored, newConsent, newClaim: null } : null;
  const next = readExactOrdinaryBookingHoldClaim(target.newBooking, newConsent, stored.newAttempt, now);
  if (!next || next.attempt.generation !== 1 || next.attempt.claimedAtMs < stored.oldRelease.readAtMs
    || next.attempt.intentId === target.oldClaim.attempt.intentId
    || (next.attempt.intentId && !stored.newDispatch) || (!next.attempt.intentId && next.attempt.captureBeforeMs)
    || (stored.newDispatch && !isDeepStrictEqual(stored.newDispatch, { bindingDigest: next.digest, generation: 1 }))) return null;
  return { stored, newConsent, newClaim: next };
}

function patch(row: Row, stored: StoredSwap) {
  return { ...row.intake_context, [ordinaryPaidRescheduleSwapKey]: stored };
}

/** Saves exact acceptance without moving either slot and before any provider work. */
export function planOrdinaryPaidRescheduleAcceptance(row: unknown, principal: Scope, input: unknown, now: number) {
  const target = scope(row, principal, input, now);
  if (!target || Date.parse(target.old.pending!.requestedAt) > now) return null;
  if (hasUnresolvedOrdinaryPaidReschedule(target.row.intake_context))
    return readSwap(target, now) ? { state: 'unchanged' } as const : null;
  const started = swapRecord.parse({ kind: 'ordinary_paid_reschedule_swap_v1', bindingDigest: target.bindingDigest,
    input: target.choice, acceptedAtMs: now, oldReleaseDispatchedAtMs: null, oldRelease: null, newAttempt: null, newDispatch: null });
  return { state: 'new', next: patch(target.row, started) } as const;
}

/** Caller supplies only an independent exact provider read. The hold must
 * already be canceled with no amount collected or remaining capturable. */
export function planOrdinaryPaidRescheduleOldRelease(row: unknown, principal: Scope, input: unknown, evidence: unknown, now: number) {
  const target = scope(row, principal, input, now);
  const current = target && readSwap(target, now);
  const found = ordinaryBookingHoldEvidence.safeParse(evidence);
  if (!target || !current || current.stored.oldRelease || !found.success) return null;
  const proof = found.data;
  if (proof.status !== 'canceled' || proof.amountReceived !== 0 || proof.amountCapturable !== 0 || !proof.cancellationReason
    || proof.intentId !== target.oldClaim.attempt.intentId || proof.generation !== target.oldClaim.attempt.generation
    || proof.bindingDigest !== target.oldClaim.digest || !isDeepStrictEqual(proof.card, target.card)
    || proof.canceledAtMs === null || proof.canceledAtMs < Math.floor(target.oldClaim.attempt.claimedAtMs / 1000) * 1000
    || proof.readAtMs < Math.max(proof.canceledAtMs, current.stored.acceptedAtMs) || proof.readAtMs > now || now - proof.readAtMs > 60_000
    || (current.stored.oldReleaseDispatchedAtMs !== null
      && proof.canceledAtMs < Math.floor(current.stored.oldReleaseDispatchedAtMs / 1000) * 1000)) return null;
  return patch(target.row, { ...current.stored, oldRelease: { canceledAtMs: proof.canceledAtMs, readAtMs: proof.readAtMs } });
}

/** No replacement authorization may be attempted before the old $0 release
 * is independently verified and the caller CASes this exact dispatch. */
export function planOrdinaryPaidRescheduleNewHoldDispatch(row: unknown, principal: Scope, input: unknown, now: number) {
  const target = scope(row, principal, input, now);
  const current = target && readSwap(target, now);
  if (!target || !current?.stored.oldRelease || current.newClaim || current.stored.newDispatch) return null;
  const plan = planOrdinaryVisitBookingHold({ currentBooking: target.newBooking, savedConsent: current.newConsent,
    savedAttempt: undefined, providerHold: undefined, now, bookingState: 'pending' });
  if (plan.outcome !== 'claim_authorization') return null;
  return {
    booking: target.newBooking, consent: current.newConsent, attempt: plan.next, idempotencyKey: plan.idempotencyKey,
    next: patch(target.row, { ...current.stored, newAttempt: plan.next, newDispatch: { bindingDigest: plan.next.bindingDigest, generation: 1 } }),
  };
}

/** Claims the old hold release only while the original provider hold is
 * still exact and active. A prior claim is never sent a second time. */
export function planOrdinaryPaidRescheduleOldReleaseDispatch(row: unknown, principal: Scope, input: unknown,
  providerEvidence: unknown, now: number) {
  const target = scope(row, principal, input, now);
  const current = target && readSwap(target, now);
  if (!target || !current || current.stored.oldRelease || current.stored.oldReleaseDispatchedAtMs !== null) return null;
  const held = planOrdinaryVisitBookingHold({ currentBooking: target.oldBooking, savedConsent: target.oldConsent,
    savedAttempt: target.oldClaim.attempt, providerHold: providerEvidence, now, bookingState: 'confirmed' });
  return held.outcome === 'held' ? patch(target.row, { ...current.stored, oldReleaseDispatchedAtMs: now }) : null;
}

/** Link a separately read authorization or exact bank challenge. After
 * challenge, an independent provider read records the actual hold expiry. */
export function planOrdinaryPaidRescheduleNewHoldReadback(row: unknown, principal: Scope, input: unknown, evidence: unknown, now: number) {
  const target = scope(row, principal, input, now);
  const current = target && readSwap(target, now);
  const found = ordinaryBookingHoldEvidence.safeParse(evidence);
  if (!target || !current?.newClaim || !current.stored.newDispatch || !found.success
    || (found.data.status !== 'requires_capture' && found.data.status !== 'requires_action')
    || (current.newClaim.attempt.intentId !== null && found.data.intentId !== current.newClaim.attempt.intentId)
    || found.data.intentId === target.oldClaim.attempt.intentId) return null;
  const linked = { ...current.newClaim.attempt, intentId: found.data.intentId,
    captureBeforeMs: current.newClaim.attempt.captureBeforeMs ?? (found.data.status === 'requires_capture' ? found.data.captureBeforeMs : null) };
  const confirmed = planOrdinaryVisitBookingHold({ currentBooking: target.newBooking, savedConsent: current.newConsent,
    savedAttempt: linked, providerHold: found.data, now, bookingState: 'pending' });
  if (confirmed.outcome === 'held') return { state: 'held', next: patch(target.row, { ...current.stored, newAttempt: linked }) } as const;
  if (confirmed.outcome === 'bank_verification_required' && linked.captureBeforeMs === null)
    return { state: 'bank_verification_required', next: patch(target.row, { ...current.stored, newAttempt: linked }) } as const;
  return null;
}

export function planOrdinaryPaidRescheduleHeldReadback(row: unknown, principal: Scope, input: unknown, evidence: unknown, now: number) {
  const found = planOrdinaryPaidRescheduleNewHoldReadback(row, principal, input, evidence, now);
  return found?.state === 'held' ? found.next : null;
}

/** Server-only operation context; never emit card/intent IDs, consent or digest
 * to the browser. This purely reconstructs the exact existing swap. */
export function readOrdinaryPaidRescheduleHoldSwap(row: unknown, principal: Scope, input: unknown, now: number) {
  const target = scope(row, principal, input, now);
  const current = target && readSwap(target, now);
  if (!target || !current) return null;
  return {
    revision: target.choice.revision, changeId: target.choice.changeId, suggestionId: target.choice.suggestionId,
    oldReleaseDispatched: current.stored.oldReleaseDispatchedAtMs !== null, oldReleased: current.stored.oldRelease !== null,
    old: { currentBooking: target.oldBooking, savedConsent: target.oldConsent, savedAttempt: target.oldClaim.attempt,
      savedDispatch: { bindingDigest: target.oldClaim.digest, generation: target.oldClaim.attempt.generation } },
    new: current.newClaim && current.stored.newDispatch ? {
      currentBooking: target.newBooking, savedConsent: current.newConsent, savedAttempt: current.newClaim.attempt,
      savedDispatch: current.stored.newDispatch,
    } : null,
  };
}

/** The booking service supplies a fresh route/capacity result for the same
 * quote and independent Stripe read. Apply only the existing full row CAS;
 * if unavailable, keep the original slot and unresolved guard in place. */
export function planOrdinaryPaidRescheduleReservation(row: unknown, principal: Scope, input: unknown, now: number, providerHold: unknown,
  routeCheck: SwapScope['replacement']['routeCheck'], newAgreementId: string) {
  const target = scope(row, principal, input, now);
  const current = target && readSwap(target, now);
  if (!target || !current?.stored.oldRelease || !current.newClaim?.attempt.intentId || !current.stored.newDispatch
    || !sameOperationalBookingRoute(target.replacement.routeCheck, routeCheck)) return null;
  const confirmed = readOrdinaryLiveBookingHoldForReservation({
    ...target.newBooking, freshLiveCard: target.card, providerHold, now, context: {
      [ordinaryLiveBookingHoldConsentKey]: current.newConsent,
      [ordinaryLiveBookingHoldAttemptKey]: current.newClaim.attempt,
      [ordinaryLiveBookingHoldDispatchKey]: current.stored.newDispatch,
    },
  });
  const acceptedAt = new Date(current.stored.acceptedAtMs).toISOString();
  const agreement = operationalBookingAgreement(target.replacement.offer, newAgreementId, principal.customerId, current.stored.acceptedAtMs);
  if (!confirmed || !agreement) return null;
  const history = testMeteredConsentHistory.safeParse([...target.row.intake_context.meteredBillingConsentHistory, agreement]);
  if (!history.success || history.data.slice(0, -1).some(prior => prior.agreementId === agreement.agreementId)) return null;
  const { suggestion, offer } = target.replacement;
  const terms = savedVisitTotalReviewTerms.parse({ version: visitTotalReviewTermsVersion, visitId: target.row.id,
    userId: target.row.user_id, bookingId: suggestion.id, agreementId: agreement.agreementId, approvalRevision: offer.approvalRevision,
    rateVersion: agreement.rates.version, acceptedAt });
  const association = bindOrdinaryBookedLiveCard(terms, target.card);
  const previous = z.array(z.unknown()).max(128).safeParse(target.row.intake_context[ordinaryPaidRescheduleHistoryKey] ?? []);
  if (!association || !previous.success || previous.data.length >= 128) return null;
  const ctx: Record<string, unknown> = target.row.intake_context;
  const workflow = { ...target.old.workflow, revision: target.old.workflow.revision + 1,
    events: [...target.old.workflow.events, { state: 'accepted', at: acceptedAt, actor: principal.customerId }] };
  const next = { ...ctx, workflow, operationalVisitReplacement: null,
    customerBookedSuggestionId: suggestion.id, timeSuggestion: { ...suggestion, reply: 'works' },
    billingApprovalRevision: offer.approvalRevision, meteredBillingOffer: offer, meteredBillingConsentHistory: history.data,
    [visitTotalReviewTermsKey]: terms, [ordinaryBookedLiveCardKey]: association, [ordinaryLiveBookingHoldConsentKey]: current.newConsent,
    [ordinaryLiveBookingHoldAttemptKey]: current.newClaim.attempt, [ordinaryLiveBookingHoldDispatchKey]: current.stored.newDispatch,
    [ordinaryPaidRescheduleHistoryKey]: [...previous.data, { swap: current.stored, oldConsent: target.oldConsent,
      oldAttempt: target.oldClaim.attempt, oldTerms: target.oldTerms, oldRenewals: ctx[ordinaryLiveHoldRenewalHistoryKey] ?? [] }],
    ...protectedVisitNoticePatch(ctx, 'rescheduled', workflow.revision) };
  const cleaned: Record<string, unknown> = next;
  delete cleaned[ordinaryPaidRescheduleSwapKey];
  delete cleaned[ordinaryLiveHoldRenewalHistoryKey];
  delete cleaned[operationalReschedulePreferenceKey];
  if (protectedVisitNoticeAtRevision(cleaned, workflow.revision)?.event !== 'rescheduled') return null;
  return { intake_context: cleaned, visit_scheduled_start: suggestion.start, visit_scheduled_end: suggestion.end,
    visit_route_check: routeCheck, visit_change_request: null };
}
