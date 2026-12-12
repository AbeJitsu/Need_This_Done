import { z } from 'zod';

const quantity = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const revision = quantity.max(Number.MAX_SAFE_INTEGER - 1);

export const ordinaryVisitPaymentApprovalInput = z.object({
  action: z.literal('approve_visit_total'), revision, totalCents: quantity.positive(),
}).strict();

export const ordinaryCheckoutCardPreflightInput = ordinaryVisitPaymentApprovalInput.extend({
  action: z.literal('check_visit_payment_card'),
});

export const ordinaryPaymentStageInput = ordinaryVisitPaymentApprovalInput.extend({
  action: z.literal('stage_visit_payment'),
});

export const ordinaryUnconfirmedStripeInput = ordinaryVisitPaymentApprovalInput.extend({
  action: z.literal('prepare_visit_stripe_payment'),
});

export const ordinaryStripeRecoveryInput = ordinaryVisitPaymentApprovalInput.extend({
  action: z.literal('recover_visit_stripe_payment'),
});

export const ordinaryFinalPaymentAuthorizationInput = ordinaryVisitPaymentApprovalInput.extend({
  action: z.literal('authorize_prepared_visit_payment'),
  authorizeExactCharge: z.literal(true),
});

export const ordinaryStripeConfirmationInput = z.union([
  ordinaryVisitPaymentApprovalInput.extend({ action: z.literal('confirm_authorized_visit_payment') }),
  ordinaryVisitPaymentApprovalInput.extend({ action: z.literal('read_authorized_visit_payment') }),
]);

export const visitPaymentPrepareResultSchema = z.object({
  outcome: z.enum(['visit_payment_staged', 'visit_stripe_payment_prepared']),
  revision, totalCents: quantity.positive(), charge: z.literal('disabled'),
}).strict();

export const visitPaymentReviewSchema = z.object({
  outcome: z.literal('review_visit_total'), revision, currency: z.literal('usd'),
  travelMinutes: quantity, onSiteMinutes: quantity, travelCents: quantity, onSiteCents: quantity,
  totalCents: quantity.positive(), approval: z.enum(['required', 'approved']), charge: z.literal('disabled'),
  preparation: z.enum(['not_prepared', 'preparation_pending', 'prepared', 'needs_attention']).optional(),
}).strict().refine(view => view.travelCents + view.onSiteCents === view.totalCents
  && (view.preparation === undefined || view.approval === 'approved'));

export const customerApprovedCheckoutMode = 'customer_approved_checkout';
export const visitTotalReviewTermsVersion = 'visit_total_review_v1';
export const visitTotalReviewTermsKey = 'operationalVisitTotalReviewTerms';
export const savedVisitTotalReviewTerms = z.object({
  version: z.literal(visitTotalReviewTermsVersion), visitId: z.uuid(), userId: z.uuid(),
  bookingId: z.uuid(), agreementId: z.uuid(), approvalRevision: revision.positive(),
  rateVersion: z.string().min(1).max(64), acceptedAt: z.iso.datetime(),
}).strict();
