import 'server-only';

import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { operationalVisitMode } from '@/lib/operational-visit-access';
import type { ReceiptRow } from '@/lib/operational-visit-receipt';
import { readOrdinaryBookedLiveCard } from '@/lib/ordinary-booked-live-card';
import {
  ordinaryPaidRescheduleSwapKey, ordinaryLiveHoldRenewalHistoryKey, ordinaryLiveBookingHoldAttemptKey, ordinaryLiveBookingHoldConsentKey, ordinaryLiveBookingHoldDispatchKey, ordinaryLiveCancelHoldReleaseKey,
} from '@/lib/ordinary-live-booking-hold-gate';
import {
  ordinaryLiveBookingHoldAvailable, readOrdinaryLiveBookingHoldIssuer, readOrdinaryStripeLiveBookingHold,
  recoverOrdinaryStripeLiveBookingHold, startOrdinaryStripeLiveBookingHold,
} from '@/lib/ordinary-stripe-live-booking-hold';
import {
  ordinaryBookingHoldAttempt, ordinaryBookingHoldAttemptKey, ordinaryBookingHoldConsentKey,
  ordinaryBookingHoldEvidence, planOrdinaryVisitBookingHold, readExactOrdinaryBookingHoldClaim,
} from '@/lib/ordinary-visit-booking-hold';
import { matchingTestMeteredConsent, readTestMeteredOffer } from '@/lib/visit-billing-consent';
import { savedVisitTotalReviewTerms, visitTotalReviewTermsKey } from '@/lib/visit-payment-review';
import { readTimeSuggestion } from '@/lib/visit-time-suggestion';
import { workflowSchema } from '@/lib/visit-workflow';

export { ordinaryLiveHoldRenewalHistoryKey } from '@/lib/ordinary-live-booking-hold-gate';
const historyEntry = z.object({
  attempt: ordinaryBookingHoldAttempt, canceledAtMs: z.number().int().positive(), verifiedAtMs: z.number().int().positive(),
}).strict();
const historySchema = z.array(historyEntry).max(128);
export const ordinaryLiveBookedHoldRenewalEnabled = (origin: string) => process.env.CALMER_ORDINARY_STRIPE_LIVE_BOOKING_HOLD_RENEWAL_ENABLED === 'true'
  && ordinaryLiveBookingHoldAvailable(origin);
type CustomerScope = { customerId: string; ownerId: string; origin: string };
type Ports = {
  readCurrent(): Promise<ReceiptRow | null>;
  /** Compare the entire owned row (including schedule/state/version) and only update intake_context. */
  compareAndSave(expected: ReceiptRow, next: ReceiptRow['intake_context']): Promise<boolean>;
};

