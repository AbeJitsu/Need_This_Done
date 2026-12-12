import 'server-only';

import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { ordinaryBookedLiveCardKey, ordinaryLiveCardWitness } from '@/lib/ordinary-booked-live-card';
import { ordinaryLiveBookingHoldAttemptKey, ordinaryLiveBookingHoldConsentKey, ordinaryLiveBookingHoldDispatchKey, ordinaryLivePendingHoldReleaseKey }
  from '@/lib/ordinary-live-booking-hold-gate';
import { ordinaryLiveCardProofForReservation } from '@/lib/ordinary-stripe-live-card-adapter';
import { cancelExactOrdinaryStripeLiveBookingHold, ordinaryLiveBookingHoldReleaseEnabled,
  readOrdinaryStripeLiveBookingHold, recoverOrdinaryStripeLiveBookingHold } from '@/lib/ordinary-stripe-live-booking-hold';
import { readOperationalBookingContext, readOperationalProposal } from '@/lib/operational-visit-booking';
import { ordinaryBookingHoldAttempt, ordinaryBookingHoldAttemptKey, ordinaryBookingHoldConsentKey, ordinaryBookingHoldEvidence,
  planOrdinaryVisitBookingHold, readOrdinaryBookingHoldConsent, readExactOrdinaryBookingHoldClaim } from '@/lib/ordinary-visit-booking-hold';
import { visitTotalReviewTermsKey } from '@/lib/visit-payment-review';
import { visitPreferredClockTime } from '@/lib/visit-request';
import { buildVisitWindow, MIN_VISIT_RESERVATION_MINUTES } from '@/lib/visit-scheduling';

export { ordinaryLivePendingHoldReleaseKey } from '@/lib/ordinary-live-booking-hold-gate';
const instant = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const decline = z.object({
  action: z.literal('decline'), revision: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER - 1),
  suggestionId: z.uuid(), alternate: z.object({ date: z.iso.date(), time: visitPreferredClockTime }).strict().optional(),
}).strict();
const markerSchema = z.object({
  kind: z.literal('ordinary_live_pending_hold_release_v1'), decline,
  digest: ordinaryBookingHoldEvidence.shape.bindingDigest, generation: ordinaryBookingHoldEvidence.shape.generation,
  intentId: ordinaryBookingHoldEvidence.shape.intentId, startedAtMs: instant,
  verified: z.object({ canceledAtMs: instant, readAtMs: instant }).strict().nullable(),
}).strict();

type Row = {
  id: string; user_id: string; email: string; updated_at: string; intake_context: Record<string, unknown>;
  visit_scheduled_start: unknown; visit_scheduled_end: unknown; visit_change_request: unknown;
};
type Customer = { customerId: string; ownerId: string; origin: string };
type Ports = {
  readCurrent(): Promise<Row | null>;
  /** Existing pre-booking CAS for exact owned quote and null slot columns. */
  compareAndSave(expected: Row, next: Row['intake_context']): Promise<boolean>;
};

function quote(row: Row, user: Customer, requested: unknown, now: number) {
  const ctx = row.intake_context;
  const parsed = decline.safeParse(requested);
  const context = readOperationalBookingContext(ctx);
  if (!parsed.success || !context || !ordinaryLiveBookingHoldReleaseEnabled(user.origin)
    || row.user_id !== user.customerId || row.user_id === user.ownerId || row.visit_scheduled_start !== null
    || row.visit_scheduled_end !== null || row.visit_change_request !== null
    || ctx.operationalBookingPaymentMode !== undefined || ctx.customerBookedSuggestionId !== undefined
    || ctx.operationalVisitClock !== undefined || ctx.operationalHostedCardTestFixture === true
    || ctx.operationalOrdinaryCardTestEligible === true || ctx.operationalBookingHoldCheckoutFixture === true
    || [ordinaryBookingHoldAttemptKey, ordinaryBookingHoldConsentKey, ordinaryBookedLiveCardKey, visitTotalReviewTermsKey]
      .some(key => Object.prototype.hasOwnProperty.call(ctx, key))
    || context.workflow.revision !== parsed.data.revision
    || (parsed.data.alternate && !buildVisitWindow(parsed.data.alternate.date, parsed.data.alternate.time, MIN_VISIT_RESERVATION_MINUTES, now))) return null;
  const proposal = readOperationalProposal(context, now);
  return proposal?.suggestion.id === parsed.data.suggestionId ? { proposal, action: parsed.data } : null;
}
type Quote = NonNullable<ReturnType<typeof quote>>;

