import 'server-only';

import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { ordinaryLiveCardWitness, readOrdinaryBookedLiveCard } from '@/lib/ordinary-booked-live-card';
import { ordinaryVisitPaymentReview, ordinaryVisitPaymentApprovalBasis } from '@/lib/ordinary-visit-payment-approval';
import { savedVisitTotalReviewTerms } from '@/lib/visit-payment-review';
import type { ReceiptRow } from '@/lib/operational-visit-receipt';

export const ordinaryPaymentStageKey = 'operationalOrdinaryVisitPaymentStage';
const stageKind = 'ordinary_visit_payment_stage_v1';
export const ordinaryPaymentStageSchema = z.object({
  kind: z.literal(stageKind),
  basis: ordinaryVisitPaymentApprovalBasis,
  terms: savedVisitTotalReviewTerms,
  card: ordinaryLiveCardWitness,
  approvedAt: z.iso.datetime(),
  stagedAt: z.iso.datetime(),
}).strict();

/** One private claim per visit; a conflicting or corrupt claim is never overwritten.
 * This records readiness only. A later payment action must freshly revalidate it.
 */
export function planOrdinaryVisitPaymentStage(row: ReceiptRow, ownerId: string, now: number,
  requested: { revision: number; totalCents: number }, freshlyCheckedCard: unknown) {
  const review = ordinaryVisitPaymentReview(row, ownerId, now);
  if (!review?.approvedAt || review.view.revision !== requested.revision
    || review.basis.totalCents !== requested.totalCents) return null;
  const card = readOrdinaryBookedLiveCard(row.intake_context, review.terms);
  if (!card || !isDeepStrictEqual(card, freshlyCheckedCard)) return null;
  const binding = { kind: stageKind, basis: review.basis, terms: review.terms, card, approvedAt: review.approvedAt } as const;
  if (Object.prototype.hasOwnProperty.call(row.intake_context, ordinaryPaymentStageKey)) {
    const saved = ordinaryPaymentStageSchema.safeParse(row.intake_context[ordinaryPaymentStageKey]);
    if (!saved.success) return null;
    const { stagedAt, ...actual } = saved.data;
    if (Date.parse(stagedAt) < Date.parse(binding.approvedAt)
      || Date.parse(stagedAt) > now || !isDeepStrictEqual(actual, binding)) return null;
    return { state: 'unchanged', record: saved.data } as const;
  }
  const record = ordinaryPaymentStageSchema.parse({ ...binding, stagedAt: new Date(now).toISOString() });
  return { state: 'new', record, next: { ...row.intake_context, [ordinaryPaymentStageKey]: record } } as const;
}
