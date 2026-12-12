import { isDeepStrictEqual } from 'node:util';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyAuth } from '@/lib/api-auth';
import { TIMEOUT_LIMITS, withTimeout } from '@/lib/api-timeout';
import { readTravelRehearsal, travelRehearsalInput, travelRehearsalKey, travelRehearsalSaved, type TravelRehearsalPin } from '@/lib/operational-travel-cancellation-rehearsal';
import { bookingHoldCheckoutRehearsalInput, localBookingHoldCheckoutRehearsalSettings,
  planBookingHoldCheckoutRehearsal, bookingHoldTipRehearsalInput, planBookingHoldTipRehearsal, readBookingHoldCheckoutRehearsal,
  bookingHoldNextVisitRehearsalInput, planBookingHoldNextVisitRehearsal } from '@/lib/operational-booking-hold-checkout-rehearsal';
import { stripeTestHoldReceiptInput, stripeTestHoldReceiptScope, stripeTestHoldReceiptSettings,
  readTestHoldSettlementSteps, testHoldReplacementReleaseKey, testHoldReplacementCaptureKey, testHoldTipChoiceKey, testHoldTipReview, testHoldTipPaymentKey, readTestHoldTipPayment, testHoldTipConfirmationKey, readTestHoldTipConfirmation, testHoldTipExecutionKey } from '@/lib/operational-stripe-test-hold-receipt';
import { captureOrdinaryStripeTestBookingHold, readOrdinaryStripeTestBookingHoldCapture,
  ordinaryStripeTestBookingHoldReplacementEnabled, startOrdinaryStripeTestBookingHoldReplacement,
  recoverOrdinaryStripeTestBookingHoldReplacement, ordinaryStripeTestBookingHoldReplacementSettlementEnabled,
  advanceOrdinaryStripeTestBookingHoldReplacement, readOrdinaryStripeTestBookingHoldReplacementCapture,
  ordinaryStripeTestHoldTipPaymentEnabled, prepareOrdinaryStripeTestHoldTip, readPreparedOrdinaryStripeTestHoldTip,
  ordinaryStripeTestHoldTipConfirmationEnabled, planOrdinaryStripeTestHoldTipConfirmation, readSettledOrdinaryStripeTestHoldTip,
  executeOrdinaryStripeTestHoldTip, ordinaryStripeTestHoldTipExecutionEnabled,
  readOrdinaryStripeTestTipIssuerHandoff, ordinaryStripeTestHoldTipIssuerEnabled,
  type TestHoldTipPaymentDispatch } from '@/lib/ordinary-stripe-test-booking-hold';
import { ordinaryTestHoldCaptureDispatchKey, readOrdinaryTestHoldCaptureDispatch,
  ordinaryTestHoldReplacementDispatchKey, readOrdinaryTestHoldReplacement } from '@/lib/ordinary-visit-booking-hold';
import { operationalVisitAccessSettings, operationalVisitMode, verifiedOperationalVisitEmail } from '@/lib/operational-visit-access';
import { hostedStripeTestPreBookingCardSettings, readHostedPreviewBookedStripeTestPayment } from '@/lib/operational-pre-booking-stripe-test';
import { localOperationalClockNoticeSettings, localOperationalTravelCancellationSettings } from '@/lib/operational-visit-clock';
import { planOperationalBookedStripeTestConfirmation } from '@/lib/operational-visit-booked-stripe-test-attempt';
import { loadOrdinaryVisitTestSettlementStatus } from '@/lib/ordinary-visit-test-settlement-status';
import { closedOperationalVisitCheckoutScope, prepareOperationalBookedStripeTestCheckout } from '@/lib/operational-visit-booked-stripe-test-checkout';
import {
  hasOperationalVisitTestPaymentConsent, localOperationalVisitTestPaymentConsentSettings,
  operationalVisitTestPaymentConsentKey, prepareOperationalVisitTestPaymentConsent,
} from '@/lib/operational-visit-test-payment-consent';
import { ordinaryUnconfirmedStripeEnabled, ordinaryUnconfirmedStripeKey, prepareOrdinaryUnconfirmedStripe,
  ordinaryStripeRecoveryEnabled, readOrdinarySavedPreparation, recoverOrdinaryUnconfirmedStripe } from '@/lib/ordinary-visit-unconfirmed-stripe';
import { planOrdinaryFinalPaymentAuthorization } from '@/lib/ordinary-final-payment-authorization';
import { hasUnresolvedOrdinaryLiveBookingHold } from '@/lib/ordinary-live-booking-hold-gate';
import { captureOrdinaryStripeLiveBookingHold, ordinaryLiveHoldCaptureAvailability, ordinaryLiveHoldFinalCaptureKey,
  ordinaryLiveHoldPaidWitnessKey, planOrdinaryLiveHoldPaidWitness, readOrdinaryStripeLiveBookingHoldCaptureWitness,
  captureOrdinaryLiveHoldReplacement, ordinaryLiveHoldReplacementAvailability, ordinaryLiveHoldReplacementKey,
  readOrdinaryLiveHoldReplacementAuthorization, readOrdinaryLiveHoldReplacementIssuerHandoff, releaseOrdinaryLiveHoldForReplacement,
  startOrdinaryLiveHoldReplacement,
} from '@/lib/ordinary-stripe-live-booking-hold';
import { ordinaryPaidTipAuthorizationInput, ordinaryPaidTipAuthorizationKey, ordinaryPaidTipPreparationDispatchKey,
  planOrdinaryPaidTipAuthorization, readOrdinaryPaidTipAuthorization, readSavedOrdinaryPaidTipPreparation } from '@/lib/ordinary-paid-tip-authorization';
import { executeOrdinaryPaidTip, ordinaryPaidTipConfirmationInput, ordinaryPaidTipExecutionDispatchKey, ordinaryPaidTipExecutionEnabled, ordinaryPaidTipIssuerEnabled,
  ordinaryPaidTipPreparationEnabled, ordinaryPaidTipPreparedLinkKey, prepareOrdinaryPaidTip, readOrdinaryPreparedTip,
  readSettledOrdinaryPaidTip, recoverOrdinaryPreparedTip, readOrdinaryPaidTipIssuerHandoff } from '@/lib/ordinary-paid-tip-stripe-preparation';
import { ordinaryPaidFollowUpInput, planOrdinaryPaidFollowUp, readOrdinaryPaidFollowUp } from '@/lib/ordinary-paid-follow-up';
import { confirmationDispatchKey, confirmationDispatch, ordinaryPaidWitness, ordinaryPaidWitnessKey } from '@/lib/ordinary-live-paid-witness';
import { ordinaryStripeConfirmationEnabled, ordinaryStripePaidWitnessEnabled, readOrdinaryStripePaidWitness, ordinaryStripeCustomerPaymentEnabled, readOrdinaryStripeConfirmation, readOrdinaryStripeIssuerHandoff, submitOrdinaryStripeConfirmation } from '@/lib/ordinary-stripe-confirm-payment';
import { ordinaryPaymentStageKey, planOrdinaryVisitPaymentStage } from '@/lib/ordinary-visit-payment-stage';
import { readOrdinaryBookedLiveCard } from '@/lib/ordinary-booked-live-card';
import { ordinaryLiveCardSetupEnabled, recheckOrdinaryBookedLiveCard } from '@/lib/ordinary-stripe-live-card-adapter';
import { ordinaryCheckoutCardPreflightInput, ordinaryFinalPaymentAuthorizationInput, ordinaryPaymentStageInput, ordinaryUnconfirmedStripeInput, ordinaryStripeRecoveryInput, ordinaryStripeConfirmationInput, stripeIssuerVerificationInput, customerApprovedCheckoutMode, ordinaryVisitPaymentApprovalInput, type visitPaymentReviewSchema } from '@/lib/visit-payment-review';
import { ordinaryVisitPaymentApprovalSettings, ordinaryVisitPaymentReview,
  planOrdinaryVisitPaymentApproval } from '@/lib/ordinary-visit-payment-approval';
import { planOperationalReceiptFeedback, readFrozenOperationalVisitCheckout, readOperationalReceipt, receiptInput, normalizeOperationalReceiptRow, type ReceiptRow } from '@/lib/operational-visit-receipt';
import { checkRateLimit } from '@/lib/rate-limit';
import { readBoundedVisitJson } from '@/lib/read-small-visit-json';
import { getSupabaseAdmin } from '@/lib/supabase';
import { matchesVisitRequestPilotOrigin } from '@/lib/visit-request-pilot';
import { visitPreferenceDateAllowed } from '@/lib/visit-scheduling';
import { visitBookingHoldPolicy } from '@/lib/visit-pricing';
import { verifiedVisitTrackingEmail } from '@/lib/visit-tracking';

export const dynamic = 'force-dynamic';
type Params = { params: Promise<{ reference: string }> };
const fields = 'id,user_id,email,updated_at,intake_context,visit_scheduled_start,visit_scheduled_end,visit_change_request';
const reply = (body: object, status = 200) => NextResponse.json(body, { status, headers: {
  'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow',
} });
const unavailable = () => reply({ error: 'Visit receipt unavailable.' }, 404);
const conflict = () => reply({ error: 'The visit changed. Refresh to verify your saved choices.' }, 409);
const failed = () => reply({ error: 'Could not verify the visit receipt.' }, 503);
type TestPaymentPin = NonNullable<ReturnType<typeof localOperationalVisitTestPaymentConsentSettings>>;
type OwnershipPin = Pick<TestPaymentPin, 'visitId' | 'userId'>;
const testPaymentInput = z.object({
  action: z.literal('approve_test_payment'),
  revision: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER - 1),
  totalCents: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
}).strict();
const ordinaryTipAuthorizationAction = ordinaryPaidTipAuthorizationInput.extend({ action: z.literal('authorize_ordinary_paid_tip') }).strict();
const ordinaryTipPreparationAction = ordinaryTipAuthorizationAction.omit({ authorizeExactTip: true }).extend({
  action: z.literal('prepare_ordinary_paid_tip'),
}).strict();
const ordinaryTipExecutionAction = ordinaryPaidTipConfirmationInput.extend({ action: z.literal('execute_ordinary_paid_tip') }).strict();
const ordinaryTipIssuerAction = ordinaryPaidTipConfirmationInput.extend({ action: z.literal('start_ordinary_paid_tip_bank_verification') }).strict();
const ordinaryTipReadAction = ordinaryTipPreparationAction.extend({ action: z.literal('read_ordinary_paid_tip') }).strict();
const ordinaryPaidTipSettlementKey = 'operationalOrdinaryPaidTipSettlement';
const preparedOrdinaryTipLink = z.object({ intentId: z.string().regex(/^pi_[A-Za-z0-9]{1,120}$/), operationKey: z.string().min(1) }).strict();
const ordinaryTipSettlement = preparedOrdinaryTipLink.extend({
  tipCents: z.number().int().positive().max(Number.MAX_SAFE_INTEGER), verifiedAt: z.iso.datetime(),
}).strict();
const liveHoldCheckoutInput = z.union([
  ordinaryVisitPaymentApprovalInput.extend({ action: z.literal('capture_live_booking_hold'), authorizeExactCharge: z.literal(true) }).strict(),
  ordinaryVisitPaymentApprovalInput.extend({ action: z.literal('read_live_booking_hold_capture') }).strict(),
]);
const liveHoldReplacementAction = z.discriminatedUnion('action', [
  ordinaryVisitPaymentApprovalInput.extend({ action: z.literal('authorize_live_booking_hold_replacement'), acknowledgeHoldOverlap: z.literal(true) }).strict(),
  ordinaryVisitPaymentApprovalInput.extend({ action: z.literal('read_live_booking_hold_replacement') }).strict(),
  ordinaryVisitPaymentApprovalInput.extend({ action: z.literal('verify_live_booking_hold_replacement_with_bank') }).strict(),
  ordinaryVisitPaymentApprovalInput.extend({ action: z.literal('pay_live_booking_hold_replacement'), authorizeExactCharge: z.literal(true) }).strict(),
  ordinaryVisitPaymentApprovalInput.extend({ action: z.literal('read_live_booking_hold_replacement_payment') }).strict(),
]);
const inputSchema = z.union([liveHoldReplacementAction, liveHoldCheckoutInput, receiptInput, ordinaryTipAuthorizationAction, ordinaryTipPreparationAction, ordinaryTipExecutionAction, ordinaryTipReadAction, ordinaryTipIssuerAction, testPaymentInput, ordinaryVisitPaymentApprovalInput, ordinaryCheckoutCardPreflightInput,
  ordinaryPaymentStageInput, ordinaryUnconfirmedStripeInput, ordinaryStripeRecoveryInput, ordinaryFinalPaymentAuthorizationInput, ordinaryStripeConfirmationInput, stripeIssuerVerificationInput]);