function scoped(row: ReceiptRow, scope: CustomerScope, now: number) {
  const context = row.intake_context;
  const workflow = workflowSchema.safeParse(context.workflow);
  if (Object.prototype.hasOwnProperty.call(context, ordinaryPaidRescheduleSwapKey) || !ordinaryLiveBookedHoldRenewalEnabled(scope.origin) || scope.customerId !== row.user_id || scope.ownerId.toLowerCase() === row.user_id.toLowerCase()
    || row.visit_change_request !== null || context.kind !== 'visit_request' || context.requestMode !== operationalVisitMode
    || Object.prototype.hasOwnProperty.call(context, ordinaryLiveCancelHoldReleaseKey)
    || context.operationalVisitClock !== undefined || context.operationalBookingOffer !== null
    || context.operationalBookingHoldCheckoutFixture === true
    || [ordinaryBookingHoldAttemptKey, ordinaryBookingHoldConsentKey].some(key => Object.prototype.hasOwnProperty.call(context, key))
    || !workflow.success || workflow.data.state !== 'accepted' || workflow.data.startedAt !== undefined
    || workflow.data.endedAt !== undefined || workflow.data.simulatedArrivalCents !== undefined
    || workflow.data.simulatedFinalCents !== undefined) return null;
  const terms = savedVisitTotalReviewTerms.safeParse(context[visitTotalReviewTermsKey]);
  const booking = readTimeSuggestion(context.timeSuggestion);
  const offer = readTestMeteredOffer(context, row.visit_scheduled_start, row.visit_scheduled_end);
  const agreement = offer && matchingTestMeteredConsent(context.meteredBillingConsentHistory, row.user_id, offer);
  if (!terms.success || !booking || booking.reply !== 'works' || booking.id !== context.customerBookedSuggestionId
    || !agreement || terms.data.visitId !== row.id || terms.data.userId !== row.user_id || terms.data.bookingId !== booking.id
    || booking.start !== agreement.startsAt || booking.end !== agreement.endsAt || Date.parse(booking.start) <= now
    || terms.data.agreementId !== agreement.agreementId || terms.data.approvalRevision !== agreement.approvalRevision
    || terms.data.rateVersion !== agreement.rates.version || terms.data.acceptedAt !== agreement.consentedAt
    || !workflow.data.events.some(event => event.state === 'accepted' && event.actor === row.user_id && event.at === terms.data.acceptedAt)) return null;
  const card = readOrdinaryBookedLiveCard(context, terms.data);
  if (!card) return null;
  const currentBooking = { visitId: row.id, userId: row.user_id, proposalId: booking.id,
    quoteRevision: agreement.approvalRevision, startsAtMs: Date.parse(booking.start), card };
  const input = { origin: scope.origin, ownerId: scope.ownerId, currentBooking, savedConsent: context[ordinaryLiveBookingHoldConsentKey],
    savedAttempt: context[ordinaryLiveBookingHoldAttemptKey], savedDispatch: context[ordinaryLiveBookingHoldDispatchKey] };
  const claim = readExactOrdinaryBookingHoldClaim(currentBooking, input.savedConsent, input.savedAttempt, now);
  const history = historySchema.safeParse(context[ordinaryLiveHoldRenewalHistoryKey] ?? []);
  if (!claim || !history.success || history.data.length !== claim.attempt.generation - 1) return null;
  let previousVerifiedAtMs = claim.acceptedAtMs;
  const intents = new Set<string>();
  for (const [i, prior] of history.data.entries()) {
    const { attempt, canceledAtMs, verifiedAtMs } = prior;
    if (attempt.bindingDigest !== claim.digest || attempt.generation !== i + 1 || !attempt.intentId || intents.has(attempt.intentId)
      || !attempt.captureBeforeMs || attempt.claimedAtMs < previousVerifiedAtMs || attempt.captureBeforeMs <= attempt.claimedAtMs
      || canceledAtMs < attempt.captureBeforeMs || verifiedAtMs < canceledAtMs || verifiedAtMs > claim.attempt.claimedAtMs) return null;
    intents.add(attempt.intentId);
    previousVerifiedAtMs = verifiedAtMs;
  }
  if (claim.attempt.intentId && intents.has(claim.attempt.intentId)) return null;
  const dispatch = { bindingDigest: claim.digest, generation: claim.attempt.generation };
  const launched = isDeepStrictEqual(input.savedDispatch, dispatch);
  if ((input.savedDispatch !== undefined && !launched) || (claim.attempt.intentId !== null && !launched)
    || (claim.attempt.intentId === null && (claim.attempt.captureBeforeMs !== null || claim.attempt.generation < 2))) return null;
  return { input, claim, dispatch, history: history.data, launched, revision: workflow.data.revision };
}
type Scoped = NonNullable<ReturnType<typeof scoped>>;

function unchangedRow(row: ReceiptRow, current: ReceiptRow | null, next: ReceiptRow['intake_context']) {
  return !!current && isDeepStrictEqual({ ...current, updated_at: row.updated_at }, { ...row, intake_context: next });
}

const blocked = { outcome: 'renewal_unavailable' } as const;
const conflict = { outcome: 'renewal_record_changed' } as const;
const status = (outcome: 'hold_active' | 'hold_expired' | 'hold_bank_verification_required' | 'hold_needs_review', value: Scoped) =>
  ({ outcome, generation: value.claim.attempt.generation, revision: value.revision, reservationUnchanged: true }) as const;

/**
 * Authenticated customer only, before departure, and only for the same booked
 * card, reservation and recorded renewal consent. Status does not authorize a
 * hold. An explicit renewal can claim one new generation only after a fresh
 * exact provider read proves the old authorization automatically expired.
 */