function hold(row: Row, customer: Customer, exact: Quote, witness: unknown, now: number) {
  const card = ordinaryLiveCardWitness.safeParse(witness);
  if (!card.success) return null;
  const ctx = row.intake_context;
  const { proposal } = exact;
  const currentBooking = { visitId: row.id, userId: row.user_id, proposalId: proposal.suggestion.id,
    quoteRevision: proposal.offer.approvalRevision, startsAtMs: Date.parse(proposal.suggestion.start), card: card.data };
  const provider = { origin: customer.origin, ownerId: customer.ownerId, currentBooking,
    savedConsent: ctx[ordinaryLiveBookingHoldConsentKey], savedAttempt: ctx[ordinaryLiveBookingHoldAttemptKey],
    savedDispatch: ctx[ordinaryLiveBookingHoldDispatchKey] };
  const claim = readExactOrdinaryBookingHoldClaim(currentBooking, provider.savedConsent, provider.savedAttempt, now);
  if (!claim || claim.attempt.generation !== 1 || !isDeepStrictEqual(provider.savedDispatch,
    { bindingDigest: claim.digest, generation: claim.attempt.generation })) return null;
  return { provider, claim, action: exact.action };
}
type Hold = NonNullable<ReturnType<typeof hold>>;

function confirmedZero(raw: unknown, held: Hold, now: number) {
  const checked = ordinaryBookingHoldEvidence.safeParse(raw);
  if (!checked.success) return null;
  const proof = checked.data;
  return proof.status === 'canceled' && proof.amountReceived === 0 && proof.amountCapturable === 0
    && proof.intentId === held.claim.attempt.intentId && proof.bindingDigest === held.claim.digest
    && proof.generation === held.claim.attempt.generation && isDeepStrictEqual(proof.card, held.claim.booking.card)
    && proof.cancellationReason !== null && proof.canceledAtMs !== null
    && proof.canceledAtMs >= Math.floor(held.claim.attempt.claimedAtMs / 1000) * 1000
    && proof.canceledAtMs <= proof.readAtMs && proof.readAtMs <= now && now - proof.readAtMs <= 60_000
    ? { canceledAtMs: proof.canceledAtMs, readAtMs: proof.readAtMs } : null;
}

function savedRelease(row: Row, held: Hold, now: number) {
  const checked = markerSchema.safeParse(row.intake_context[ordinaryLivePendingHoldReleaseKey]);
  if (!checked.success) return null;
  const { verified, startedAtMs, ...binding } = checked.data;
  return isDeepStrictEqual(binding, { kind: 'ordinary_live_pending_hold_release_v1', decline: held.action, digest: held.claim.digest,
    generation: held.claim.attempt.generation, intentId: held.claim.attempt.intentId })
    && startedAtMs >= held.claim.attempt.claimedAtMs && startedAtMs <= now && (!verified ||
      (verified.readAtMs >= startedAtMs && verified.readAtMs <= now && verified.canceledAtMs <= verified.readAtMs
        && verified.canceledAtMs >= Math.floor(held.claim.attempt.claimedAtMs / 1000) * 1000)) ? checked.data : null;
}

