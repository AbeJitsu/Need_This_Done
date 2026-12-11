import 'server-only';

import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { readOrdinaryBookedLiveCard } from '@/lib/ordinary-booked-live-card';
import { readOrdinaryUnconfirmedStripeLink } from '@/lib/ordinary-visit-unconfirmed-stripe';
import { ordinaryVisitPaymentReview } from '@/lib/ordinary-visit-payment-approval';
import { planOrdinaryVisitPaymentStage } from '@/lib/ordinary-visit-payment-stage';
import type { ReceiptRow } from '@/lib/operational-visit-receipt';
import type { ordinaryFinalPaymentAuthorizationInput } from '@/lib/visit-payment-review';

export const ordinaryFinalPaymentAuthorizationKey = 'operationalOrdinaryFinalPaymentAuthorization';
const kind = 'ordinary_final_payment_authorization_v1';
const terms = z.object({
  kind: z.literal(kind),
  stageDigest: z.string().regex(/^[a-f0-9]{64}$/),
  intentId: z.string().regex(/^pi_[A-Za-z0-9]{1,120}$/),
  revision: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER - 1),
  totalCents: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  currency: z.literal('usd'),
  authorizedAt: z.iso.datetime(),
}).strict();

/** Authorizes only the exact saved attempt/amount. No payment operation is performed here. */
export function planOrdinaryFinalPaymentAuthorization(row: ReceiptRow, ownerId: string, now: number,
  requested: z.infer<typeof ordinaryFinalPaymentAuthorizationInput>) {
  if (requested.authorizeExactCharge !== true) return null;
  const review = ordinaryVisitPaymentReview(row, ownerId, now);
  if (!review || review.view.approval !== 'approved' || review.view.revision !== requested.revision
    || review.basis.totalCents !== requested.totalCents) return null;
  const context = row.intake_context;
  const card = readOrdinaryBookedLiveCard(context, review.terms);
  const stage = card ? planOrdinaryVisitPaymentStage(row, ownerId, now, requested, card) : null;
  if (stage?.state !== 'unchanged') return null;
  const linked = readOrdinaryUnconfirmedStripeLink(stage.record, context);
  if (!linked) return null;
  const binding = { kind, ...linked, revision: review.view.revision, totalCents: review.basis.totalCents, currency: 'usd' } as const;
  if (Object.prototype.hasOwnProperty.call(context, ordinaryFinalPaymentAuthorizationKey)) {
    const saved = terms.safeParse(context[ordinaryFinalPaymentAuthorizationKey]);
    if (!saved.success) return null;
    const { authorizedAt, ...matching } = saved.data;
    if (!isDeepStrictEqual(binding, matching) || Date.parse(authorizedAt) < Date.parse(stage.record.stagedAt)
      || Date.parse(authorizedAt) > now) return null;
    return { state: 'unchanged', record: saved.data } as const;
  }
  const record = terms.parse({ ...binding, authorizedAt: new Date(now).toISOString() });
  return { state: 'new', record, next: { ...context, [ordinaryFinalPaymentAuthorizationKey]: record } } as const;
}
