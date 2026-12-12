import 'server-only';

import { z } from 'zod';
import { readOrdinaryStripeTestCardSetupSettings } from '@/lib/ordinary-stripe-test-card-setup-settings';
import { ordinaryStripeTestBookingHoldCaptureEnabled, testHoldReplacementStep } from '@/lib/ordinary-stripe-test-booking-hold';
import { ordinaryBookingHoldAttemptKey, ordinaryBookingHoldConsentKey, ordinaryTestHoldCaptureDispatchKey,
  ordinaryTestHoldCaptureDispatchSchema, ordinaryTestHoldReplacementDispatchKey, ordinaryTestHoldReplacementDispatchSchema, readExactOrdinaryBookingHoldClaim,
  readOrdinaryBookingHoldConsent, ordinaryTestHoldReplacementRequestKey, readOrdinaryTestHoldReplacement } from '@/lib/ordinary-visit-booking-hold';
import { readFrozenOperationalVisitCheckout, type ReceiptRow } from '@/lib/operational-visit-receipt';

const pinSchema = z.object({ visitId: z.uuid(), userId: z.uuid() });
const revision = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER - 1);
const request = z.object({ revision, totalCents: z.number().int().positive().max(Number.MAX_SAFE_INTEGER) });
export const stripeTestHoldReceiptInput = z.discriminatedUnion('action', [
  request.extend({ action: z.literal('capture_test_booking_hold'), confirmExactTestTotal: z.literal(true) }).strict(),
  request.extend({ action: z.literal('check_test_booking_hold_capture') }).strict(),
  request.extend({ action: z.literal('authorize_test_hold_replacement'), confirmExactTestTotal: z.literal(true),
    acknowledgeTemporaryOverlap: z.literal(true) }).strict(),
  request.extend({ action: z.literal('check_test_hold_replacement') }).strict(),
  request.extend({ action: z.literal('settle_test_hold_replacement'), confirmExactTestTotal: z.literal(true) }).strict(),
  request.extend({ action: z.literal('check_test_hold_replacement_settlement') }).strict(),
]);

export function stripeTestHoldReceiptSettings() {
  if (process.env.CALMER_OPERATIONAL_VISIT_RECEIPT_ENABLED !== 'true'
    || process.env.CALMER_ORDINARY_STRIPE_TEST_BOOKING_HOLD_RECEIPT_ENABLED !== 'true') return null;
  const config = readOrdinaryStripeTestCardSetupSettings();
  const pin = pinSchema.safeParse({
    visitId: process.env.CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_VISIT_ID,
    userId: process.env.CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_USER_ID,
  });
  if (!config || !pin.success || config.ownerId === pin.data.userId
    || !ordinaryStripeTestBookingHoldCaptureEnabled(config.origin)) return null;
  return { ...pin.data, origin: config.origin, ownerId: config.ownerId };
}
type Pin = NonNullable<ReturnType<typeof stripeTestHoldReceiptSettings>>;

