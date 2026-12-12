import 'server-only';

import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { operationalVisitMode } from '@/lib/operational-visit-access';
import { readOrdinaryBookedLiveCard } from '@/lib/ordinary-booked-live-card';
import { ordinaryLiveCancelHoldReleaseKey, ordinaryLiveBookingHoldAttemptKey, ordinaryLiveBookingHoldConsentKey, ordinaryLiveBookingHoldDispatchKey, ordinaryPaidRescheduleSwapKey }
  from '@/lib/ordinary-live-booking-hold-gate';
import { ordinaryLiveHoldRenewalHistoryKey } from '@/lib/ordinary-live-booking-hold-renewal';
import { cancelExactOrdinaryStripeLiveBookingHold, ordinaryLiveBookingHoldReleaseEnabled, readOrdinaryStripeLiveBookingHold }
  from '@/lib/ordinary-stripe-live-booking-hold';
import { ordinaryBookingHoldAttempt, ordinaryBookingHoldAttemptKey, ordinaryBookingHoldConsentKey, ordinaryBookingHoldEvidence,
  planOrdinaryVisitBookingHold, readExactOrdinaryBookingHoldClaim } from '@/lib/ordinary-visit-booking-hold';
import { matchingTestMeteredConsent, readTestMeteredOffer } from '@/lib/visit-billing-consent';
import { readPendingVisitChange } from '@/lib/visit-change-request';
import { savedVisitTotalReviewTerms, visitTotalReviewTermsKey } from '@/lib/visit-payment-review';
import { readTimeSuggestion } from '@/lib/visit-time-suggestion';
import { workflowSchema } from '@/lib/visit-workflow';
import type { ReceiptRow } from '@/lib/operational-visit-receipt';

export { ordinaryLiveCancelHoldReleaseKey } from '@/lib/ordinary-live-booking-hold-gate';
const revision = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER - 1);
const instant = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const cancellationInput = z.discriminatedUnion('action', [
  z.object({ action: z.literal('cancel'), revision, changeId: z.uuid() }).strict(),
  z.object({ action: z.literal('cancel_before_departure'), revision, confirmCancellation: z.literal(true) }).strict(),
]);
const operation = z.object({
  kind: z.literal('ordinary_live_cancel_hold_release_v1'),
  digest: ordinaryBookingHoldEvidence.shape.bindingDigest, generation: ordinaryBookingHoldEvidence.shape.generation,
  intentId: ordinaryBookingHoldEvidence.shape.intentId,
  revision, changeId: z.uuid().nullable(), ownerId: z.uuid(), startedAtMs: instant,
  verified: z.object({ canceledAtMs: instant, readAtMs: instant }).strict().nullable(),
}).strict();

type Release = z.infer<typeof operation>;
type Row = Omit<ReceiptRow, 'visit_change_request'> & { visit_change_request: unknown };
type Owner = { authenticatedOwnerId: string; ownerId: string; origin: string };
type Ports = {
  readCurrent(): Promise<Row | null>;
  /** Full owned-row CAS including slot, revision/context and pending change. Update context only. */
  compareAndSave(expected: Row, next: Row['intake_context']): Promise<boolean>;
};