function settings(): { ownerId: string; origin: string; testPayment: TestPaymentPin | null } | null {
  if (process.env.CALMER_OPERATIONAL_VISIT_RECEIPT_ENABLED !== 'true') return null;
  const testPayment = localOperationalVisitTestPaymentConsentSettings();
  if (testPayment) return { ownerId: testPayment.ownerId, origin: testPayment.origin, testPayment };
  const ordinary = operationalVisitAccessSettings();
  return ordinary ? { ...ordinary, testPayment: null } : null;
}

function mayReviewPayment(config: NonNullable<ReturnType<typeof settings>>) {
  const approval = ordinaryVisitPaymentApprovalSettings();
  return !config.testPayment && approval?.origin === config.origin && approval?.ownerId === config.ownerId;
}

function ordinaryPaidFollowUpEnabled(config: NonNullable<ReturnType<typeof settings>>) {
  return process.env.CALMER_ORDINARY_PAID_FOLLOWUP_ENABLED === 'true'
    && mayReviewPayment(config) && ordinaryStripePaidWitnessEnabled(config.origin);
}

function ordinaryTipView(row: ReceiptRow, config: NonNullable<ReturnType<typeof settings>>, now: number) {
  if (process.env.CALMER_ORDINARY_PAID_TIP_ENABLED !== 'true') return undefined;
  const authorization = readOrdinaryPaidTipAuthorization(row, config.ownerId, now, config.origin);
  if (!authorization) return undefined;
  if (authorization.state === 'authorized' && ordinaryPaidTipPreparationEnabled(config.origin, row)) {
    return { ...authorization, canPrepare: true } as const;
  }
  const linked = preparedOrdinaryTipLink.safeParse(row.intake_context[ordinaryPaidTipPreparedLinkKey]);
  const claim = readSavedOrdinaryPaidTipPreparation(row, config.ownerId, now, config.origin);
  if (authorization.state !== 'preparation_claimed') return authorization;
  if (!linked.success || linked.data.operationKey !== claim?.operationKey) {
    return { ...authorization, ...(ordinaryPaidTipPreparationEnabled(config.origin, row) ? { canRecover: true } : {}) } as const;
  }
  const execution = Object.prototype.hasOwnProperty.call(row.intake_context, ordinaryPaidTipExecutionDispatchKey);
  if (!execution) return { ...authorization, state: 'prepared',
    ...(ordinaryPaidTipExecutionEnabled(config.origin, row) ? { canPay: true } : {}) } as const;
  const paid = ordinaryTipSettlement.safeParse(row.intake_context[ordinaryPaidTipSettlementKey]);
  const verified = paid.success && paid.data.intentId === linked.data.intentId && paid.data.operationKey === linked.data.operationKey
    && paid.data.tipCents === authorization.tipCents && Date.parse(paid.data.verifiedAt) >= Date.parse(claim.dispatchedAt)
    && Date.parse(paid.data.verifiedAt) <= now;
  return verified ? { ...authorization, state: 'paid' } as const
    : { ...authorization, state: 'settlement_pending', ...(ordinaryPaidTipExecutionEnabled(config.origin, row) ? { canCheck: true } : {}),
      ...(ordinaryPaidTipIssuerEnabled(config.origin, row) ? { canVerifyWithBank: true } : {}) } as const;
}

function paidHoldFollowUpOrigin(row: ReceiptRow, config: NonNullable<ReturnType<typeof settings>>) {
  return process.env.CALMER_ORDINARY_PAID_FOLLOWUP_ENABLED === 'true' && mayReviewPayment(config)
    && Object.prototype.hasOwnProperty.call(row.intake_context, ordinaryLiveHoldPaidWitnessKey) ? config.origin : undefined;
}

function ordinaryPaidFollowUpView(row: ReceiptRow, config: NonNullable<ReturnType<typeof settings>>, now: number) {
  const holdOrigin = paidHoldFollowUpOrigin(row, config);
  if (!holdOrigin && !ordinaryPaidFollowUpEnabled(config)) return null;
  const follow = readOrdinaryPaidFollowUp(row, config.ownerId, now, holdOrigin);
  const frozen = follow && readFrozenOperationalVisitCheckout(row, config.ownerId, now, customerApprovedCheckoutMode);
  if (!follow || !frozen || frozen.revision !== follow.paymentRevision) return null;
  const { travelMinutes, onSiteMinutes, travelCents, onSiteCents, totalCents } = frozen.checkout;
  if (frozen.checkout.outcome === 'travel_cancellation') return {
    outcome: 'travel_cancellation', revision: follow.revision, travelMinutes, onSiteMinutes, travelCents, onSiteCents, totalCents,
    payment: 'verified_at_checkout', rating: null, review: null, tip: null, tipAllowed: false, rebookingDismissed: false, ordinaryTip: undefined,
  } as const;
  return { outcome: 'completed', revision: follow.revision, travelMinutes, onSiteMinutes, travelCents, onSiteCents, totalCents,
    payment: 'verified_at_checkout', rating: follow.rating, review: follow.review, tip: follow.tipChoice,
    tipAllowed: true, rebookingDismissed: follow.rebookingDismissed,
    ...(follow.tipChoice?.cents ? { ordinaryTip: ordinaryTipView(row, config, now) } : {}),
  } as const;
}

function mayCheckPaymentCard(config: NonNullable<ReturnType<typeof settings>>) {
  return process.env.CALMER_ORDINARY_CHECKOUT_CARD_PREFLIGHT_ENABLED === 'true' && mayReviewPayment(config)
    && ordinaryLiveCardSetupEnabled(config.origin);
}

function mayStagePayment(config: NonNullable<ReturnType<typeof settings>>) {
  return process.env.CALMER_ORDINARY_PAYMENT_STAGE_ENABLED === 'true' && mayCheckPaymentCard(config);
}

function mayPrepareStripePayment(config: NonNullable<ReturnType<typeof settings>>) {
  return mayStagePayment(config) && ordinaryUnconfirmedStripeEnabled(config.origin);
}

function maySaveFinalAuthorization(config: NonNullable<ReturnType<typeof settings>>) {
  return process.env.CALMER_ORDINARY_FINAL_PAYMENT_AUTHORIZATION_ENABLED === 'true' && mayPrepareStripePayment(config);
}

function visiblePaymentReview(row: ReceiptRow, config: NonNullable<ReturnType<typeof settings>>, now: number):
  z.infer<typeof visitPaymentReviewSchema> | undefined {
  const review = ordinaryVisitPaymentReview(row, config.ownerId, now);
  if (!review || review.view.approval !== 'approved') return review?.view;
  const context = row.intake_context;
  if (hasUnresolvedOrdinaryLiveBookingHold(context)) {
    const replacement = process.env.CALMER_ORDINARY_PAID_FOLLOWUP_ENABLED === 'true'
      ? ordinaryLiveHoldReplacementAvailability(row, config.ownerId, config.origin, review.view.revision, review.view.totalCents, now) : null;
    if (replacement) return { ...review.view, funding: 'booking_hold_replacement', replacement };
    const checkout = process.env.CALMER_ORDINARY_PAID_FOLLOWUP_ENABLED === 'true'
      ? ordinaryLiveHoldCaptureAvailability(row, config.ownerId, config.origin, review.view.revision, review.view.totalCents, now) : null;
    return checkout ? { ...review.view, preparation: 'prepared', checkout, funding: 'booking_hold' }
      : { ...review.view, preparation: 'needs_attention' };
  }
  if (!mayPrepareStripePayment(config)) return review.view;
  const card = readOrdinaryBookedLiveCard(context, review.terms);
  const hasStage = Object.prototype.hasOwnProperty.call(context, ordinaryPaymentStageKey);
  const stage = card && hasStage ? planOrdinaryVisitPaymentStage(row, config.ownerId, now, review.view, card) : null;
  const preparation = hasStage && stage?.state !== 'unchanged' ? 'needs_attention'
    : readOrdinarySavedPreparation(stage?.record, context, now);
  const checkout = preparation === 'prepared' && maySaveFinalAuthorization(config)
    && ordinaryStripeCustomerPaymentEnabled(config.origin)
    ? Object.prototype.hasOwnProperty.call(context, confirmationDispatchKey) ? 'check_payment' : 'ready_to_pay' : undefined;
  return { ...review.view, preparation, ...(checkout ? { checkout } : {}) };
}

function readableReceipt(row: ReceiptRow, ownerId: string, now: number, pin: TestPaymentPin | null) {
  const receipt = readOperationalReceipt(row, ownerId, now);
  if (!receipt || !pin) return receipt;
  const prepared = prepareOperationalBookedStripeTestCheckout(row, ownerId, now);
  if (!prepared) return receipt;
  const approved = hasOperationalVisitTestPaymentConsent(prepared, row.intake_context);
  const verified = approved && process.env.CALMER_OPERATIONAL_TEST_STRIPE_INTENT_CREATE_ENABLED === 'true'
    && process.env.CALMER_OPERATIONAL_TEST_STRIPE_INTENT_CONFIRM_ENABLED === 'true'
    && planOperationalBookedStripeTestConfirmation(row, ownerId, now).outcome === 'already_verified';
  return { ...receipt, testPaymentApproval: approved ? 'approved' : 'required',
    ...(verified ? { testPaymentStatus: 'verified' } : {}) };
}

function readOnlyReceipt(receipt: NonNullable<ReturnType<typeof readOperationalReceipt>>) {
  return { ...receipt, tipAllowed: false, rating: null, review: null, tip: null, rebookingDismissed: false };
}

type Receipt = NonNullable<ReturnType<typeof readOperationalReceipt>>;
type Hosted = NonNullable<ReturnType<typeof hostedStripeTestPreBookingCardSettings>>;
const hostedRebooking = 'operationalHostedTestRebooking';
const savedHostedRebooking = z.discriminatedUnion('choice', [
  z.object({ choice: z.literal('dismissed') }).strict(),
  z.object({ choice: z.literal('planned'), date: z.iso.date() }).strict(),
]);
const planRebookingInput = z.object({
  action: z.literal('plan_rebooking'), revision: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER - 1),
  date: z.iso.date(),
}).strict();
const hostedInput = z.union([planRebookingInput, receiptInput]);
const hostedFollowupEnabled = () => process.env.CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_RECEIPT_FOLLOWUP_ENABLED === 'true'
  && process.env.SKIP_CACHE !== 'true' && Boolean(process.env.REDIS_URL);
function hostedReceiptSettings() {
  return process.env.CALMER_OPERATIONAL_VISIT_RECEIPT_ENABLED === 'true'
    && process.env.CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_RECEIPT_ENABLED === 'true'
    ? hostedStripeTestPreBookingCardSettings() : null;
}

function privateHostedReceipt(receipt: Receipt, row: ReceiptRow) {
  const summary = readOnlyReceipt(receipt);
  const saved = savedHostedRebooking.safeParse(row.intake_context[hostedRebooking]);
  return hostedFollowupEnabled() && receipt.outcome === 'completed' ? {
    ...summary, previewFollowupEnabled: true, rating: receipt.rating,
    rebookingDismissed: saved.success && saved.data.choice === 'dismissed',
    previewRebookingDate: saved.success && saved.data.choice === 'planned' ? saved.data.date : null,
  } : summary;
}