/**
 * Only for a currently valid, exact decline/alternate on an unreserved quote.
 * A full slot or lost reply does not prevent removing the obsolete hold; an
 * invalid or expired quote does. Do not reuse this on a scheduled visit.
 * The caller owns final decline/alternate CAS and must block quote mutations
 * that could authorize/accept another hold once a release marker is present.
 */
export async function releaseOrdinaryPendingBookingHoldForDecline(expected: Row, customer: Customer, requested: unknown, ports: Ports) {
  const changed = { outcome: 'record_changed' } as const;
  const pending = { outcome: 'hold_needs_review' } as const;
  try {
    let row = await ports.readCurrent();
    if (!row || !isDeepStrictEqual(row, expected)) return changed;
    const currentQuote = quote(row, customer, requested, Date.now());
    if (!currentQuote) return pending;
    const card = await ordinaryLiveCardProofForReservation({
      visitId: row.id, userId: row.user_id, suggestionId: currentQuote.proposal.suggestion.id,
      revision: currentQuote.proposal.offer.approvalRevision,
    }, row.intake_context);
    const same = async (before: Row) => {
      const current = await ports.readCurrent();
      return current && isDeepStrictEqual(current, before)
        && isDeepStrictEqual(quote(current, customer, requested, Date.now()), currentQuote) ? current : null;
    };
    const persist = async (before: Row, next: Row['intake_context']) => {
      if (!await same(before) || !await ports.compareAndSave(before, next)) return null;
      const saved = await ports.readCurrent();
      return saved && isDeepStrictEqual(quote(saved, customer, requested, Date.now()), currentQuote)
        && isDeepStrictEqual({ ...saved, updated_at: before.updated_at }, { ...before, intake_context: next }) ? saved : null;
    };
    let exact = hold(row, customer, currentQuote, card, Date.now());
    if (!exact || !await same(row)) return pending;
    let marker = savedRelease(row, exact, Date.now());
    const hasMarker = Object.prototype.hasOwnProperty.call(row.intake_context, ordinaryLivePendingHoldReleaseKey);
    if (hasMarker && !marker) return pending;
    if (marker?.verified) return { outcome: 'released_without_charge', row } as const;
    let proof;
    if (exact.claim.attempt.intentId) proof = await readOrdinaryStripeLiveBookingHold(exact.provider);
    else {
      // A lost creation reply can be recovered, never replayed.
      const found = await recoverOrdinaryStripeLiveBookingHold(exact.provider);
      const now = Date.now();
      const witnessed = ordinaryBookingHoldEvidence.safeParse(found);
      if (!witnessed.success || witnessed.data.bindingDigest !== exact.claim.digest
        || witnessed.data.generation !== exact.claim.attempt.generation || !isDeepStrictEqual(witnessed.data.card, exact.claim.booking.card)
        || witnessed.data.amountReceived !== 0 || witnessed.data.readAtMs < exact.claim.attempt.claimedAtMs
        || witnessed.data.readAtMs > now || now - witnessed.data.readAtMs > 60_000
        || (witnessed.data.status !== 'requires_capture' && witnessed.data.status !== 'canceled')) return pending;
      const linked = { ...exact.claim.attempt, intentId: witnessed.data.intentId,
        captureBeforeMs: witnessed.data.status === 'requires_capture' ? witnessed.data.captureBeforeMs : null };
      const saved = await persist(row, { ...row.intake_context, [ordinaryLiveBookingHoldAttemptKey]: linked });
      if (!saved) return changed;
      row = saved;
      exact = hold(row, customer, currentQuote, card, Date.now());
      if (!exact) return changed;
      proof = await readOrdinaryStripeLiveBookingHold(exact.provider);
    }
    const now = Date.now();
    if (!await same(row) || !exact.claim.attempt.intentId) return changed;
    const zero = confirmedZero(proof, exact, now);
    const binding = { kind: 'ordinary_live_pending_hold_release_v1', decline: exact.action, digest: exact.claim.digest,
      generation: exact.claim.attempt.generation, intentId: exact.claim.attempt.intentId } as const;
    if (!marker && !zero) {
      const plan = planOrdinaryVisitBookingHold({ ...exact.provider, now, providerHold: proof, bookingState: 'pending' });
      if (plan.outcome !== 'held') return pending;
      // Record an issuer-verified expiry first if earlier status checks only saved an identity.
      if (exact.claim.attempt.captureBeforeMs === null) {
        const saved = await persist(row, { ...row.intake_context, [ordinaryLiveBookingHoldAttemptKey]: {
          ...exact.claim.attempt, captureBeforeMs: plan.captureBeforeMs,
        } });
        if (!saved) return changed;
        row = saved;
        exact = hold(row, customer, currentQuote, card, Date.now());
        if (!exact) return changed;
      }
      const record = markerSchema.parse({ ...binding, startedAtMs: Date.now(), verified: null });
      const before = row;
      proof = await cancelExactOrdinaryStripeLiveBookingHold(exact.provider, async () => {
        const saved = await persist(before, { ...before.intake_context, [ordinaryLivePendingHoldReleaseKey]: record });
        if (!saved) return false;
        row = saved;
        marker = record;
        return true;
      });
    }
    if (!await same(row)) return changed;
    const verified = confirmedZero(proof, exact, Date.now());
    if (!verified || (marker && verified.canceledAtMs < Math.floor(marker.startedAtMs / 1000) * 1000)) return pending;
    const record = markerSchema.parse({ ...(marker ?? { ...binding, startedAtMs: verified.readAtMs }), verified });
    const saved = await persist(row, { ...row.intake_context, [ordinaryLivePendingHoldReleaseKey]: record });
    return saved && savedRelease(saved, exact, Date.now())?.verified ? { outcome: 'released_without_charge', row: saved } as const : changed;
  } catch { return pending; }
}