export function stripeTestHoldReceiptScope(row: ReceiptRow, pin: Pin, now: number, requested: z.infer<typeof stripeTestHoldReceiptInput>) {
  const context = row.intake_context;
  if (row.id !== pin.visitId || row.user_id !== pin.userId || context.operationalOrdinaryCardTestEligible !== true
    || context.operationalStripeTestHoldReceiptFixture !== true || context.operationalBookingHoldCheckoutFixture === true
    || context.operationalHostedCardTestFixture === true) return null;
  const frozen = readFrozenOperationalVisitCheckout(row, pin.ownerId, now, 'no_charge');
  if (!frozen || frozen.checkout.outcome === 'no_answer' || frozen.revision !== requested.revision
    || frozen.checkout.totalCents !== requested.totalCents) return null;
  const consent = readOrdinaryBookingHoldConsent(context[ordinaryBookingHoldConsentKey]);
  if (!consent || consent.booking.card.mode !== 'test') return null;
  const { agreement, booking, end, checkout } = frozen;
  const currentBooking = { visitId: row.id, userId: row.user_id, proposalId: booking.id, startsAtMs: Date.parse(booking.start),
    quoteRevision: agreement.approvalRevision, card: consent.booking.card };
  const savedAttempt = context[ordinaryBookingHoldAttemptKey];
  const claim = readExactOrdinaryBookingHoldClaim(currentBooking, consent, savedAttempt, now, 'checkout');
  if (!claim?.attempt.intentId || !claim.attempt.captureBeforeMs) return null;
  const hasDispatch = Object.prototype.hasOwnProperty.call(context, ordinaryTestHoldCaptureDispatchKey);
  const dispatch = ordinaryTestHoldCaptureDispatchSchema.safeParse(context[ordinaryTestHoldCaptureDispatchKey]);
  const hasReplacement = Object.prototype.hasOwnProperty.call(context, ordinaryTestHoldReplacementDispatchKey);
  const replacement = ordinaryTestHoldReplacementDispatchSchema.safeParse(context[ordinaryTestHoldReplacementDispatchKey]);
  if ((hasDispatch && !dispatch.success) || (hasReplacement && !replacement.success) || (hasDispatch && hasReplacement)) return null;
  const attempt = dispatch.success ? dispatch.data : replacement.success ? replacement.data : null;

  return { input: { origin: pin.origin, ownerId: pin.ownerId, currentBooking, savedConsent: consent, savedAttempt },
    dispatch: dispatch.success ? dispatch.data : null, captureBeforeMs: claim.attempt.captureBeforeMs,
    replacement: replacement.success ? replacement.data : null,
    checkout: { approvedBasis: { visitId: row.id, userId: row.user_id, bookingId: booking.id, agreementId: agreement.agreementId,
      approvalRevision: agreement.approvalRevision, rateVersion: agreement.rates.version, currency: 'usd', endedAtMs: end,
      travelMinutes: checkout.travelMinutes, onSiteMinutes: checkout.onSiteMinutes, travelCents: checkout.travelCents,
      onSiteCents: checkout.onSiteCents, totalCents: checkout.totalCents },
      approvedAtMs: attempt?.approvedAtMs ?? now, authorizedTotalCents: requested.totalCents,
      settlementState: attempt ? 'started' as const : 'none' as const } };
}


export const testHoldReplacementReleaseKey = 'operationalOrdinaryTestHoldReplacementRelease';
export const testHoldReplacementCaptureKey = 'operationalOrdinaryTestHoldReplacementCapture';
type ReceiptScope = NonNullable<ReturnType<typeof stripeTestHoldReceiptScope>>;

export function readTestHoldSettlementSteps(row: ReceiptRow, scope: ReceiptScope, now: number) {
  const tracked = readOrdinaryTestHoldReplacement({ ...scope.input, checkout: scope.checkout, now }, scope.replacement);
  const dispatch = tracked?.dispatch;
  const { intake_context: context } = row;
  const keys = [testHoldReplacementReleaseKey, testHoldReplacementCaptureKey];
  if (!dispatch?.replacementIntentId) return keys.some(key => Object.prototype.hasOwnProperty.call(context, key))
    ? null : { release: null, capture: null };
  const read = (key: string, phase: 'release' | 'capture') => {
    if (!Object.prototype.hasOwnProperty.call(context, key)) return null;
    const parsed = testHoldReplacementStep.safeParse(context[key]);
    if (!parsed.success) return undefined;
    const step = parsed.data;
    return step.phase === phase && step.replacementKey === ordinaryTestHoldReplacementRequestKey(dispatch)
      && step.originalIntentId === dispatch.intentId && step.replacementIntentId === dispatch.replacementIntentId
      && step.totalCents === dispatch.basis.totalCents && step.dispatchedAtMs >= dispatch.dispatchedAtMs
      && step.dispatchedAtMs <= now && step.captureBeforeMs > step.dispatchedAtMs
      && (phase === 'capture' || step.dispatchedAtMs < dispatch.deadlineMs) ? step : undefined;
  };
  const release = read(testHoldReplacementReleaseKey, 'release');
  const capture = read(testHoldReplacementCaptureKey, 'capture');
  if (release === undefined || capture === undefined || (release && capture && capture.dispatchedAtMs < release.dispatchedAtMs)) return null;
  return { release, capture };
}