async function readOwned(params: Params, ownerId: string, pin: OwnershipPin | null, fictional = false, hostedPreview = false, ordinaryHoldFixture = false) {
  const reference = z.uuid().safeParse((await params.params).reference);
  if (!reference.success || (pin && reference.data !== pin.visitId)) return null;
  const auth = await verifyAuth();
  if (auth.error || auth.user.id === ownerId || (pin && auth.user.id !== pin.userId)) return null;
  const email = fictional && pin ? verifiedVisitTrackingEmail(auth.user) : verifiedOperationalVisitEmail(auth.user);
  if (!email || !z.email().safeParse(email).success) return null;
  const db = getSupabaseAdmin();
  const scope = () => db.from('projects');
  const query = scope().select(fields)
    .eq('id', reference.data).eq('user_id', auth.user.id).eq('email', email).eq('service', 'visit-request')
    .eq('intake_context->>requestMode', operationalVisitMode);
  if (hostedPreview) query.eq('intake_context->>operationalHostedCardTestFixture', 'true');
  const result = await withTimeout(Promise.resolve(query.maybeSingle()), TIMEOUT_LIMITS.DATABASE, 'Read private visit receipt');
  if (result.error) throw new Error('Receipt unavailable');
  const parsed = normalizeOperationalReceiptRow(result.data, ownerId, Date.now(), !pin && !fictional && !hostedPreview && !ordinaryHoldFixture);
  const row = parsed?.row;
  if (!row || row.id !== reference.data || row.email !== email || row.user_id !== auth.user.id
    || (row.intake_context.operationalHostedCardTestFixture === true) !== hostedPreview
    || (row.intake_context.operationalOrdinaryCardTestEligible === true) !== ordinaryHoldFixture) return null;
  return { row, scope, releasedSlot: parsed.releasedSlot, ownerId };
}

async function readHostedReceipt(params: Params, hosted: Hosted) {
  const saved = await readOwned(params, hosted.ownerId, hosted, false, true);
  if (!saved) return unavailable();
  const now = Date.now();
  const receipt = readOperationalReceipt(saved.row, hosted.ownerId, now);
  if (!receipt) return unavailable();
  const readOnly = privateHostedReceipt(receipt, saved.row);
  const prepared = prepareOperationalBookedStripeTestCheckout(saved.row, hosted.ownerId, now, 'hosted-preview');
  if (!prepared) return reply({ ...readOnly, previewPaymentStatus: 'unavailable' });

  const quota = await checkRateLimit('hosted-card-preview-receipt:' + hosted.userId, { maxAttempts: 8, windowSeconds: 60 },
    'private preview payment readback', { denyWhenUnavailable: true });
  if (quota.unavailable || !quota.allowed) return reply({ ...readOnly, previewPaymentStatus: 'unavailable' });
  const status = await readHostedPreviewBookedStripeTestPayment(prepared);
  if (status !== 'verified') return reply({ ...readOnly, previewPaymentStatus: status });
  // Do not put a result on a receipt whose saved booking changed during
  // provider reads. This preview is read-only and never initiates settlement.
  const fresh = await readOwned(params, hosted.ownerId, hosted, false, true);
  return fresh && isDeepStrictEqual(fresh.row, saved.row)
    ? reply({ ...readOnly, previewPaymentStatus: 'verified' }) : conflict();
}