function scoped(row: Row, owner: Owner, requested: unknown, now: number) {
  const input = cancellationInput.safeParse(requested);
  const ctx = row.intake_context;
  const workflow = workflowSchema.safeParse(ctx.workflow);
  if (!input.success || Object.prototype.hasOwnProperty.call(ctx, ordinaryPaidRescheduleSwapKey) || !ordinaryLiveBookingHoldReleaseEnabled(owner.origin) || owner.authenticatedOwnerId !== owner.ownerId
    || owner.ownerId === row.user_id || ctx.requestMode !== operationalVisitMode || ctx.kind !== 'visit_request'
    || ctx.operationalVisitClock !== undefined || ctx.meteredVisitClock !== undefined || ctx.billingArrivalClaim !== undefined
    || ctx.operationalBookingOffer !== null || ctx.operationalVisitReplacement != null || ctx.operationalBookingHoldCheckoutFixture === true
    || [ordinaryBookingHoldAttemptKey, ordinaryBookingHoldConsentKey].some(key => Object.prototype.hasOwnProperty.call(ctx, key))
    || !workflow.success || workflow.data.state !== 'accepted' || workflow.data.revision !== input.data.revision
    || workflow.data.startedAt !== undefined || workflow.data.endedAt !== undefined
    || workflow.data.simulatedArrivalCents !== undefined || workflow.data.simulatedFinalCents !== undefined) return null;
  const pending = readPendingVisitChange(row.visit_change_request);
  if (input.data.action === 'cancel' ? pending?.kind !== 'cancel' || pending.id !== input.data.changeId
    : row.visit_change_request !== null) return null;
  const terms = savedVisitTotalReviewTerms.safeParse(ctx[visitTotalReviewTermsKey]);
  const suggestion = readTimeSuggestion(ctx.timeSuggestion);
  const offer = readTestMeteredOffer(ctx, row.visit_scheduled_start, row.visit_scheduled_end);
  const agreement = offer && matchingTestMeteredConsent(ctx.meteredBillingConsentHistory, row.user_id, offer);
  if (!terms.success || !agreement || !suggestion || suggestion.reply !== 'works' || suggestion.id !== ctx.customerBookedSuggestionId
    || suggestion.start !== agreement.startsAt || suggestion.end !== agreement.endsAt || Date.parse(suggestion.start) <= now
    || terms.data.visitId !== row.id || terms.data.userId !== row.user_id || terms.data.bookingId !== suggestion.id
    || terms.data.agreementId !== agreement.agreementId || terms.data.approvalRevision !== agreement.approvalRevision
    || terms.data.rateVersion !== agreement.rates.version || terms.data.acceptedAt !== agreement.consentedAt) return null;
  const card = readOrdinaryBookedLiveCard(ctx, terms.data);
  if (!card) return null;
  const currentBooking = { visitId: row.id, userId: row.user_id, proposalId: suggestion.id,
    quoteRevision: agreement.approvalRevision, startsAtMs: Date.parse(suggestion.start), card };
  const provider = { origin: owner.origin, ownerId: owner.ownerId, currentBooking, savedConsent: ctx[ordinaryLiveBookingHoldConsentKey],
    savedAttempt: ctx[ordinaryLiveBookingHoldAttemptKey], savedDispatch: ctx[ordinaryLiveBookingHoldDispatchKey] };
  const claim = readExactOrdinaryBookingHoldClaim(currentBooking, provider.savedConsent, provider.savedAttempt, now);
  if (!claim?.attempt.intentId || !claim.attempt.captureBeforeMs || claim.attempt.captureBeforeMs <= claim.attempt.claimedAtMs
    || !isDeepStrictEqual(provider.savedDispatch, { bindingDigest: claim.digest, generation: claim.attempt.generation })) return null;
  if (claim.attempt.generation > 1 || Object.prototype.hasOwnProperty.call(ctx, ordinaryLiveHoldRenewalHistoryKey)) {
    const history = z.array(z.object({ attempt: ordinaryBookingHoldAttempt, canceledAtMs: instant, verifiedAtMs: instant }).strict()).max(128)
      .safeParse(ctx[ordinaryLiveHoldRenewalHistoryKey]);
    if (!history.success || history.data.length !== claim.attempt.generation - 1) return null;
    const ids = new Set([claim.attempt.intentId]);
    let earliest = claim.acceptedAtMs;
    for (const [index, old] of history.data.entries()) {
      if (!old.attempt.intentId || ids.has(old.attempt.intentId) || !old.attempt.captureBeforeMs || old.attempt.bindingDigest !== claim.digest
        || old.attempt.generation !== index + 1 || old.attempt.claimedAtMs < earliest || old.attempt.captureBeforeMs <= old.attempt.claimedAtMs
        || old.canceledAtMs < old.attempt.captureBeforeMs || old.verifiedAtMs < old.canceledAtMs
        || old.verifiedAtMs > claim.attempt.claimedAtMs) return null;
      ids.add(old.attempt.intentId);
      earliest = old.verifiedAtMs;
    }
  }
  const binding = { kind: 'ordinary_live_cancel_hold_release_v1', digest: claim.digest, generation: claim.attempt.generation,
    intentId: claim.attempt.intentId, revision: input.data.revision, changeId: pending?.id ?? null, ownerId: owner.ownerId } as const;
  return { provider, claim, binding };
}
type Scoped = NonNullable<ReturnType<typeof scoped>>;

function exactRelease(row: Row, target: Scoped, now: number) {
  const saved = operation.safeParse(row.intake_context[ordinaryLiveCancelHoldReleaseKey]);
  if (!saved.success) return null;
  const { startedAtMs, verified, ...binding } = saved.data;
  return isDeepStrictEqual(binding, target.binding) && startedAtMs >= target.claim.attempt.claimedAtMs && startedAtMs <= now
    && (!verified || (verified.readAtMs >= startedAtMs && verified.readAtMs <= now
      && verified.canceledAtMs >= Math.floor(target.claim.attempt.claimedAtMs / 1000) * 1000
      && verified.canceledAtMs <= verified.readAtMs)) ? saved.data : null;
}