export async function advanceOrdinaryLiveBookedHoldRenewal(expected: ReceiptRow, scope: CustomerScope,
  action: 'check' | 'renew' | 'verify_with_bank', ports: Ports) {
  try {
    let row = await ports.readCurrent();
    if (!row || !isDeepStrictEqual(row, expected)) return conflict;
    let current = scoped(row, scope, Date.now());
    if (!current) return blocked;
    const matches = async (target: ReceiptRow) => {
      const saved = await ports.readCurrent();
      return saved && isDeepStrictEqual(saved, target) ? scoped(saved, scope, Date.now()) : null;
    };
    const write = async (from: ReceiptRow, next: ReceiptRow['intake_context']) => {
      if (!await matches(from) || !await ports.compareAndSave(from, next)) return null;
      const saved = await ports.readCurrent();
      return saved && unchangedRow(from, saved, next) && scoped(saved, scope, Date.now()) ? saved : null;
    };
    if (action === 'verify_with_bank') {
      if (current.claim.attempt.generation < 2 || !current.launched || !current.claim.attempt.intentId) return blocked;
      const handoff = await readOrdinaryLiveBookingHoldIssuer(current.input, current.revision);
      return handoff && await matches(row) ? handoff : blocked;
    }
    let found;
    if (current.claim.attempt.intentId) {
      found = await readOrdinaryStripeLiveBookingHold(current.input);
      const now = Date.now();
      if (!await matches(row)) return conflict;
      const plan = planOrdinaryVisitBookingHold({ ...current.input, now, providerHold: found, bookingState: 'confirmed' });
      if (plan.outcome === 'held') {
        if (current.claim.attempt.captureBeforeMs === null) {
          const next = { ...row.intake_context, [ordinaryLiveBookingHoldAttemptKey]: {
            ...current.claim.attempt, captureBeforeMs: plan.captureBeforeMs,
          } };
          if (!await write(row, next)) return conflict;
        }
        return plan.captureBeforeMs > Date.now() ? status('hold_active', current) : status('hold_needs_review', current);
      }
      if (plan.outcome === 'bank_verification_required') return status('hold_bank_verification_required', current);
      const proof = ordinaryBookingHoldEvidence.safeParse(found);
      if (plan.outcome !== 'claim_authorization' || !proof.success || proof.data.canceledAtMs === null) return status('hold_needs_review', current);
      if (action === 'check') return status('hold_expired', current);
      if (current.history.length >= 128) return blocked;
      const next: ReceiptRow["intake_context"] = { ...row.intake_context, [ordinaryLiveBookingHoldAttemptKey]: plan.next,
        [ordinaryLiveHoldRenewalHistoryKey]: [...current.history, { attempt: current.claim.attempt,
          canceledAtMs: proof.data.canceledAtMs, verifiedAtMs: proof.data.readAtMs }] };
      delete next[ordinaryLiveBookingHoldDispatchKey];
      row = await write(row, next);
      current = row && scoped(row, scope, Date.now());
      if (!row || !current) return conflict;
    }
    if (current.launched) found = await recoverOrdinaryStripeLiveBookingHold(current.input);
    else if (action === 'renew') {
      const prior = current.history[current.history.length - 1];
      if (!prior) return blocked;
      const input = current.input;
      const dispatch = current.dispatch;
      const initial: ReceiptRow = row;
      found = await startOrdinaryStripeLiveBookingHold(input, async requested => {
        if (!isDeepStrictEqual(requested, dispatch)) return null;
        const saved = await write(initial, { ...initial.intake_context, [ordinaryLiveBookingHoldDispatchKey]: dispatch });
        if (!saved) return null;
        row = saved;
        return dispatch;
      }, { savedAttempt: prior.attempt, savedDispatch: { bindingDigest: prior.attempt.bindingDigest, generation: prior.attempt.generation } });
    } else return status('hold_needs_review', current);
    if (!row || !await matches(row)) return conflict;
    if (!found || current.history.some(prior => prior.attempt.intentId === found.intentId)) return status('hold_needs_review', current);
    const linked = { ...current.claim.attempt, intentId: found.intentId,
      captureBeforeMs: found.status === 'requires_capture' ? found.captureBeforeMs : null };
    const checked = planOrdinaryVisitBookingHold({ ...current.input, savedAttempt: linked, now: Date.now(),
      providerHold: found, bookingState: 'confirmed' });
    if (checked.outcome !== 'held' && checked.outcome !== 'bank_verification_required') return status('hold_needs_review', current);
    if (!await write(row, { ...row.intake_context, [ordinaryLiveBookingHoldAttemptKey]: linked })) return conflict;
    if (checked.outcome === 'held') return checked.captureBeforeMs > Date.now() ? status('hold_active', current) : status('hold_needs_review', current);
    return status('hold_bank_verification_required', current);
  } catch { return blocked; }
}
