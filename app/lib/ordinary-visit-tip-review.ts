import 'server-only';

import { readOrdinaryStripeConfirmation } from '@/lib/ordinary-stripe-confirm-payment';
import { ordinaryVisitPaymentReview } from '@/lib/ordinary-visit-payment-approval';
import type { ReceiptRow } from '@/lib/operational-visit-receipt';
import { previewVisitTip, suggestedVisitTipPercent, visitTipRates } from '@/lib/visit-feedback';

/** Caller must pass the exact owned receipt and recheck it after this read.
 * An estimate is not approval to charge, and no rehearsal tip is promoted.
 */
export async function readOrdinaryVisitTipReview(row: ReceiptRow, ownerId: string, origin: string, now = Date.now()) {
  const enabled = () => process.env.CALMER_ORDINARY_VISIT_TIP_REVIEW_ENABLED === 'true';
  if (!enabled()) return null;
  const reviewed = ordinaryVisitPaymentReview(row, ownerId, now);
  if (reviewed?.view.approval !== 'approved' || reviewed.basis.onSiteCents < 1) return null;
  const { revision, totalCents } = reviewed.view;
  const settlement = await readOrdinaryStripeConfirmation(row, ownerId, origin, {
    action: 'authorize_prepared_visit_payment', authorizeExactCharge: true, revision, totalCents,
  });
  if (!enabled() || settlement.outcome !== 'paid') return null;
  const choices = visitTipRates.map(percent => ({ percent, cents: previewVisitTip(reviewed.basis.onSiteCents, percent) }))
    .filter(choice => choice.percent === 0 || choice.cents > 0);
  if (choices.length < 2) return null;
  return { outcome: 'review_optional_tip', revision, currency: 'usd', choices, defaultPercent: suggestedVisitTipPercent(reviewed.basis.onSiteCents) } as const;
}
