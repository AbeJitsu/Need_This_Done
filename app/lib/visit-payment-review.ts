import { z } from 'zod';
import { visitBookingHoldPolicy } from '@/lib/visit-pricing';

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

export const stripeIssuerVerificationInput = ordinaryVisitPaymentApprovalInput.extend({
  action: z.literal('start_visit_bank_verification'),
});

const stripeIssuerHandoff = z.object({
  account: z.string().regex(/^acct_[A-Za-z0-9]{1,120}$/),
  clientSecret: z.string().regex(/^pi_[A-Za-z0-9]{1,120}_secret_[A-Za-z0-9]{1,180}$/),
}).strict();

export const stripeIssuerVerificationResult = stripeIssuerHandoff.extend({
  outcome: z.literal('verify_with_bank'), revision, totalCents: quantity.positive(),
  publishableKey: z.string().regex(/^pk_live_[A-Za-z0-9]+$/),
}).strict();

export const stripeLiveHoldIssuerVerificationResult = stripeIssuerHandoff.extend({
  outcome: z.literal('verify_live_hold_with_bank'), revision: revision.positive(),
  amountCents: z.literal(visitBookingHoldPolicy.amountCents),
  publishableKey: z.string().regex(/^pk_live_[A-Za-z0-9]+$/),
}).strict();

export const stripeTestHoldIssuerVerificationResult = stripeIssuerHandoff.extend({
  outcome: z.literal('verify_test_hold_with_bank'), revision: revision.positive(),
  amountCents: z.literal(visitBookingHoldPolicy.amountCents),
  publishableKey: z.string().regex(/^pk_test_[A-Za-z0-9]+$/),
}).strict();

export const stripeTestTipIssuerVerificationResult = stripeIssuerHandoff.extend({
  outcome: z.literal('verify_test_tip_with_bank'), revision: revision.positive(),
  totalCents: quantity.positive(), tipCents: quantity.positive(),
  publishableKey: z.string().regex(/^pk_test_[A-Za-z0-9]+$/),
}).strict();

export const stripeOrdinaryTipIssuerVerificationResult = stripeIssuerVerificationResult.extend({
  outcome: z.literal('verify_tip_with_bank'), tipCents: quantity.positive(),
}).strict();

export const visitChargeStatusSchema = z.object({
  outcome: z.enum(['paid', 'issuer_verification_required', 'processing', 'not_paid', 'canceled', 'not_confirmed', 'unverified']),
  revision, totalCents: quantity.positive(), followupReady: z.literal(true).optional(),
}).strict();

export const visitChargeAuthorizationResult = visitChargeStatusSchema.pick({ revision: true, totalCents: true }).extend({
  outcome: z.literal('visit_payment_authorization_saved'), charge: z.literal('disabled'),
}).strict();

export const ordinaryStripeConfirmationInput = z.union([
  ordinaryVisitPaymentApprovalInput.extend({ action: z.literal('confirm_authorized_visit_payment') }),
  ordinaryVisitPaymentApprovalInput.extend({ action: z.literal('read_authorized_visit_payment') }),
]);

export const visitPaymentPrepareResultSchema = z.object({
  outcome: z.enum(['visit_payment_staged', 'visit_stripe_payment_prepared']),
  revision, totalCents: quantity.positive(), charge: z.literal('disabled'),
  checkout: z.enum(['ready_to_pay', 'check_payment']).optional(),
}).strict().refine(result => result.checkout === undefined || result.outcome === 'visit_stripe_payment_prepared');

export const visitPaymentReviewSchema = z.object({
  outcome: z.literal('review_visit_total'), revision, currency: z.literal('usd'), travelCancellation: z.literal(true).optional(),
  travelMinutes: quantity, onSiteMinutes: quantity, travelCents: quantity, onSiteCents: quantity,
  totalCents: quantity.positive(), approval: z.enum(['required', 'approved']), charge: z.literal('disabled'),
  checkout: z.enum(['ready_to_pay', 'check_payment']).optional(),
  funding: z.enum(['booking_hold', 'booking_hold_replacement']).optional(),
  replacement: z.enum(['authorize', 'check_authorization', 'verify_bank', 'ready_to_pay', 'check_payment', 'needs_attention']).optional(),
  preparation: z.enum(['not_prepared', 'preparation_pending', 'prepared', 'needs_attention']).optional(),
}).strict().refine(view => view.travelCents + view.onSiteCents === view.totalCents
  && (!view.travelCancellation || (view.onSiteCents === 0 && view.onSiteMinutes === 0))
  && (view.preparation === undefined || view.approval === 'approved')
  && (view.checkout === undefined || (view.approval === 'approved' && view.preparation === 'prepared'))
  && (view.funding === 'booking_hold' ? view.checkout !== undefined && !view.replacement && view.totalCents <= visitBookingHoldPolicy.amountCents
    : view.funding === 'booking_hold_replacement' ? view.approval === 'approved' && !view.checkout && view.replacement !== undefined
      && view.totalCents > visitBookingHoldPolicy.amountCents : !view.replacement));

export const customerApprovedCheckoutMode = 'customer_approved_checkout';
export const visitTotalReviewTermsVersion = 'visit_total_review_v1';
export const visitTotalReviewTermsKey = 'operationalVisitTotalReviewTerms';
export const savedVisitTotalReviewTerms = z.object({
  version: z.literal(visitTotalReviewTermsVersion), visitId: z.uuid(), userId: z.uuid(),
  bookingId: z.uuid(), agreementId: z.uuid(), approvalRevision: revision.positive(),
  rateVersion: z.string().min(1).max(64), acceptedAt: z.iso.datetime(),
}).strict();
