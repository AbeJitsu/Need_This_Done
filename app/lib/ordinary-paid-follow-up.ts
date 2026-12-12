import 'server-only';

import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import type { ReceiptRow } from '@/lib/operational-visit-receipt';
import { readOrdinaryPaidCheckoutScope, readSavedOrdinaryPaidCheckout } from '@/lib/ordinary-paid-checkout-evidence';
import { readOrdinaryLiveHoldPaidCheckout } from '@/lib/ordinary-stripe-live-booking-hold';
import { ordinaryPaidTipAuthorizationKey, ordinaryPaidTipPreparationDispatchKey } from '@/lib/ordinary-paid-tip-authorization';
import { previewVisitTip, readSavedTestVisitTip, readSavedVisitReview, readVisitRating, visitRating, visitReview, visitTipPercent } from '@/lib/visit-feedback';

const followUpRevision = z.number().int().positive().max(Number.MAX_SAFE_INTEGER - 1);
const revision = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER - 1);
const revisionKey = 'operationalOrdinaryPaidFollowUpRevision';

export const ordinaryPaidFollowUpInput = z.discriminatedUnion('action', [
  z.object({ action: z.literal('rating'), revision, rating: visitRating }).strict(),
  z.object({ action: z.literal('review'), revision, review: visitReview }).strict(),
  z.object({ action: z.literal('withdraw_review_permission'), revision }).strict(),
  z.object({ action: z.literal('dismiss_rebooking'), revision }).strict(),
  z.object({ action: z.literal('tip'), revision, percent: visitTipPercent }).strict(),
  z.object({ action: z.literal('withdraw_tip'), revision }).strict(),
]);

/** Pure read of durable evidence; never contacts Stripe or treats an authorization as collected. */
export function readOrdinaryPaidFollowUp(row: ReceiptRow, ownerId: string, now: number, verifiedHoldOrigin?: string) {
  const hold = verifiedHoldOrigin ? readOrdinaryLiveHoldPaidCheckout(row, ownerId, verifiedHoldOrigin, now) : null;
  const ordinary = verifiedHoldOrigin ? null : readOrdinaryPaidCheckoutScope(row, ownerId, now);
  if (!hold && (!ordinary || !readSavedOrdinaryPaidCheckout(ordinary, now))) return null;
  const scope = hold ?? (ordinary && { revision: ordinary.consent.revision, basis: ordinary.basis });
  if (!scope) return null;
  const context = row.intake_context;

  const rating = readVisitRating(context.operationalVisitFeedback);
  const savedReview = readSavedVisitReview(context.operationalVisitReview);
  const laborCents = scope.basis.onSiteCents;
  const tipChoice = readSavedTestVisitTip(context.operationalVisitTip, laborCents);
  const dismissed = context.operationalRebookingPromptDismissed === true;
  const followUp = context[revisionKey] === undefined ? 0 : followUpRevision.safeParse(context[revisionKey]);
  if ((followUp !== 0 && !followUp.success) || (context.operationalVisitFeedback !== undefined && rating === null)
    || (context.operationalVisitReview !== undefined && (!savedReview || !rating))
    || (context.operationalVisitTip !== undefined && (!tipChoice || (tipChoice.percent > 0 && tipChoice.cents < 1)))
    || (context.operationalRebookingPromptDismissed !== undefined && !dismissed)) return null;

  // Intentionally expose no provider IDs, authorization digest or raw customer data.
  return {
    revision: followUp === 0 ? 0 : followUp.data,
    paymentRevision: scope.revision,
    rating,
    review: savedReview,
    rebookingDismissed: dismissed,
    laborCents, tipChoice,
  };
}

/** Caller must scope to the authenticated customer and compare-and-save the row. */
export function planOrdinaryPaidFollowUp(row: ReceiptRow, ownerId: string, now: number,
  input: z.infer<typeof ordinaryPaidFollowUpInput>, verifiedHoldOrigin?: string) {
  const current = readOrdinaryPaidFollowUp(row, ownerId, now, verifiedHoldOrigin);
  if (!current || current.revision !== input.revision || current.revision >= Number.MAX_SAFE_INTEGER - 1) return null;
  const at = new Date(now).toISOString();
  let patch: Record<string, unknown>;
  switch (input.action) {
    case 'rating':
      if (current.rating !== null) return current.rating === input.rating ? { state: 'unchanged', view: current } as const : null;
      patch = { operationalVisitFeedback: { rating: input.rating, submittedAt: at } };
      break;
    case 'review':
      if (!current.rating) return null;
      if (current.review) return isDeepStrictEqual(current.review, input.review) ? { state: 'unchanged', view: current } as const : null;
      patch = { operationalVisitReview: { review: input.review, submittedAt: at } };
      break;
    case 'withdraw_review_permission':
      if (!current.review) return null;
      if (current.review.permission === 'private') return { state: 'unchanged', view: current } as const;
      patch = { operationalVisitReview: { review: { permission: 'private', comment: current.review.comment }, submittedAt: at } };
      break;
    case 'tip': {
      if (current.tipChoice) return current.tipChoice.percent === input.percent ? { state: 'unchanged', view: current } as const : null;
      const cents = previewVisitTip(current.laborCents, input.percent);
      if (input.percent > 0 && cents < 1) return null;
      patch = { operationalVisitTip: { percent: input.percent, cents, selectedAt: at } };
      break;
    }
    case 'withdraw_tip':
      if (!current.tipChoice || Object.prototype.hasOwnProperty.call(row.intake_context, ordinaryPaidTipPreparationDispatchKey)) return null;
      if (current.tipChoice.percent === 0) return { state: 'unchanged', view: current } as const;
      patch = { operationalVisitTip: { percent: 0, cents: 0, selectedAt: at } };
      break;
    case 'dismiss_rebooking':
      if (current.rebookingDismissed) return { state: 'unchanged', view: current } as const;
      patch = { operationalRebookingPromptDismissed: true };
      break;
  }
  // Do not increment workflow.revision: saved authorization depends on that immutable checkout revision.
  const next: Record<string, unknown> = { ...row.intake_context, ...patch, [revisionKey]: current.revision + 1 };
  if (input.action === 'withdraw_tip') delete next[ordinaryPaidTipAuthorizationKey];
  const view = readOrdinaryPaidFollowUp({ ...row, intake_context: next }, ownerId, now, verifiedHoldOrigin);
  return view ? { state: 'new', next, view } as const : null;
}
