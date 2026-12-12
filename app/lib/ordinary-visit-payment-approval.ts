import 'server-only';

import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { customerApprovedCheckoutMode, savedVisitTotalReviewTerms, visitTotalReviewTermsKey,
  type ordinaryVisitPaymentApprovalInput } from '@/lib/visit-payment-review';
import { operationalVisitAccessSettings } from '@/lib/operational-visit-access';
import { readFrozenOperationalVisitCheckout, type ReceiptRow } from '@/lib/operational-visit-receipt';

const cents = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const revision = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER - 1);
export const ordinaryVisitPaymentApprovalBasis = z.object({
  visitId: z.uuid(), userId: z.uuid(), bookingId: z.uuid(), agreementId: z.uuid(),
  approvalRevision: revision.positive(), rateVersion: z.string().min(1),
  endedAtMs: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  currency: z.literal('usd'), travelMinutes: cents, onSiteMinutes: cents,
  travelCents: cents, onSiteCents: cents, totalCents: cents.positive(),
}).strict();

const approval = z.object({
  kind: z.literal('ordinary_exact_total_approval_v1'),
  basis: ordinaryVisitPaymentApprovalBasis,
  approvedAt: z.iso.datetime(),
}).strict();
export const ordinaryVisitPaymentApprovalKey = 'operationalOrdinaryVisitPaymentApproval';
export function ordinaryVisitPaymentApprovalSettings(env = process.env) {
  if (env.CALMER_ORDINARY_VISIT_PAYMENT_APPROVAL_ENABLED !== 'true' || env.ENV_TARGET !== 'cloud'
    || env.VERCEL_ENV !== 'production' || env.OFFLINE_ASSEMBLY_PROOF !== 'false'
    || env.CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_ENABLED === 'true'
    || env.CALMER_ORDINARY_STRIPE_TEST_CARD_SETUP_ENABLED === 'true') return null;
  return operationalVisitAccessSettings(env);
}

/** Customer, booking and agreed rates are derived from an authenticated saved row.
 * A no-charge booking is never promoted to a billable booking here.
 */
export function ordinaryVisitPaymentReview(row: ReceiptRow, ownerId: string, now: number) {
  const context = row.intake_context;
  if (row.user_id.toLowerCase() === ownerId.toLowerCase() || !Number.isSafeInteger(now)
    || context.operationalHostedCardTestFixture === true || context.operationalOrdinaryCardTestEligible === true) return null;
  const frozen = readFrozenOperationalVisitCheckout(row, ownerId, now, customerApprovedCheckoutMode);
  if (!frozen || frozen.checkout.outcome === 'no_answer') return null;
  const consent = savedVisitTotalReviewTerms.safeParse(context[visitTotalReviewTermsKey]);
  if (!consent.success || consent.data.visitId !== row.id || consent.data.userId !== row.user_id
    || consent.data.bookingId !== frozen.booking.id || consent.data.agreementId !== frozen.agreement.agreementId
    || consent.data.approvalRevision !== frozen.agreement.approvalRevision || consent.data.rateVersion !== frozen.agreement.rates.version
    || consent.data.acceptedAt !== frozen.agreement.consentedAt) return null;
  const { travelCents, onSiteCents, totalCents, travelMinutes, onSiteMinutes } = frozen.checkout;
  if (travelCents + onSiteCents !== totalCents) return null;
  const basis = ordinaryVisitPaymentApprovalBasis.safeParse({
    visitId: row.id, userId: row.user_id, bookingId: frozen.booking.id, agreementId: frozen.agreement.agreementId,
    approvalRevision: frozen.agreement.approvalRevision, rateVersion: frozen.agreement.rates.version,
    endedAtMs: frozen.end, currency: 'usd', travelMinutes, onSiteMinutes, travelCents, onSiteCents, totalCents,
  });
  if (!basis.success || basis.data.endedAtMs > now) return null;
  const exists = Object.prototype.hasOwnProperty.call(context, ordinaryVisitPaymentApprovalKey);
  const stored = approval.safeParse(context[ordinaryVisitPaymentApprovalKey]);
  const approvedAt = stored.success ? Date.parse(stored.data.approvedAt) : NaN;
  const approved = stored.success && approvedAt >= basis.data.endedAtMs && approvedAt <= now
    && isDeepStrictEqual(stored.data.basis, basis.data);
  if (exists && !approved) return null;
  // The private basis never travels to the browser.
  const view = { outcome: 'review_visit_total', revision: frozen.revision, currency: 'usd',
    travelMinutes, onSiteMinutes, travelCents, onSiteCents, totalCents,
    approval: approved ? 'approved' : 'required', charge: 'disabled',
    ...(frozen.checkout.outcome === 'travel_cancellation' ? { travelCancellation: true as const } : {}),
  } as const;
  return { basis: basis.data, terms: consent.data, approvedAt: approved ? stored.data.approvedAt : null, view };
}

export function planOrdinaryVisitPaymentApproval(row: ReceiptRow, ownerId: string, now: number,
  input: z.infer<typeof ordinaryVisitPaymentApprovalInput>) {
  const review = ordinaryVisitPaymentReview(row, ownerId, now);
  if (!review || review.view.revision !== input.revision || review.view.totalCents !== input.totalCents) return null;
  if (review.view.approval === 'approved') return { state: 'unchanged', view: review.view } as const;
  const parsed = approval.safeParse({ kind: 'ordinary_exact_total_approval_v1', basis: review.basis,
    approvedAt: new Date(now).toISOString() });
  return parsed.success ? { state: 'new', next: { ...row.intake_context, [ordinaryVisitPaymentApprovalKey]: parsed.data } } as const : null;
}