function confirmZero(raw: unknown, target: Scoped, now: number) {
  const proof = ordinaryBookingHoldEvidence.safeParse(raw);
  if (!proof.success) return null;
  const found = proof.data;
  return found.status === 'canceled' && found.amountReceived === 0 && found.amountCapturable === 0 && found.canceledAtMs !== null
    && found.cancellationReason !== null && found.bindingDigest === target.binding.digest && found.generation === target.binding.generation
    && found.intentId === target.binding.intentId && isDeepStrictEqual(found.card, target.claim.booking.card)
    && found.canceledAtMs >= Math.floor(target.claim.attempt.claimedAtMs / 1000) * 1000
    && found.readAtMs >= found.canceledAtMs && found.readAtMs <= now && now - found.readAtMs <= 60_000
    ? { canceledAtMs: found.canceledAtMs, readAtMs: found.readAtMs } : null;
}

export function readOrdinaryCancellationHoldRelease(row: Row, owner: Owner, requested: unknown, now: number) {
  const target = scoped(row, owner, requested, now);
  const saved = target && exactRelease(row, target, now);
  return saved?.verified ? { releasedWithoutCharge: true, revision: saved.revision } as const : null;
}

/** Finish only the payment prerequisite. Caller still must apply its ordinary
 * cancellation CAS to the returned exact refreshed row and handle the notice. */
export async function releaseOrdinaryUnusedBookingHoldForCancellation(expected: Row, owner: Owner, requested: unknown, ports: Ports) {
  const changed = { outcome: 'record_changed' } as const;
  const pending = { outcome: 'hold_needs_review' } as const;
  try {
    let row = await ports.readCurrent();
    if (!row || !isDeepStrictEqual(row, expected)) return changed;
    const target = scoped(row, owner, requested, Date.now());
    if (!target) return pending;
    const loadSame = async (before: Row) => {
      const current = await ports.readCurrent();
      return current && isDeepStrictEqual(current, before) && scoped(current, owner, requested, Date.now()) ? current : null;
    };
    const persist = async (before: Row, record: Release) => {
      const next = { ...before.intake_context, [ordinaryLiveCancelHoldReleaseKey]: record };
      if (!await loadSame(before) || !await ports.compareAndSave(before, next)) return null;
      const stored = await ports.readCurrent();
      return stored && scoped(stored, owner, requested, Date.now())
        && isDeepStrictEqual({ ...stored, updated_at: before.updated_at }, { ...before, intake_context: next }) ? stored : null;
    };
    let marker = exactRelease(row, target, Date.now());
    const hasMarker = Object.prototype.hasOwnProperty.call(row.intake_context, ordinaryLiveCancelHoldReleaseKey);
    if (hasMarker && !marker) return pending;
    if (marker?.verified) return { outcome: 'released_without_charge', row } as const;
    let proof = await readOrdinaryStripeLiveBookingHold(target.provider);
    const now = Date.now();
    if (!await loadSame(row)) return changed;
    const zero = confirmZero(proof, target, now);
    if (!marker && !zero) {
      const plan = planOrdinaryVisitBookingHold({ ...target.provider, now, providerHold: proof, bookingState: 'confirmed' });
      if (plan.outcome !== 'held') return pending;
      const dispatch = operation.parse({ ...target.binding, startedAtMs: Date.now(), verified: null });
      const before = row;
      proof = await cancelExactOrdinaryStripeLiveBookingHold(target.provider, async () => {
        const saved = await persist(before, dispatch);
        if (!saved) return false;
        row = saved;
        marker = dispatch;
        return true;
      });
    }
    const verified = confirmZero(proof, target, Date.now());
    if (!row || !await loadSame(row)) return changed;
    if (!verified || (marker && verified.canceledAtMs < Math.floor(marker.startedAtMs / 1000) * 1000)) return pending;
    const record = operation.parse({ ...(marker ?? { ...target.binding, startedAtMs: verified.readAtMs }), verified });
    const saved = await persist(row, record);
    return saved && readOrdinaryCancellationHoldRelease(saved, owner, requested, Date.now())
      ? { outcome: 'released_without_charge', row: saved } as const : changed;
  } catch { return pending; }
}