export async function GET(request: Request, params: Params) {
  if (process.env.CALMER_OPERATIONAL_VISIT_RECEIPT_ENABLED !== 'true') return unavailable();
  const hold = stripeTestHoldReceiptSettings();
  if (hold && (await params.params).reference === hold.visitId) {
    try {
      const url = new URL(request.url);
      if (url.origin !== hold.origin || /[?#]/.test(request.url)
        || ![null, 'same-origin', 'none'].includes(request.headers.get('sec-fetch-site'))
        || (request.headers.has('origin') && request.headers.get('origin') !== hold.origin)) return unavailable();
      const saved = await readOwned(params, hold.ownerId, hold, false, false, true);
      if (!saved || !isDeepStrictEqual(stripeTestHoldReceiptSettings(), hold)) return unavailable();
      const now = Date.now();
      const receipt = readOperationalReceipt(saved.row, hold.ownerId, now);
      if (!receipt || receipt.outcome !== 'completed' || receipt.totalCents <= 0) return unavailable();
      const exact = stripeTestHoldReceiptScope(saved.row, hold, now, {
        action: 'check_test_booking_hold_capture', revision: receipt.revision, totalCents: receipt.totalCents,
      });
      if (!exact) return unavailable();
      if (exact.dispatch && !readOrdinaryTestHoldCaptureDispatch({ ...exact.input, checkout: exact.checkout, now }, exact.dispatch)) return conflict();
      if (exact.replacement && !readOrdinaryTestHoldReplacement({ ...exact.input, checkout: exact.checkout, now }, exact.replacement)) return conflict();
      const replacementEnabled = receipt.totalCents > visitBookingHoldPolicy.amountCents
        && ordinaryStripeTestBookingHoldReplacementEnabled(hold.origin);
      const steps = readTestHoldSettlementSteps(saved.row, exact, now);
      if (!steps) return conflict();
      const settlementAvailable = Boolean(exact.replacement?.replacementIntentId)
        && ordinaryStripeTestBookingHoldReplacementSettlementEnabled(hold.origin);
      const testHoldCheckout = exact.dispatch ? 'check_payment'
        : exact.replacement?.replacementIntentId
          ? settlementAvailable
            ? steps.release || steps.capture ? 'check_replacement_settlement' : 'ready_to_settle_replacement'
            : 'replacement_recorded'
          : replacementEnabled && exact.replacement ? 'check_replacement'
            : exact.captureBeforeMs <= now && !exact.replacement ? 'hold_expired'
              : replacementEnabled ? 'ready_for_replacement'
                : receipt.totalCents > visitBookingHoldPolicy.amountCents ? 'replacement_required' : 'ready_to_confirm';
      return reply({ ...readOnlyReceipt(receipt), testHoldCheckout });
    } catch { return failed(); }
  }
  const hostingPreview = process.env.CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_ENABLED === 'true';
  const hosted = hostingPreview ? hostedReceiptSettings() : null;
  if (hostingPreview && !hosted) return unavailable();
  const fictional = hostingPreview ? null : localOperationalClockNoticeSettings();
  const config = hosted ?? fictional ?? settings();
  if (!config) return unavailable();
  try {
    const url = new URL(request.url);
    if (url.origin !== config.origin || url.search || ![null, 'same-origin', 'none'].includes(request.headers.get('sec-fetch-site'))
      || (hosted && request.headers.has('origin') && request.headers.get('origin') !== hosted.origin)) return unavailable();
    if (hosted) return await readHostedReceipt(params, hosted);
    if (fictional) {
      const saved = await readOwned(params, fictional.ownerId, fictional, true);
      if (saved && isDeepStrictEqual(localOperationalTravelCancellationSettings(), fictional)) {
        const travel = readTravelRehearsal(saved.row, fictional, Date.now());
        if (travel) return reply({
          outcome: travel.snapshot ? 'travel_cancellation_simulated' : 'travel_cancellation_preview',
          revision: travel.quote.revision, travelMinutes: (travel.snapshot ?? travel.quote).travelMinutes,
          travelCents: (travel.snapshot ?? travel.quote).travelCents, canceled: false, charge: 'disabled',
        });
      }
      const now = Date.now();
      const receipt = saved && readOperationalReceipt(saved.row, fictional.ownerId, now);
      if (!saved || !receipt) return unavailable();
      // Only the extra pinned booking-hold fixture can expose no-charge
      // checkout state. The ordinary fictional notice stays read-only.
      const rehearsal = isDeepStrictEqual(localBookingHoldCheckoutRehearsalSettings(), fictional)
        ? readBookingHoldCheckoutRehearsal(saved.row, fictional, now) : null;
      return reply({ ...readOnlyReceipt(receipt), ...(rehearsal ? { fictionalHoldCheckout: rehearsal } : {}) });
    }
    if (!('testPayment' in config)) return unavailable();
    const saved = await readOwned(params, config.ownerId, config.testPayment);
    if (!saved) return unavailable();
    const paidFollowUp = ordinaryPaidFollowUpView(saved.row, config, Date.now());
    if (paidFollowUp) return reply(paidFollowUp);
    if (mayReviewPayment(config)) {
      const review = visiblePaymentReview(saved.row, config, Date.now());
      if (review) return reply(review);
    }
    const receipt = readableReceipt(saved.row, config.ownerId, Date.now(), config.testPayment);
    if (!receipt) return unavailable();
    if (!config.testPayment && process.env.CALMER_ORDINARY_TEST_SETTLEMENT_READ_ENABLED === 'true') {
      const checkout = closedOperationalVisitCheckoutScope(saved.row, config.ownerId, Date.now());
      if (checkout) {
        const quota = await checkRateLimit('ordinary-test-settlement-read:' + checkout.userId,
          { maxAttempts: 8, windowSeconds: 60 }, 'read ordinary test settlement', { denyWhenUnavailable: true });
        const status = quota.allowed && !quota.unavailable
          ? await loadOrdinaryVisitTestSettlementStatus(checkout) : 'unavailable';
        if (status === 'verified') {
          const fresh = await readOwned(params, config.ownerId, null);
          if (!fresh || !isDeepStrictEqual(fresh.row, saved.row)) return conflict();
        }
        return reply({ ...receipt, ordinaryTestPaymentStatus: status });
      }
    }
    return reply(receipt);
  } catch { return failed(); }
}

type SavedReceipt = NonNullable<Awaited<ReturnType<typeof readOwned>>>;
async function persistPrivateReceiptChoice(saved: SavedReceipt, next: Record<string, unknown>, now: number, hosted = false) {
  const { row, scope } = saved;
  const updatedAt = new Date(now).toISOString();
  const base = scope().update({ intake_context: next, updated_at: updatedAt })
    .eq('id', row.id).eq('user_id', row.user_id).eq('email', row.email).eq('service', 'visit-request')
    .eq('updated_at', row.updated_at).is('visit_change_request', null)
    .eq('intake_context->>requestMode', operationalVisitMode).eq('intake_context', JSON.stringify(row.intake_context));
  const query = saved.releasedSlot ? base.is('visit_scheduled_start', null).is('visit_scheduled_end', null)
    : base.eq('visit_scheduled_start', row.visit_scheduled_start).eq('visit_scheduled_end', row.visit_scheduled_end);
  if (hosted) query.eq('intake_context->>operationalHostedCardTestFixture', 'true');
  const updated = await withTimeout(Promise.resolve(query.select(fields).maybeSingle()),
    TIMEOUT_LIMITS.DATABASE, 'Save private visit choice');
  if (updated.error) return { outcome: 'failed' } as const;
  if (!updated.data) return { outcome: 'conflict' } as const;
  const parsed = normalizeOperationalReceiptRow(updated.data, saved.ownerId, now, saved.releasedSlot);
  const committed = parsed?.row;
  if (!committed || parsed.releasedSlot !== saved.releasedSlot || committed.id !== row.id || committed.user_id !== row.user_id
    || committed.email !== row.email || committed.visit_scheduled_start !== row.visit_scheduled_start
    || committed.visit_scheduled_end !== row.visit_scheduled_end
    || !isDeepStrictEqual(committed.intake_context, next)) return { outcome: 'failed' } as const;
  return { outcome: 'saved', row: committed } as const;
}

async function handleLiveBookingHoldCheckout(saved: SavedReceipt, params: Params, config: NonNullable<ReturnType<typeof settings>>,
  input: z.infer<typeof liveHoldCheckoutInput>) {
  const { row } = saved;
  const enabled = () => isDeepStrictEqual(settings(), config) && mayReviewPayment(config)
    && process.env.CALMER_ORDINARY_PAID_FOLLOWUP_ENABLED === 'true';
  const request = { revision: input.revision, totalCents: input.totalCents, authorizeExactCharge: true };
  const view = { revision: input.revision, totalCents: input.totalCents };
  if (!enabled() || !ordinaryLiveHoldCaptureAvailability(row, config.ownerId, config.origin, input.revision, input.totalCents, Date.now())) return unavailable();
  let current = saved;
  const reload = () => readOwned(params, config.ownerId, null);
  if (input.action === 'capture_live_booking_hold' && !Object.prototype.hasOwnProperty.call(row.intake_context, ordinaryLiveHoldFinalCaptureKey)) {
    await captureOrdinaryStripeLiveBookingHold(row, config.ownerId, config.origin, request, async dispatch => {
      if (!enabled()) return null;
      const fresh = await reload();
      if (!enabled() || !fresh || !isDeepStrictEqual(fresh.row, row)) return null;
      const committed = await persistPrivateReceiptChoice(fresh, { ...row.intake_context, [ordinaryLiveHoldFinalCaptureKey]: dispatch }, Date.now());
      if (committed.outcome !== 'saved') return null;
      const readback = await reload();
      if (!enabled() || !readback || !isDeepStrictEqual(readback.row, committed.row)) return null;
      current = readback;
      return readback.row;
    });
  }
  const latest = await reload();
  if (!enabled() || !latest || !isDeepStrictEqual(latest.row, current.row)) return conflict();
  if (ordinaryPaidFollowUpView(latest.row, config, Date.now())) return reply({ ...view, outcome: 'paid', followupReady: true });
  const witness = await readOrdinaryStripeLiveBookingHoldCaptureWitness(latest.row, config.ownerId, config.origin, request);
  const now = Date.now();
  if (!enabled() || !witness) return reply({ ...view, outcome: 'unverified' });
  const plan = planOrdinaryLiveHoldPaidWitness(latest.row, config.ownerId, config.origin, witness, now);
  if (!plan || plan.state !== 'new') return conflict();
  const savedWitness = await persistPrivateReceiptChoice(latest, plan.next, now);
  if (savedWitness.outcome !== 'saved') return conflict();
  const readback = await reload();
  return enabled() && readback && isDeepStrictEqual(readback.row, savedWitness.row) && ordinaryPaidFollowUpView(readback.row, config, Date.now())
    ? reply({ ...view, outcome: 'paid', followupReady: true }) : conflict();
}

async function handleLiveHoldReplacement(saved: SavedReceipt, params: Params, config: NonNullable<ReturnType<typeof settings>>,
  input: z.infer<typeof liveHoldReplacementAction>) {
  const enabled = () => isDeepStrictEqual(settings(), config) && mayReviewPayment(config)
    && process.env.CALMER_ORDINARY_PAID_FOLLOWUP_ENABLED === 'true';
  let current = saved;
  const request = { revision: input.revision, totalCents: input.totalCents, authorizeExactCharge: true, acknowledgeHoldOverlap: true };
  const stage = () => ordinaryLiveHoldReplacementAvailability(current.row, config.ownerId, config.origin,
    input.revision, input.totalCents, Date.now());
  if (!enabled() || !stage()) return unavailable();
  const refresh = async () => {
    const reread = await readOwned(params, config.ownerId, null);
    return enabled() && reread && isDeepStrictEqual(reread.row, current.row) ? reread : null;
  };
  const save = async (value: unknown) => {
    const latest = await refresh();
    if (!latest || !value) return null;
    if (isDeepStrictEqual(latest.row.intake_context[ordinaryLiveHoldReplacementKey], value)) return latest.row;
    const committed = await persistPrivateReceiptChoice(latest, { ...latest.row.intake_context,
      [ordinaryLiveHoldReplacementKey]: value }, Date.now());
    if (committed.outcome !== 'saved') return null;
    current = { ...latest, row: committed.row };
    return (await refresh())?.row ?? null;
  };
  const paid = () => ({ outcome: 'paid', followupReady: true, revision: input.revision, totalCents: input.totalCents });
  if (ordinaryPaidFollowUpView(current.row, config, Date.now())) return reply(paid());
  if (input.action === 'verify_live_booking_hold_replacement_with_bank') {
    if (stage() !== 'verify_bank') return conflict();
    const handoff = await readOrdinaryLiveHoldReplacementIssuerHandoff(current.row, config.ownerId, config.origin, request);
    return handoff && await refresh() ? reply(handoff) : conflict();
  }
  if (input.action === 'authorize_live_booking_hold_replacement' && stage() === 'authorize') {
    const authorized = await startOrdinaryLiveHoldReplacement(current.row, config.ownerId, config.origin, request, save);
    if (authorized && !await save(authorized)) return conflict();
  } else if (input.action === 'read_live_booking_hold_replacement' &&
    (stage() === 'check_authorization' || stage() === 'verify_bank' || stage() === 'ready_to_pay')) {
    const authorized = await readOrdinaryLiveHoldReplacementAuthorization(current.row, config.ownerId, config.origin, request);
    if (authorized && !await save(authorized)) return conflict();
  } else if (input.action === 'pay_live_booking_hold_replacement' && stage() === 'ready_to_pay') {
    const released = await releaseOrdinaryLiveHoldForReplacement(current.row, config.ownerId, config.origin, request, save);
    if (released) {
      if (!await save(released)) return conflict();
      // Only this separately confirmed Pay action can cross from release into capture.
      if (stage() === 'ready_to_pay') await captureOrdinaryLiveHoldReplacement(current.row, config.ownerId, config.origin, request, save);
    }
  } else if (input.action === 'read_live_booking_hold_replacement_payment' && stage() === 'check_payment') {
    // With a saved release dispatch this read only reconciles an interrupted
    // cancellation. Passing an inert claim prevents a new cancellation.
    const released = await releaseOrdinaryLiveHoldForReplacement(current.row, config.ownerId, config.origin, request, async () => null);
    if (released && !await save(released)) return conflict();
  } else {
    return conflict();
  }
  const latest = await refresh();
  if (!latest) return conflict();
  if (stage() === 'check_payment') {
    const observed = await readOrdinaryStripeLiveBookingHoldCaptureWitness(latest.row, config.ownerId, config.origin, request);
    if (observed) {
      const plan = planOrdinaryLiveHoldPaidWitness(latest.row, config.ownerId, config.origin, observed, Date.now());
      if (!enabled() || !plan || plan.state !== 'new') return conflict();
      const result = await persistPrivateReceiptChoice(latest, plan.next, Date.now());
      if (result.outcome !== 'saved') return conflict();
      current = { ...latest, row: result.row };
      const readback = await refresh();
      return readback && ordinaryPaidFollowUpView(readback.row, config, Date.now()) ? reply(paid()) : conflict();
    }
  }
  const view = visiblePaymentReview(latest.row, config, Date.now());
  return view?.funding === 'booking_hold_replacement' ? reply(view) : conflict();
}

async function handleStripeConfirmation(saved: SavedReceipt, params: Params, config: NonNullable<ReturnType<typeof settings>>,
  input: z.infer<typeof ordinaryStripeConfirmationInput> | z.infer<typeof stripeIssuerVerificationInput>, enabled: () => boolean) {
  if (!enabled()) return unavailable();
  const { row } = saved;
  const consent = ordinaryFinalPaymentAuthorizationInput.parse({
    ...input, action: 'authorize_prepared_visit_payment', authorizeExactCharge: true,
  });
  const authorization = planOrdinaryFinalPaymentAuthorization(row, config.ownerId, Date.now(), consent);
  if (authorization?.state !== 'unchanged') return conflict();
  const { intentId, stageDigest, authorizedAt } = authorization.record;
  const binding = { kind: 'ordinary_live_confirmation_dispatch_v1', intentId, stageDigest, authorizedAt } as const;
  const context = row.intake_context;
  const alreadyDispatched = Object.prototype.hasOwnProperty.call(context, confirmationDispatchKey);
  if (alreadyDispatched) {
    const marker = confirmationDispatch.safeParse(context[confirmationDispatchKey]);
    if (!marker.success) return conflict();
    const { startedAt, ...savedBinding } = marker.data;
    if (!isDeepStrictEqual(binding, savedBinding) || Date.parse(startedAt) < Date.parse(authorizedAt)
      || Date.parse(startedAt) > Date.now()) return conflict();
  }
  if (input.action === 'start_visit_bank_verification') {
    if (!alreadyDispatched || !ordinaryStripeCustomerPaymentEnabled(config.origin)) return unavailable();
    const handoff = await readOrdinaryStripeIssuerHandoff(row, config.ownerId, config.origin, consent);
    const latest = await readOwned(params, config.ownerId, null);
    if (!enabled() || !ordinaryStripeCustomerPaymentEnabled(config.origin)
      || !latest || !isDeepStrictEqual(latest.row, row)) return conflict();
    return handoff ? reply(handoff) : conflict();
  }
  let expectedRow = row;
  let claimed = false;
  const result = alreadyDispatched || input.action === 'read_authorized_visit_payment'
    ? await readOrdinaryStripeConfirmation(row, config.ownerId, config.origin, consent)
    : await submitOrdinaryStripeConfirmation(row, config.ownerId, config.origin, consent, async () => {
      if (claimed || !enabled()) return false;
      claimed = true;
      const review = ordinaryVisitPaymentReview(row, config.ownerId, Date.now());
      const card = review && readOrdinaryBookedLiveCard(context, review.terms);
      if (!card || !await recheckOrdinaryBookedLiveCard(row.user_id, config.origin, card)) return false;
      const fresh = await readOwned(params, config.ownerId, null);
      if (!enabled() || !fresh || !isDeepStrictEqual(fresh.row, row)) return false;
      const now = Date.now();
      const committed = await persistPrivateReceiptChoice(fresh, {
        ...context, [confirmationDispatchKey]: { ...binding, startedAt: new Date(now).toISOString() },
      }, now);
      if (committed.outcome !== 'saved') return false;
      expectedRow = committed.row;
      const verified = await readOwned(params, config.ownerId, null);
      return enabled() && !!verified && isDeepStrictEqual(verified.row, expectedRow);
    });
  const latest = await readOwned(params, config.ownerId, null);
  if (!enabled() || !latest || !isDeepStrictEqual(latest.row, expectedRow)) return conflict();
  const view = { revision: authorization.record.revision, totalCents: authorization.record.totalCents };
  if (result.outcome !== 'paid' || !ordinaryStripePaidWitnessEnabled(config.origin)) return reply({ ...view, outcome: result.outcome });

  // A provider success alone is not durable evidence. Require an exact owned
  // dispatch and a second read of the settled charge, then compare-and-save
  // without reopening or repeating the payment.
  const dispatch = confirmationDispatch.safeParse(latest.row.intake_context[confirmationDispatchKey]);
  if (!dispatch.success) return reply({ ...view, outcome: 'unverified' });
  const { startedAt, ...savedBinding } = dispatch.data;
  if (!isDeepStrictEqual(savedBinding, binding) || Date.parse(startedAt) < Date.parse(authorizedAt)
    || Date.parse(startedAt) > Date.now()) return conflict();
  const resultWitness = await readOrdinaryStripePaidWitness(latest.row, config.ownerId, config.origin, consent, startedAt);
  const parsedWitness = ordinaryPaidWitness.safeParse(resultWitness);
  const review = ordinaryVisitPaymentReview(latest.row, config.ownerId, Date.now());
  const card = review && readOrdinaryBookedLiveCard(latest.row.intake_context, review.terms);
  const witness = parsedWitness.success && parsedWitness.data.intentId === intentId && parsedWitness.data.stageDigest === stageDigest
    && parsedWitness.data.authorizedAt === authorizedAt && parsedWitness.data.totalCents === view.totalCents
    && parsedWitness.data.stripeAccountId === card?.stripeAccountId && Date.parse(parsedWitness.data.verifiedAt) >= Date.parse(startedAt)
    && Date.parse(parsedWitness.data.verifiedAt) <= Date.now() ? parsedWitness.data : null;
  const active = () => enabled() && ordinaryStripePaidWitnessEnabled(config.origin);
  if (!witness || !active()) return reply({ ...view, outcome: 'unverified' });
  const current = await readOwned(params, config.ownerId, null);
  if (!active() || !current || !isDeepStrictEqual(current.row, latest.row)) return conflict();
  if (Object.prototype.hasOwnProperty.call(current.row.intake_context, ordinaryPaidWitnessKey)) {
    const savedWitness = ordinaryPaidWitness.safeParse(current.row.intake_context[ordinaryPaidWitnessKey]);
    if (!savedWitness.success || Date.parse(savedWitness.data.verifiedAt) < Date.parse(startedAt)
      || Date.parse(savedWitness.data.verifiedAt) > Date.parse(witness.verifiedAt)
      || !isDeepStrictEqual({ ...savedWitness.data, verifiedAt: witness.verifiedAt }, witness)) return conflict();
    return reply({ ...view, outcome: 'paid', ...(ordinaryPaidFollowUpView(current.row, config, Date.now()) ? { followupReady: true } : {}) });
  }
  const committed = await persistPrivateReceiptChoice(current, { ...current.row.intake_context, [ordinaryPaidWitnessKey]: witness }, Date.now());
  if (committed.outcome !== 'saved' || !active()) return conflict();
  const readback = await readOwned(params, config.ownerId, null);
  return active() && readback && isDeepStrictEqual(readback.row, committed.row)
    ? reply({ ...view, outcome: 'paid', ...(ordinaryPaidFollowUpView(readback.row, config, Date.now()) ? { followupReady: true } : {}) }) : conflict();
}

async function saveHostedReceiptChoice(request: Request, params: Params) {
  const hosted = hostedReceiptSettings();
  if (!hosted || !hostedFollowupEnabled() || !matchesVisitRequestPilotOrigin(request, hosted.origin)
    || /[?#]/.test(request.url)) return unavailable();
  if (request.headers.get('content-type')?.split(';')[0]?.trim() !== 'application/json') {
    return reply({ error: 'JSON is required.' }, 415);
  }
  try {
    const json = await readBoundedVisitJson(request, 1024);
    if (!json.ok) return reply({ error: json.error }, json.status);
    const input = hostedInput.safeParse(json.data);
    if (!input.success || (input.data.action !== 'rating' && input.data.action !== 'dismiss_rebooking'
      && input.data.action !== 'plan_rebooking')) {
      return reply({ error: 'Invalid receipt choice.' }, 400);
    }
    const saved = await readOwned(params, hosted.ownerId, hosted, false, true);
    if (!saved) return unavailable();
    const quota = await checkRateLimit('operational-visit-feedback:' + saved.row.user_id,
      { maxAttempts: 8, windowSeconds: 60 }, 'private preview feedback', { denyWhenUnavailable: true });
    if (quota.unavailable) return failed();
    if (!quota.allowed) return reply({ error: 'Try again shortly.' }, 429);
    const now = Date.now();
    const receipt = readOperationalReceipt(saved.row, hosted.ownerId, now);
    if (!receipt || receipt.outcome !== 'completed' || receipt.revision !== input.data.revision
      || receipt.revision >= Number.MAX_SAFE_INTEGER - 1) return conflict();
    let next: Record<string, unknown>;
    if (input.data.action === 'rating') {
      const plan = planOperationalReceiptFeedback(saved.row, hosted.ownerId, now, input.data);
      if (!plan) return conflict();
      if (plan.unchanged) return reply(privateHostedReceipt(receipt, saved.row));
      next = plan.next;
    } else {
      const context = saved.row.intake_context;
      if (input.data.action === 'plan_rebooking' && !visitPreferenceDateAllowed(input.data.date, now)) {
        return reply({ error: 'Choose a date within the next year.' }, 400);
      }
      const choice = input.data.action === 'dismiss_rebooking'
        ? { choice: 'dismissed' } : { choice: 'planned', date: input.data.date };
      if (isDeepStrictEqual(context[hostedRebooking], choice)) return reply(privateHostedReceipt(receipt, saved.row));
      next = {
        ...context, [hostedRebooking]: choice,
        workflow: { ...context.workflow as Record<string, unknown>, revision: receipt.revision + 1 },
      };
    }

    if (!hostedFollowupEnabled() || !isDeepStrictEqual(hostedReceiptSettings(), hosted)) return unavailable();
    const committed = await persistPrivateReceiptChoice(saved, next, now, true);
    if (committed.outcome === 'conflict') return conflict();
    if (committed.outcome !== 'saved') return failed();
    const summary = readOperationalReceipt(committed.row, hosted.ownerId, now);
    return summary ? reply(privateHostedReceipt(summary, committed.row), 201) : failed();
  } catch { return failed(); }
}

async function savePinnedReceiptRehearsal(request: Request, params: Params, pin: TravelRehearsalPin) {
  if ((!isDeepStrictEqual(localOperationalTravelCancellationSettings(), pin)
    && !isDeepStrictEqual(localBookingHoldCheckoutRehearsalSettings(), pin))
    || /[?#]/.test(request.url) || !matchesVisitRequestPilotOrigin(request, pin.origin)) return unavailable();
  if (request.headers.get('content-type')?.split(';')[0]?.trim() !== 'application/json') return reply({ error: 'JSON is required.' }, 415);
  try {
    const json = await readBoundedVisitJson(request, 1024);
    if (!json.ok) return reply({ error: json.error }, json.status);
    const checkout = z.union([bookingHoldCheckoutRehearsalInput, bookingHoldTipRehearsalInput, bookingHoldNextVisitRehearsalInput]).safeParse(json.data);
    if (checkout.success) {
      const enabled = () => isDeepStrictEqual(localBookingHoldCheckoutRehearsalSettings(), pin);
      if (!enabled()) return unavailable();
      const saved = await readOwned(params, pin.ownerId, pin, true);
      if (!saved) return unavailable();
      const now = Date.now();
      const choice = checkout.data;
      const planFor = (row: ReceiptRow) => choice.action === 'save_fictional_next_visit'
        ? planBookingHoldNextVisitRehearsal(row, pin, now, choice) : choice.action === 'simulate_booking_hold_tip'
          ? planBookingHoldTipRehearsal(row, pin, now, choice) : planBookingHoldCheckoutRehearsal(row, pin, now, choice);
      const plan = planFor(saved.row);
      if (!plan || !enabled()) return conflict();
      if (plan.state !== 'new') return reply(plan.view);
      const committed = await persistPrivateReceiptChoice(saved, plan.next, now);
      if (committed.outcome === 'conflict') return conflict();
      return committed.outcome === 'saved' && enabled()
        && planFor(committed.row)?.state === 'unchanged'
        ? reply(plan.view, 201) : failed();
    }
    if (!isDeepStrictEqual(localOperationalTravelCancellationSettings(), pin)) return unavailable();
    const input = travelRehearsalInput.safeParse(json.data);
    if (!input.success) return reply({ error: 'Invalid travel rehearsal choice.' }, 400);
    const saved = await readOwned(params, pin.ownerId, pin, true);
    if (!saved) return unavailable();
    const settingsStillMatch = () => isDeepStrictEqual(localOperationalTravelCancellationSettings(), pin);
    const now = Date.now();
    const current = readTravelRehearsal(saved.row, pin, now);
    const shown = { revision: input.data.revision, travelMinutes: input.data.travelMinutes, travelCents: input.data.travelCents };
    const evidence = current?.snapshot ?? current?.quote;
    if (!evidence || !settingsStillMatch() || shown.revision !== evidence.revision || shown.travelMinutes !== evidence.travelMinutes
      || shown.travelCents !== evidence.travelCents) return conflict();
    const result = { outcome: 'travel_cancellation_simulated', ...shown, canceled: false, charge: 'disabled' };
    if (current?.snapshot) return reply(result);
    const snapshot = travelRehearsalSaved.parse({ kind: 'simulated_travel_cancellation', ...shown, capturedAt: new Date(now).toISOString() });
    // The race guard leaves the actual visit clock and reservation intact.
    const committed = await persistPrivateReceiptChoice(saved, { ...saved.row.intake_context, [travelRehearsalKey]: snapshot }, now);
    if (committed.outcome === 'conflict') return conflict();
    if (committed.outcome !== 'saved' || !settingsStillMatch()
      || !isDeepStrictEqual(readTravelRehearsal(committed.row, pin, now)?.snapshot, snapshot)) return failed();
    return reply(result, 201);
  } catch { return failed(); }
}

async function handleStripeTestHoldReceipt(request: Request, params: Params, pin: NonNullable<ReturnType<typeof stripeTestHoldReceiptSettings>>) {
  if (/[?#]/.test(request.url) || !matchesVisitRequestPilotOrigin(request, pin.origin)
    || request.headers.get('content-type')?.split(';')[0]?.trim() !== 'application/json') return unavailable();
  try {
    const json = await readBoundedVisitJson(request, 1024);
    if (!json.ok) return reply({ error: json.error }, json.status);
    const parsed = stripeTestHoldReceiptInput.safeParse(json.data);
    if (!parsed.success) return reply({ error: 'Invalid test checkout choice.' }, 400);
    const chosen = parsed.data;
    const enabled = () => isDeepStrictEqual(stripeTestHoldReceiptSettings(), pin);
    const load = () => readOwned(params, pin.ownerId, pin, false, false, true);
    const saved = await load();
    if (!saved || !enabled()) return unavailable();
    const quota = await checkRateLimit('ordinary-stripe-test-hold-receipt:' + saved.row.user_id, { maxAttempts: 8, windowSeconds: 60 },
      'private Stripe test hold receipt', { denyWhenUnavailable: true });
    if (quota.unavailable) return failed();
    if (!quota.allowed) return reply({ error: 'Try again shortly.' }, 429);
    const exact = stripeTestHoldReceiptScope(saved.row, pin, Date.now(), chosen);
    if (!exact || !enabled()) return conflict();
    let expected = saved.row;
    const view = { revision: chosen.revision, totalCents: chosen.totalCents, charge: 'disabled' };
    const persist = async (key: string, record: unknown, allowed = enabled) => {
      const latest = await load();
      if (!latest || !allowed() || !isDeepStrictEqual(latest.row, expected)) return false;
      const committed = await persistPrivateReceiptChoice(latest, { ...latest.row.intake_context, [key]: record }, Date.now());
      if (committed.outcome !== 'saved' || !allowed()) return false;
      const readback = await load();
      if (!readback || !isDeepStrictEqual(readback.row, committed.row) || !allowed()) return false;
      expected = readback.row;
      return true;
    };
    const tipPreparation = (row: typeof expected, scope: typeof exact, now: number) => {
      if (!ordinaryStripeTestHoldTipPaymentEnabled(pin.origin)) return undefined;
      const savedTip = readTestHoldTipPayment(row, scope, now);
      return savedTip ? savedTip.payment ? 'check' as const : 'prepare' as const : undefined;
    };
    const tipExecutionAvailable = (row: typeof expected) => ordinaryStripeTestHoldTipExecutionEnabled(pin.origin)
      && !Object.prototype.hasOwnProperty.call(row.intake_context, testHoldTipExecutionKey);
    const optionalTipView = (tip: NonNullable<ReturnType<typeof testHoldTipReview>>, row: typeof expected, scope: typeof exact, now: number) => {
      const preparation = tipPreparation(row, scope, now);
      const savedTip = preparation === 'check' && ordinaryStripeTestHoldTipConfirmationEnabled(pin.origin)
        ? readTestHoldTipPayment(row, scope, now) : null;
      const confirmed = savedTip?.payment && readTestHoldTipConfirmation(row, scope, savedTip.payment, now);
      return { ...tip.view, ...(preparation ? { preparation } : {}), ...(confirmed ? { confirmation: tipExecutionAvailable(row) ? 'execute' : 'check' } : {}) };
    };
    if (chosen.action === 'save_test_hold_tip_choice') {
      const now = Date.now();
      const tip = testHoldTipReview(saved.row, exact, now);
      if (!tip) return unavailable();
      const selected = tip.choices.find(choice => choice.percent === chosen.percent && choice.cents === chosen.tipCents);
      if (!selected) return conflict();
      const steps = readTestHoldSettlementSteps(saved.row, exact, now);
      const baseVerified = exact.dispatch
        ? await readOrdinaryStripeTestBookingHoldCapture(exact.input, exact.checkout, exact.dispatch)
        : steps?.capture && exact.replacement
          ? await readOrdinaryStripeTestBookingHoldReplacementCapture(exact.input, exact.checkout, exact.replacement, steps.capture) : null;
      if (baseVerified?.totalCents !== chosen.totalCents) return conflict();
      const latest = await load();
      if (!enabled() || !latest || !isDeepStrictEqual(latest.row, expected)) return conflict();
      const checkedAt = Date.now();
      const current = stripeTestHoldReceiptScope(latest.row, pin, checkedAt, chosen);
      const fresh = current && testHoldTipReview(latest.row, current, checkedAt);
      if (!fresh || fresh.base !== tip.base) return conflict();
      if (fresh.saved && (fresh.saved.percent !== selected.percent || fresh.saved.cents !== selected.cents)) return conflict();
      const allowed = () => enabled() && process.env.CALMER_ORDINARY_STRIPE_TEST_BOOKING_HOLD_TIP_ENABLED === 'true';
      if (!fresh.saved && !await persist(testHoldTipChoiceKey, { base: tip.base, ...selected }, allowed)) return conflict();
      if (!allowed()) return unavailable();
      const preparation = current && tipPreparation(expected, current, Date.now());
      return reply({ ...view, outcome: 'test_hold_tip_choice_saved', tipChoice: selected, ...(preparation ? { preparation } : {}) });
    }
    if (chosen.action === 'prepare_test_hold_tip_payment' || chosen.action === 'check_test_hold_tip_payment') {
      const allowed = () => enabled() && ordinaryStripeTestHoldTipPaymentEnabled(pin.origin);
      if (!allowed()) return unavailable();
      const initial = readTestHoldTipPayment(saved.row, exact, Date.now());
      if (!initial) return unavailable();
      const { tip, proof, payment } = initial;
      if (chosen.action === 'prepare_test_hold_tip_payment' && (chosen.percent !== tip.percent || chosen.tipCents !== tip.cents)) return conflict();
      if (Object.prototype.hasOwnProperty.call(saved.row.intake_context, testHoldTipConfirmationKey)) {
        const confirmed = payment && readTestHoldTipConfirmation(saved.row, exact, payment, Date.now());
        if (!confirmed || !ordinaryStripeTestHoldTipConfirmationEnabled(pin.origin)) return conflict();
        const latest = await load();
        if (!allowed() || !ordinaryStripeTestHoldTipConfirmationEnabled(pin.origin)
          || !latest || !isDeepStrictEqual(latest.row, expected)) return conflict();
        // The intent might no longer be in its original prepared state. Use
        // the dedicated read-only settlement action; don't prepare it again.
        return reply({ ...view, tipCents: tip.cents, outcome: 'test_hold_tip_confirmation_recorded', confirmation: tipExecutionAvailable(latest.row) ? 'execute' : 'check' });
      }
      const savePayment = async (dispatch: TestHoldTipPaymentDispatch, tipIntentId: string | null) => {
        const next = { dispatch, tipIntentId };
        const hypothetical = { ...expected, intake_context: { ...expected.intake_context, [testHoldTipPaymentKey]: next } };
        if (!readTestHoldTipPayment(hypothetical, exact, Date.now())) return false;
        return persist(testHoldTipPaymentKey, next, allowed);
      };
      const verified = payment ? await readPreparedOrdinaryStripeTestHoldTip(exact.input, exact.checkout, proof, tip, payment)
        : chosen.action === 'prepare_test_hold_tip_payment'
          ? await prepareOrdinaryStripeTestHoldTip(exact.input, exact.checkout, proof, tip, dispatch => savePayment(dispatch, null)) : null;
      if (verified?.tipIntentId && !payment?.tipIntentId) {
        const claimed = readTestHoldTipPayment(expected, exact, Date.now())?.payment;
        if (!claimed || claimed.tipIntentId || !isDeepStrictEqual(verified.dispatch, claimed.dispatch)
          || !await savePayment(verified.dispatch, verified.tipIntentId)) return conflict();
      }
      const latest = await load();
      if (!allowed() || !latest || !isDeepStrictEqual(latest.row, expected)) return conflict();
      const now = Date.now();
      const scope = stripeTestHoldReceiptScope(latest.row, pin, now, chosen);
      const final = scope && readTestHoldTipPayment(latest.row, scope, now);
      if (!final) return conflict();
      const prepared = Boolean(verified?.tipIntentId && verified.tipIntentId === final.payment?.tipIntentId);
      const confirmation = final.payment && ordinaryStripeTestHoldTipConfirmationEnabled(pin.origin)
        ? readTestHoldTipConfirmation(latest.row, scope, final.payment, now) : undefined;
      const next = confirmation ? 'check' : confirmation === null && prepared ? 'ready' : undefined;
      return reply({ ...view, tipCents: tip.cents, outcome: prepared ? 'test_hold_tip_prepared'
        : final.payment ? 'test_hold_tip_preparation_unverified' : 'test_hold_tip_not_prepared',
        ...(next ? { confirmation: next } : {}) });
    }
    if (chosen.action === 'save_test_hold_tip_confirmation' || chosen.action === 'execute_test_hold_tip_confirmation'
      || chosen.action === 'check_test_hold_tip_settlement' || chosen.action === 'start_test_hold_tip_bank_verification') {
      const allowed = () => enabled() && ordinaryStripeTestHoldTipConfirmationEnabled(pin.origin);
      if (!allowed()) return unavailable();
      const now = Date.now();
      const initial = readTestHoldTipPayment(saved.row, exact, now);
      if (!initial?.payment?.tipIntentId) return conflict();
      const { tip, proof, payment } = initial;
      const recorded = readTestHoldTipConfirmation(saved.row, exact, payment, now);
      if (recorded === undefined) return conflict();

      if (chosen.action === 'save_test_hold_tip_confirmation') {
        const selection = { confirmExactTestTip: chosen.confirmExactTestTip, percent: chosen.percent, tipCents: chosen.tipCents };
        const planned = planOrdinaryStripeTestHoldTipConfirmation(exact.input, exact.checkout, proof, tip, payment, selection);
        if (!planned) return conflict();
        if (recorded) {
          if (recorded.preparationKey !== planned.preparationKey) return conflict();
        } else {
          // A saved amount alone is not consent. Verify the exact prepared intent
          // before recording a single confirmation through the existing row CAS.
          const prepared = await readPreparedOrdinaryStripeTestHoldTip(exact.input, exact.checkout, proof, tip, payment);
          if (!isDeepStrictEqual(prepared, payment) || !await persist(testHoldTipConfirmationKey, planned, allowed)
            || !isDeepStrictEqual(readTestHoldTipConfirmation(expected, exact, payment, Date.now()), planned)) return conflict();
        }
        const latest = await load();
        if (!allowed() || !latest || !isDeepStrictEqual(latest.row, expected)) return conflict();
        return reply({ ...view, tipCents: tip.cents, outcome: 'test_hold_tip_confirmation_saved',
          ...(tipExecutionAvailable(latest.row) ? { confirmation: 'execute' } : {}) });
      }

      const issuerAllowed = () => allowed() && ordinaryStripeTestHoldTipIssuerEnabled(pin.origin);
      const readTipBankHandoff = (row: typeof expected) => recorded && issuerAllowed()
        && Object.prototype.hasOwnProperty.call(row.intake_context, testHoldTipExecutionKey)
        ? readOrdinaryStripeTestTipIssuerHandoff(exact.input, exact.checkout, proof, tip, payment, recorded,
          row.intake_context[testHoldTipExecutionKey], chosen.revision) : null;
      if (chosen.action === 'start_test_hold_tip_bank_verification') {
        if (!issuerAllowed()) return unavailable();
        if (!recorded || chosen.percent !== tip.percent || chosen.tipCents !== tip.cents) return conflict();
        const handoff = await readTipBankHandoff(saved.row);
        const latest = await load();
        return handoff && issuerAllowed() && latest && isDeepStrictEqual(latest.row, expected) ? reply(handoff) : conflict();
      }

      if (chosen.action === 'execute_test_hold_tip_confirmation') {
        const executionAllowed = () => allowed() && ordinaryStripeTestHoldTipExecutionEnabled(pin.origin);
        if (!executionAllowed()) return unavailable();
        if (!recorded || chosen.percent !== tip.percent || chosen.tipCents !== tip.cents) return conflict();
        if (Object.prototype.hasOwnProperty.call(saved.row.intake_context, testHoldTipExecutionKey)) return conflict();
        const marker = { ...recorded, kind: 'ordinary_test_hold_tip_execution_v1', startedAtMs: Date.now() };
        const verified = await executeOrdinaryStripeTestHoldTip(exact.input, exact.checkout, proof, tip, payment, recorded,
          async () => !Object.prototype.hasOwnProperty.call(expected.intake_context, testHoldTipExecutionKey)
            && await persist(testHoldTipExecutionKey, marker, executionAllowed));
        const bankRequired = !verified && !!await readTipBankHandoff(expected);
        const latest = await load();
        if (!executionAllowed() || !latest || !isDeepStrictEqual(latest.row, expected)) return conflict();
        return reply({ ...view, tipCents: tip.cents,
          outcome: verified?.tipCents === tip.cents && isDeepStrictEqual(latest.row.intake_context[testHoldTipExecutionKey], marker)
            ? 'test_hold_tip_settlement_verified' : bankRequired && issuerAllowed()
              ? 'test_hold_tip_issuer_verification_required' : 'test_hold_tip_settlement_unverified' });
      }

      const verified = recorded ? await readSettledOrdinaryStripeTestHoldTip(exact.input, exact.checkout, proof, tip, payment, recorded) : null;
      const bankRequired = !verified && !!await readTipBankHandoff(saved.row);
      const latest = await load();
      if (!allowed() || !latest || !isDeepStrictEqual(latest.row, expected)) return conflict();
      return reply({ ...view, tipCents: tip.cents,
        outcome: verified?.tipCents === tip.cents ? 'test_hold_tip_settlement_verified'
          : bankRequired && issuerAllowed() ? 'test_hold_tip_issuer_verification_required'
            : recorded ? 'test_hold_tip_settlement_unverified' : 'test_hold_tip_not_confirmed' });
    }
    if (chosen.action === 'authorize_test_hold_replacement' || chosen.action === 'check_test_hold_replacement') {
      const allowed = () => enabled() && ordinaryStripeTestBookingHoldReplacementEnabled(pin.origin);
      if (!allowed() || exact.dispatch || chosen.totalCents <= visitBookingHoldPolicy.amountCents) return unavailable();
      let dispatch = exact.replacement;
      const tracked = dispatch && readOrdinaryTestHoldReplacement({ ...exact.input, checkout: exact.checkout, now: Date.now() }, dispatch);
      if (dispatch && !tracked) return conflict();
      const result = dispatch
        ? dispatch.replacementIntentId ? null
          : await recoverOrdinaryStripeTestBookingHoldReplacement(exact.input, exact.checkout, dispatch)
        : chosen.action === 'authorize_test_hold_replacement'
          ? await startOrdinaryStripeTestBookingHoldReplacement(exact.input, exact.checkout, async record => {
            if (!await persist(ordinaryTestHoldReplacementDispatchKey, record, allowed)) return false;
            dispatch = record;
            return true;
          }) : null;
      const claim = dispatch as typeof exact.replacement;
      if (result && (!claim || !result.replacementIntentId || claim.replacementIntentId
        || !isDeepStrictEqual({ ...result, replacementIntentId: null }, claim)
        || !await persist(ordinaryTestHoldReplacementDispatchKey, result, allowed))) return conflict();
      const latest = await load();
      if (!allowed() || !latest || !isDeepStrictEqual(latest.row, expected)) return conflict();
      const now = Date.now();
      const final = stripeTestHoldReceiptScope(latest.row, pin, now, chosen);
      if (!final) return conflict();
      const current = readOrdinaryTestHoldReplacement({ ...final.input, checkout: final.checkout, now }, final.replacement);
      const recorded = Boolean(current?.dispatch.replacementIntentId);
      const steps = readTestHoldSettlementSteps(latest.row, final, now);
      if (!steps) return conflict();
      const canSettle = recorded && !steps.release && !steps.capture && ordinaryStripeTestBookingHoldReplacementSettlementEnabled(pin.origin);
      return reply({ ...view, outcome: recorded ? 'test_hold_replacement_recorded' : 'test_hold_replacement_unverified',
        ...(canSettle ? { canSettle: true } : {}) });
    }
    if (chosen.action === 'settle_test_hold_replacement' || chosen.action === 'check_test_hold_replacement_settlement') {
      const allowed = () => enabled() && ordinaryStripeTestBookingHoldReplacementSettlementEnabled(pin.origin);
      const { replacement } = exact;
      if (!allowed() || !replacement?.replacementIntentId || exact.dispatch
        || chosen.totalCents <= visitBookingHoldPolicy.amountCents) return unavailable();
      const now = Date.now();
      const steps = readTestHoldSettlementSteps(saved.row, exact, now);
      if (!steps) return conflict();
      const settle = chosen.action === 'settle_test_hold_replacement';
      const call = async (phase: 'release' | 'capture', canWrite: boolean, key: string) =>
        advanceOrdinaryStripeTestBookingHoldReplacement(exact.input, exact.checkout, replacement, phase,
          async record => canWrite && record.phase === phase && record.totalCents === chosen.totalCents
            && Boolean(readTestHoldSettlementSteps({ ...expected, intake_context: { ...expected.intake_context, [key]: record } },
              exact, Date.now())) && persist(key, record, allowed));
      let outcome: 'test_hold_replacement_settlement_unverified' | 'test_original_hold_release_verified'
        | 'test_hold_replacement_capture_verified' = 'test_hold_replacement_settlement_unverified';
      if (steps.capture) {
        const verified = await readOrdinaryStripeTestBookingHoldReplacementCapture(exact.input, exact.checkout, replacement, steps.capture);
        if (verified?.totalCents === chosen.totalCents) outcome = verified.outcome;
      } else if (settle || steps.release) {
        const release = await call('release', settle && !steps.release, testHoldReplacementReleaseKey);
        if (release?.outcome === 'test_original_hold_release_verified' && release.totalCents === chosen.totalCents && allowed()) {
          outcome = release.outcome;
          if (settle) {
            const capture = await call('capture', true, testHoldReplacementCaptureKey);
            outcome = capture?.outcome === 'test_hold_replacement_capture_verified' && capture.totalCents === chosen.totalCents
              ? capture.outcome : 'test_hold_replacement_settlement_unverified';
          }
        }
      }
      const latest = await load();
      if (!allowed() || !latest || !isDeepStrictEqual(latest.row, expected)) return conflict();
      const checkedAt = Date.now();
      const final = stripeTestHoldReceiptScope(latest.row, pin, checkedAt, chosen);
      const confirmed = final && readTestHoldSettlementSteps(latest.row, final, checkedAt);
      if (!confirmed || (outcome === 'test_hold_replacement_capture_verified' && !confirmed.capture)) return conflict();
      const tip = outcome === 'test_hold_replacement_capture_verified' && final && testHoldTipReview(latest.row, final, checkedAt);
      return reply({ ...view, outcome, ...(tip && final ? { optionalTip: optionalTipView(tip, latest.row, final, checkedAt) } : {}) });
    }
    if (exact.replacement || chosen.totalCents > visitBookingHoldPolicy.amountCents) return unavailable();
    const verified = exact.dispatch
      ? await readOrdinaryStripeTestBookingHoldCapture(exact.input, exact.checkout, exact.dispatch)
      : chosen.action === 'capture_test_booking_hold'
        ? await captureOrdinaryStripeTestBookingHold(exact.input, exact.checkout,
          async (_plan, record) => persist(ordinaryTestHoldCaptureDispatchKey, record)) : null;
    const latest = await load();
    if (!enabled() || !latest || !isDeepStrictEqual(latest.row, expected)) return conflict();
    const now = Date.now();
    const final = stripeTestHoldReceiptScope(latest.row, pin, now, chosen);
    const dispatched = final && readOrdinaryTestHoldCaptureDispatch({ ...final.input, checkout: final.checkout, now }, final.dispatch);
    const tip = verified && final && testHoldTipReview(latest.row, final, now);
    return verified && dispatched && verified.totalCents === chosen.totalCents
      ? reply({ ...view, ...verified, ...(tip && final ? { optionalTip: optionalTipView(tip, latest.row, final, now) } : {}) }) : reply({ ...view, outcome: 'test_hold_capture_unverified' });
  } catch { return failed(); }
}

export async function POST(request: Request, params: Params) {
  const holdReceipt = stripeTestHoldReceiptSettings();
  if (holdReceipt && (await params.params).reference === holdReceipt.visitId) return handleStripeTestHoldReceipt(request, params, holdReceipt);
  if (process.env.CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_ENABLED === 'true') return saveHostedReceiptChoice(request, params);
  const fictional = localOperationalClockNoticeSettings();
  if (fictional) return savePinnedReceiptRehearsal(request, params, fictional);
  const config = settings();
  if (!config || !matchesVisitRequestPilotOrigin(request, config.origin)) return unavailable();
  if (request.headers.get('content-type')?.split(';')[0]?.trim() !== 'application/json') return reply({ error: 'JSON is required.' }, 415);
  try {
    const json = await readBoundedVisitJson(request, 4096);
    if (!json.ok) return reply({ error: json.error }, json.status);
    const input = inputSchema.safeParse(json.data);
    if (!input.success) return reply({ error: 'Invalid receipt choice.' }, 400);
    if (input.data.action === 'approve_test_payment' && !config.testPayment) return unavailable();
    if (input.data.action === 'approve_visit_total' && !mayReviewPayment(config)) return unavailable();
    if ((input.data.action === 'check_visit_payment_card' || input.data.action === 'stage_visit_payment')
      && (!mayCheckPaymentCard(config) || /[?#]/.test(request.url))) return unavailable();
    if (input.data.action === 'stage_visit_payment' && !mayStagePayment(config)) return unavailable();
    if (input.data.action === 'prepare_visit_stripe_payment'
      && (!mayPrepareStripePayment(config) || /[?#]/.test(request.url))) return unavailable();
    if (input.data.action === 'recover_visit_stripe_payment'
      && (!mayPrepareStripePayment(config) || !ordinaryStripeRecoveryEnabled(config.origin) || /[?#]/.test(request.url))) return unavailable();
    if (input.data.action === 'authorize_prepared_visit_payment'
      && (!maySaveFinalAuthorization(config) || /[?#]/.test(request.url))) return unavailable();
    const confirmationAction = input.data.action === 'confirm_authorized_visit_payment'
      || input.data.action === 'read_authorized_visit_payment' || input.data.action === 'start_visit_bank_verification' ? input.data : null;
    const mayConfirmPayment = () => isDeepStrictEqual(settings(), config) && maySaveFinalAuthorization(config)
      && ordinaryStripeConfirmationEnabled(config.origin);
    if (confirmationAction && (!mayConfirmPayment() || /[?#]/.test(request.url))) return unavailable();
    const saved = await readOwned(params, config.ownerId, config.testPayment);
    if (!saved) return unavailable();
    const { row } = saved;
    const quota = await checkRateLimit('operational-visit-feedback:' + row.user_id, { maxAttempts: 8, windowSeconds: 60 },
      'ordinary visit feedback', { denyWhenUnavailable: true });
    if (quota.unavailable) return failed();
    if (!quota.allowed) return reply({ error: 'Try again shortly.' }, 429);
    if (input.data.action === 'authorize_live_booking_hold_replacement' || input.data.action === 'read_live_booking_hold_replacement'
      || input.data.action === 'verify_live_booking_hold_replacement_with_bank' || input.data.action === 'pay_live_booking_hold_replacement'
      || input.data.action === 'read_live_booking_hold_replacement_payment') {
      return /[?#]/.test(request.url) ? unavailable() : await handleLiveHoldReplacement(saved, params, config, input.data);
    }
    if (input.data.action === 'capture_live_booking_hold' || input.data.action === 'read_live_booking_hold_capture') {
      return /[?#]/.test(request.url) ? unavailable() : await handleLiveBookingHoldCheckout(saved, params, config, input.data);
    }
    // An unresolved (or not yet linked) hold must never fall back to an
    // independent full-amount checkout, even if that lane is configured.
    if (hasUnresolvedOrdinaryLiveBookingHold(row.intake_context)
      && (confirmationAction || ['authorize_prepared_visit_payment', 'check_visit_payment_card', 'stage_visit_payment',
        'prepare_visit_stripe_payment', 'recover_visit_stripe_payment'].includes(input.data.action))) return conflict();
    if (input.data.action === 'confirm_authorized_visit_payment' || input.data.action === 'read_authorized_visit_payment' || input.data.action === 'start_visit_bank_verification') {
      return await handleStripeConfirmation(saved, params, config, input.data, mayConfirmPayment);
    }
    const now = Date.now();
    if (input.data.action === 'authorize_prepared_visit_payment') {
      if (!maySaveFinalAuthorization(config)) return unavailable();
      const plan = planOrdinaryFinalPaymentAuthorization(row, config.ownerId, now, input.data);
      if (!plan) return conflict();
      const response = { outcome: 'visit_payment_authorization_saved', revision: plan.record.revision,
        totalCents: plan.record.totalCents, charge: 'disabled' };
      if (plan.state === 'unchanged') return reply(response);
      const committed = await persistPrivateReceiptChoice(saved, plan.next, now);
      if (committed.outcome === 'conflict') return conflict();
      if (committed.outcome !== 'saved' || !maySaveFinalAuthorization(config)) return failed();
      const confirmed = planOrdinaryFinalPaymentAuthorization(committed.row, config.ownerId, Date.now(), input.data);
      return confirmed?.state === 'unchanged' && isDeepStrictEqual(confirmed.record, plan.record)
        ? reply(response, 201) : failed();
    }
    if (input.data.action === 'check_visit_payment_card' || input.data.action === 'stage_visit_payment'
      || input.data.action === 'prepare_visit_stripe_payment' || input.data.action === 'recover_visit_stripe_payment') {
      const staging = input.data.action === 'stage_visit_payment';
      const preparing = input.data.action === 'prepare_visit_stripe_payment';
      const recovering = input.data.action === 'recover_visit_stripe_payment';
      const enabled = () => recovering ? mayPrepareStripePayment(config) && ordinaryStripeRecoveryEnabled(config.origin)
        : preparing ? mayPrepareStripePayment(config) : staging ? mayStagePayment(config) : mayCheckPaymentCard(config);
      const review = ordinaryVisitPaymentReview(row, config.ownerId, now);
      if (!review || review.view.approval !== 'approved' || review.view.revision !== input.data.revision
        || review.view.totalCents !== input.data.totalCents) return conflict();
      const card = readOrdinaryBookedLiveCard(row.intake_context, review.terms);
      if (!enabled()) return unavailable();
      if (!card || !await recheckOrdinaryBookedLiveCard(row.user_id, config.origin, card)) {
        return reply({ error: 'The saved card could not be verified. No payment was taken.', code: 'card_unavailable' }, 428);
      }
      const fresh = await readOwned(params, config.ownerId, null);
      if (!enabled() || !fresh || !isDeepStrictEqual(fresh.row, row)
        || !isDeepStrictEqual(ordinaryVisitPaymentReview(fresh.row, config.ownerId, Date.now()), review)) return conflict();
      if (preparing || recovering) {
        const stage = planOrdinaryVisitPaymentStage(fresh.row, config.ownerId, Date.now(), input.data, card);
        if (stage?.state !== 'unchanged') return conflict();
        const lookup = recovering ? recoverOrdinaryUnconfirmedStripe : prepareOrdinaryUnconfirmedStripe;
        const prepared = await lookup(config.origin, stage.record, fresh.row.intake_context);
        if (!prepared || !enabled()) return failed();
        const response = (savedRow: ReceiptRow) => {
          const preparedView = visiblePaymentReview(savedRow, config, Date.now());
          return { outcome: 'visit_stripe_payment_prepared', revision: review.view.revision,
            totalCents: review.view.totalCents, charge: 'disabled', ...(preparedView?.checkout ? { checkout: preparedView.checkout } : {}) };
        };
        if (prepared.alreadyLinked) {
          const latest = await readOwned(params, config.ownerId, null);
          return enabled() && latest && isDeepStrictEqual(latest.row, fresh.row) ? reply(response(latest.row)) : conflict();
        }
        const { intentId, stageDigest } = prepared;
        const next = { ...fresh.row.intake_context, [ordinaryUnconfirmedStripeKey]: { intentId, stageDigest } };
        const committed = await persistPrivateReceiptChoice(fresh, next, Date.now());
        if (committed.outcome === 'conflict') return conflict();
        return committed.outcome === 'saved' && enabled() ? reply(response(committed.row), 201) : failed();
      }
      if (staging) {
        const checkedAt = Date.now();
        const plan = planOrdinaryVisitPaymentStage(fresh.row, config.ownerId, checkedAt, input.data, card);
        if (!plan) return conflict();
        const response = { outcome: 'visit_payment_staged', revision: review.view.revision,
          totalCents: review.view.totalCents, charge: 'disabled' };
        if (plan.state === 'unchanged') return reply(response);
        const committed = await persistPrivateReceiptChoice(fresh, plan.next, checkedAt);
        if (committed.outcome === 'conflict') return conflict();
        if (committed.outcome !== 'saved' || !enabled()) return failed();
        const confirmed = planOrdinaryVisitPaymentStage(committed.row, config.ownerId, Date.now(), input.data, card);
        return confirmed?.state === 'unchanged' && isDeepStrictEqual(confirmed.record, plan.record)
          ? reply(response, 201) : failed();
      }
      return reply({ outcome: 'visit_payment_card_ready', charge: 'disabled',
        revision: review.view.revision, totalCents: review.view.totalCents });
    }
    if (input.data.action === 'approve_visit_total') {
      if (!mayReviewPayment(config)) return unavailable();
      const plan = planOrdinaryVisitPaymentApproval(row, config.ownerId, now, input.data);
      if (!plan) return conflict();
      if (plan.state === 'unchanged') {
        const view = visiblePaymentReview(row, config, now);
        return view?.approval === 'approved' ? reply(view) : failed();
      }
      const committed = await persistPrivateReceiptChoice(saved, plan.next, now);
      if (committed.outcome === 'conflict') return conflict();
      if (committed.outcome !== 'saved' || !mayReviewPayment(config)) return failed();
      const view = visiblePaymentReview(committed.row, config, now);
      return view?.approval === 'approved' ? reply(view, 201) : failed();
    }
    const exactOrdinaryTipFollowUp = () => Boolean(paidHoldFollowUpOrigin(row, config) || ordinaryPaidFollowUpEnabled(config));
    if (input.data.action === 'authorize_ordinary_paid_tip') {
      const active = () => process.env.CALMER_ORDINARY_PAID_TIP_ENABLED === 'true' && exactOrdinaryTipFollowUp()
        && isDeepStrictEqual(settings(), config);
      if (!active() || /[?#]/.test(request.url)) return unavailable();
      const { action: _action, ...requestChoice } = input.data;
      const plan = planOrdinaryPaidTipAuthorization(row, config.ownerId, now, requestChoice, config.origin);
      if (!plan) return conflict();
      if (plan.state === 'unchanged') {
        const view = ordinaryPaidFollowUpView(row, config, now);
        return view ? reply(view) : conflict();
      }
      const committed = await persistPrivateReceiptChoice(saved, plan.next, now);
      if (committed.outcome !== 'saved' || !active()) return conflict();
      const latest = await readOwned(params, config.ownerId, null);
      if (!active() || !latest || !isDeepStrictEqual(latest.row, committed.row)) return conflict();
      const view = ordinaryPaidFollowUpView(latest.row, config, Date.now());
      return view?.ordinaryTip?.state === 'authorized' ? reply(view, 201) : conflict();
    }
    if (input.data.action === 'prepare_ordinary_paid_tip' || input.data.action === 'execute_ordinary_paid_tip'
      || input.data.action === 'read_ordinary_paid_tip' || input.data.action === 'start_ordinary_paid_tip_bank_verification') {
      const intent = input.data;
      const preparing = intent.action === 'prepare_ordinary_paid_tip';
      const active = () => process.env.CALMER_ORDINARY_PAID_TIP_ENABLED === 'true' && exactOrdinaryTipFollowUp()
        && (preparing ? ordinaryPaidTipPreparationEnabled(config.origin, row) : ordinaryPaidTipExecutionEnabled(config.origin, row))
        && isDeepStrictEqual(settings(), config);
      if (!active() || /[?#]/.test(request.url)) return unavailable();
      const issuer = intent.action === 'start_ordinary_paid_tip_bank_verification';
      if (issuer && !ordinaryPaidTipIssuerEnabled(config.origin, row)) return unavailable();
      const authorization = readOrdinaryPaidTipAuthorization(row, config.ownerId, now, config.origin);
      if (!authorization || authorization.state === 'not_authorized' || authorization.percent !== input.data.percent
        || authorization.tipCents !== input.data.tipCents || authorization.paymentRevision !== input.data.paymentRevision) return conflict();
      let expected = row;
      const check = async () => {
        const latest = await readOwned(params, config.ownerId, null);
        return active() && latest && isDeepStrictEqual(latest.row, expected) ? latest : null;
      };
      const commit = async (next: Record<string, unknown>, claimKey: string) => {
        const latest = await check();
        if (!latest || Object.prototype.hasOwnProperty.call(latest.row.intake_context, claimKey)) return null;
        const committed = await persistPrivateReceiptChoice(latest, next, Date.now());
        if (committed.outcome !== 'saved') return null;
        expected = committed.row;
        const fresh = await check();
        return fresh?.row ?? null;
      };
      const existing = preparedOrdinaryTipLink.safeParse(row.intake_context[ordinaryPaidTipPreparedLinkKey]);
      const execution = Object.prototype.hasOwnProperty.call(row.intake_context, ordinaryPaidTipExecutionDispatchKey);
      if (!preparing) {
        if (!existing.success || authorization.state !== 'preparation_claimed') return conflict();
        const { action: _action, ...amount } = intent;
        if (issuer) {
          if (!execution || Object.prototype.hasOwnProperty.call(row.intake_context, ordinaryPaidTipSettlementKey)) return conflict();
          const handoff = await readOrdinaryPaidTipIssuerHandoff(row, config.ownerId, config.origin, existing.data, amount);
          return handoff && ordinaryPaidTipIssuerEnabled(config.origin, row) && await check() ? reply(handoff) : conflict();
        }
        const confirmed = execution || intent.action === 'read_ordinary_paid_tip'
          ? execution ? await readSettledOrdinaryPaidTip(row, config.ownerId, config.origin, existing.data) : null
          : await executeOrdinaryPaidTip(row, config.ownerId, config.origin, existing.data, amount,
            next => commit(next, ordinaryPaidTipExecutionDispatchKey), active);
        const fresh = await check();
        if (!fresh) return conflict();
        if (confirmed?.status !== 'paid' || confirmed.tipCents !== authorization.tipCents) {
          const view = ordinaryPaidFollowUpView(fresh.row, config, Date.now());
          return view?.ordinaryTip?.state === 'settlement_pending' ? reply(view) : conflict();
        }
        const paid = { ...existing.data, tipCents: confirmed.tipCents, verifiedAt: new Date().toISOString() };
        if (Object.prototype.hasOwnProperty.call(fresh.row.intake_context, ordinaryPaidTipSettlementKey)) {
          const savedPaid = ordinaryTipSettlement.safeParse(fresh.row.intake_context[ordinaryPaidTipSettlementKey]);
          const view = ordinaryPaidFollowUpView(fresh.row, config, Date.now());
          return savedPaid.success && isDeepStrictEqual({ ...savedPaid.data, verifiedAt: paid.verifiedAt }, paid)
            && view?.ordinaryTip?.state === 'paid' ? reply(view) : conflict();
        }
        const committed = await persistPrivateReceiptChoice(fresh, { ...fresh.row.intake_context,
          [ordinaryPaidTipSettlementKey]: paid }, Date.now());
        if (committed.outcome !== 'saved') return conflict();
        expected = committed.row;
        const latest = await check();
        const view = latest && ordinaryPaidFollowUpView(latest.row, config, Date.now());
        return view?.ordinaryTip?.state === 'paid' ? reply(view, 201) : conflict();
      }
      if (execution) return conflict();
      if (Object.prototype.hasOwnProperty.call(row.intake_context, ordinaryPaidTipPreparedLinkKey)) {
        if (!existing.success || !await readOrdinaryPreparedTip(row, config.ownerId, config.origin, existing.data) || !await check()) return conflict();
        const view = ordinaryPaidFollowUpView(row, config, Date.now());
        return view?.ordinaryTip?.state === 'prepared' ? reply(view) : conflict();
      }
      // A prior unlinked claim can only recover the exact prepared intent;
      // searching cannot create a second intent after an uncertain response.
      const linked = authorization.state === 'authorized'
        ? await prepareOrdinaryPaidTip(row, config.ownerId, config.origin,
          next => commit(next, ordinaryPaidTipPreparationDispatchKey), active)
        : await recoverOrdinaryPreparedTip(row, config.ownerId, config.origin);
      const fresh = await check();
      const parsedLink = preparedOrdinaryTipLink.safeParse(linked);
      const claim = fresh && readSavedOrdinaryPaidTipPreparation(fresh.row, config.ownerId, Date.now(), config.origin);
      if (!parsedLink.success || !fresh || !claim || parsedLink.data.operationKey !== claim.operationKey) return conflict();
      const committed = await persistPrivateReceiptChoice(fresh, { ...fresh.row.intake_context,
        [ordinaryPaidTipPreparedLinkKey]: parsedLink.data }, Date.now());
      if (committed.outcome !== 'saved') return conflict();
      expected = committed.row;
      const latest = await check();
      const view = latest && ordinaryPaidFollowUpView(latest.row, config, Date.now());
      return view?.ordinaryTip?.state === 'prepared' ? reply(view, 201) : conflict();
    }
    const followUp = ordinaryPaidFollowUpInput.safeParse(input.data);
    if (saved.releasedSlot && followUp.success) return unavailable();
    const holdFollowUp = paidHoldFollowUpOrigin(row, config);
    if (followUp.success && (holdFollowUp || (ordinaryPaidFollowUpEnabled(config)
      && Object.prototype.hasOwnProperty.call(row.intake_context, ordinaryPaidWitnessKey)))) {
      const plan = planOrdinaryPaidFollowUp(row, config.ownerId, now, followUp.data, holdFollowUp);
      if (!plan) return conflict();
      if (plan.state === 'unchanged') {
        const view = ordinaryPaidFollowUpView(row, config, now);
        return view ? reply(view) : conflict();
      }
      const next: Record<string, unknown> = { ...plan.next };
      if (followUp.data.action === 'withdraw_tip') {
        if (Object.prototype.hasOwnProperty.call(row.intake_context, ordinaryPaidTipPreparationDispatchKey)) return conflict();
        // Authorization alone does not collect a tip. Discard an unused
        // authorization when the customer removes their optional choice.
        delete next[ordinaryPaidTipAuthorizationKey];
      }
      const savedChoice = await persistPrivateReceiptChoice(saved, next, now);
      if (savedChoice.outcome === 'conflict') return conflict();
      if (savedChoice.outcome !== 'saved') return failed();
      const view = ordinaryPaidFollowUpView(savedChoice.row, config, Date.now());
      return view ? reply(view, 201) : conflict();
    }
    let next: Record<string, unknown>;
    if (input.data.action === 'approve_test_payment') {
      const receipt = readableReceipt(row, config.ownerId, now, config.testPayment);
      const prepared = prepareOperationalBookedStripeTestCheckout(row, config.ownerId, now);
      if (!receipt || !prepared || receipt.revision !== input.data.revision
        || prepared.scope.totalCents !== input.data.totalCents) return conflict();
      if (hasOperationalVisitTestPaymentConsent(prepared, row.intake_context)) return reply(receipt);
      if (Object.prototype.hasOwnProperty.call(row.intake_context, operationalVisitTestPaymentConsentKey)) return conflict();
      const consent = prepareOperationalVisitTestPaymentConsent(prepared, now);
      if (!consent) return conflict();
      next = { ...row.intake_context, [operationalVisitTestPaymentConsentKey]: consent };
    } else {
      const plan = planOperationalReceiptFeedback(row, config.ownerId, now, input.data);
      if (!plan) return conflict();
      if (plan.unchanged) return reply(readableReceipt(row, config.ownerId, now, config.testPayment) ?? plan.unchanged);
      next = plan.next;
    }
    const committed = await persistPrivateReceiptChoice(saved, next, now);
    if (committed.outcome === 'conflict') return conflict();
    if (committed.outcome !== 'saved') return failed();
    const receipt = readableReceipt(committed.row, config.ownerId, now, config.testPayment);
    return receipt ? reply(receipt, 201) : failed();
  } catch { return failed(); }
}