export const ordinaryLivePendingHoldReleaseHistoryKey = 'operationalOrdinaryLivePendingHoldReleaseHistory';
const releasedArchive = z.object({
  release: markerSchema.refine(record => record.verified !== null),
  attempt: ordinaryBookingHoldAttempt,
  consent: z.unknown(),
  dispatch: z.object({ bindingDigest: ordinaryBookingHoldEvidence.shape.bindingDigest,
    generation: ordinaryBookingHoldEvidence.shape.generation }).strict(),
}).strict();
const historySchema = z.array(releasedArchive).max(128);

/** Merge the returned context into the existing decline update, preserving
 * historical evidence while removing only the no-longer-active hold keys.
 * This is a pure plan; not a finalization, mutation, or new authorization. */
export function planOrdinaryPendingHoldDeclineContext(row: Row, customer: Customer, requested: unknown, now: number) {
  const exact = quote(row, customer, requested, now);
  const consent = readOrdinaryBookingHoldConsent(row.intake_context[ordinaryLiveBookingHoldConsentKey]);
  const scopedHold = exact && consent && hold(row, customer, exact, consent.booking.card, now);
  const release = scopedHold && savedRelease(row, scopedHold, now);
  if (!scopedHold || !release?.verified || !consent) return null;
  const context = row.intake_context;
  const history = historySchema.safeParse(context[ordinaryLivePendingHoldReleaseHistoryKey] ?? []);
  if (!history.success || history.data.length >= 128
    || history.data.some(previous => previous.release.digest === release.digest || previous.release.intentId === release.intentId)) return null;
  const next = { ...context };
  delete next[ordinaryLivePendingHoldReleaseKey];
  delete next[ordinaryLiveBookingHoldConsentKey];
  delete next[ordinaryLiveBookingHoldAttemptKey];
  delete next[ordinaryLiveBookingHoldDispatchKey];
  next[ordinaryLivePendingHoldReleaseHistoryKey] = [...history.data, { release, attempt: scopedHold.claim.attempt,
    consent, dispatch: scopedHold.provider.savedDispatch }];
  return next;
}
