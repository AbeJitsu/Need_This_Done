import 'server-only';
import { z } from 'zod';
import { operationalVisitMode } from '@/lib/operational-visit-access';
import { matchingTestMeteredConsent, readTestMeteredOffer, savedTestVisitMeter } from '@/lib/visit-billing-consent';
import { previewVisitTip, readSavedTestVisitTip, readSavedVisitReview, readVisitRating, visitRating, visitReview, visitTipPercent } from '@/lib/visit-feedback';
import { readVisitMeter } from '@/lib/visit-meter';
import { readTimeSuggestion } from '@/lib/visit-time-suggestion';
import { buildTestMeteredCheckout } from '@/lib/visit-test-receipt';
import { operationalTravelCancellationKey, operationalTravelCancellationSettings, readSavedOperationalTravelCancellation } from '@/lib/operational-travel-cancellation';
import { customerApprovedCheckoutMode } from '@/lib/visit-payment-review';
import { workflowSchema } from '@/lib/visit-workflow';

const clockSchema = savedTestVisitMeter.extend({
  version: z.literal(1), bookingId: z.uuid(), approvalRevision: z.number().int().positive(),
}).strict();

const revision = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER - 1);
export const receiptInput = z.discriminatedUnion('action', [
  z.object({ action: z.literal('rating'), revision, rating: visitRating }).strict(),
  z.object({ action: z.literal('review'), revision, review: visitReview }).strict(),
  z.object({ action: z.literal('withdraw_review_permission'), revision }).strict(),
  z.object({ action: z.literal('tip'), revision, percent: visitTipPercent }).strict(),
  z.object({ action: z.literal('withdraw_tip'), revision }).strict(),
  z.object({ action: z.literal('dismiss_rebooking'), revision }).strict(),
]);

export const receiptRow = z.object({
  id: z.uuid(), user_id: z.uuid(), email: z.string(),
  intake_context: z.record(z.string(), z.unknown()),
  updated_at: z.string().refine(value => Number.isFinite(Date.parse(value))),
  visit_scheduled_start: z.string(), visit_scheduled_end: z.string(), visit_change_request: z.null(),
});

export type ReceiptRow = z.infer<typeof receiptRow>;
const canceledTravelRawRow = receiptRow.extend({ visit_scheduled_start: z.null(), visit_scheduled_end: z.null() });

function travelReceiptSettings() {
  return process.env.CALMER_OPERATIONAL_TRAVEL_CANCEL_CHECKOUT_ENABLED === 'true' ? operationalTravelCancellationSettings() : null;
}

/** The cleared reservation stays null in storage. Only the verified billing
 * calculation sees immutable original endpoints. Keep the flag and null-slot
 * compare-and-save separate from normal and rehearsal receipt lanes. */
export function normalizeOperationalReceiptRow(raw: unknown, ownerId: string, now: number, allowCanceled = false) {
  const standard = receiptRow.safeParse(raw);
  if (standard.success) return Object.prototype.hasOwnProperty.call(standard.data.intake_context, operationalTravelCancellationKey)
    ? null : { row: standard.data, releasedSlot: false };
  const settings = allowCanceled && travelReceiptSettings();
  const candidate = canceledTravelRawRow.safeParse(raw);
  if (!settings || settings.ownerId !== ownerId || !candidate.success) return null;
  const data = candidate.data;
  const proof = readSavedOperationalTravelCancellation(data, { ...settings, reference: data.id,
    customerId: data.user_id, verifiedEmail: data.email }, now);
  return proof ? { row: { ...data, visit_scheduled_start: proof.scheduledStart, visit_scheduled_end: proof.scheduledEnd },
    releasedSlot: true } : null;
}


type ReceiptCalculationInput = Pick<ReceiptRow, 'user_id' | 'intake_context' | 'visit_scheduled_start' | 'visit_scheduled_end'>
  & Partial<Record<'id' | 'email' | 'visit_change_request', unknown>>;



export function readFrozenOperationalVisitCheckout(row: ReceiptCalculationInput, ownerId: string, now: number,
  mode: 'no_charge' | typeof customerApprovedCheckoutMode) {
  const context = row.intake_context;
  const workflow = workflowSchema.safeParse(context.workflow);
  const travel = mode === customerApprovedCheckoutMode && workflow.success && workflow.data.state === 'canceled';
  if (context.kind !== 'visit_request' || context.requestMode !== operationalVisitMode
    || context.operationalBookingPaymentMode !== mode || !workflow.success || (!travel && workflow.data.state !== 'completed')
    || !revision.safeParse(workflow.data.revision).success
    || workflow.data.simulatedArrivalCents !== undefined || workflow.data.simulatedFinalCents !== undefined) return null;
  const offer = readTestMeteredOffer(context, row.visit_scheduled_start, row.visit_scheduled_end);
  const agreement = offer && matchingTestMeteredConsent(context.meteredBillingConsentHistory, row.user_id, offer);
  const booking = readTimeSuggestion(context.timeSuggestion);
  const clock = clockSchema.safeParse(context.operationalVisitClock);
  if (!agreement || !booking || booking.reply !== 'works' || booking.id !== context.customerBookedSuggestionId
    || booking.start !== agreement.startsAt || booking.end !== agreement.endsAt
    || !clock.success || clock.data.bookingId !== booking.id || clock.data.agreementId !== agreement.agreementId
    || clock.data.approvalRevision !== agreement.approvalRevision
    || clock.data.events[0]?.atMs !== Date.parse(workflow.data.startedAt ?? '')
    || clock.data.events.some(event => event.actorId !== ownerId || event.atMs < Date.parse(agreement.consentedAt))) return null;
  if (travel) {
    const settings = travelReceiptSettings();
    if (!settings || settings.ownerId !== ownerId || typeof row.id !== 'string' || typeof row.email !== 'string' || row.visit_change_request !== null) return null;
    const proof = readSavedOperationalTravelCancellation({ ...row, id: row.id, email: row.email, visit_change_request: null,
      visit_scheduled_start: null, visit_scheduled_end: null }, { ...settings, reference: row.id,
      customerId: row.user_id, verifiedEmail: row.email }, now);
    if (!proof || proof.scheduledStart !== row.visit_scheduled_start || proof.scheduledEnd !== row.visit_scheduled_end
      || proof.bookingId !== booking.id || proof.agreementId !== agreement.agreementId) return null;
    return { checkout: { ...proof, outcome: 'travel_cancellation' as const }, agreement, booking,
      end: proof.canceledAtMs, revision: workflow.data.revision };
  }
  const meter = readVisitMeter(clock.data.events, now);
  if (!meter || meter.endedAtMs !== Date.parse(workflow.data.endedAt ?? '')) return null;
  const checkout = buildTestMeteredCheckout(agreement, meter);
  return checkout ? { checkout, agreement, booking, end: meter.endedAtMs, revision: workflow.data.revision } : null;
}

export function readOperationalReceipt(row: ReceiptCalculationInput, ownerId: string, now: number) {
  const frozen = readFrozenOperationalVisitCheckout(row, ownerId, now, 'no_charge');
  if (!frozen || frozen.checkout.outcome === 'travel_cancellation') return null;
  const { checkout } = frozen;
  const context = row.intake_context;
  const rating = readVisitRating(context.operationalVisitFeedback);
  const review = readSavedVisitReview(context.operationalVisitReview);
  const noAnswer = checkout.outcome === 'no_answer';
  const tip = noAnswer ? null : readSavedTestVisitTip(context.operationalVisitTip, checkout.onSiteCents);
  const rebookingDismissed = context.operationalRebookingPromptDismissed === true;
  if ((context.operationalVisitFeedback !== undefined && rating === null)
    || (context.operationalVisitReview !== undefined && (!review || !rating || noAnswer))
    || (context.operationalVisitTip !== undefined && tip === null)
    || (context.operationalRebookingPromptDismissed !== undefined && (!rebookingDismissed || noAnswer || !tip))) return null;
  return {
    revision: frozen.revision, outcome: noAnswer ? 'no_answer' : 'completed',
    travelMinutes: checkout.travelMinutes, onSiteMinutes: checkout.onSiteMinutes,
    travelCents: checkout.travelCents, onSiteCents: checkout.onSiteCents, totalCents: checkout.totalCents,
    payment: 'not_collected', tipAllowed: !noAnswer, rating, review, tip, rebookingDismissed,
  } as const;
}

export function planOperationalReceiptFeedback(row: ReceiptRow, ownerId: string, now: number, input: z.infer<typeof receiptInput>) {
  const receipt = readOperationalReceipt(row, ownerId, now);
  if (!receipt || receipt.revision !== input.revision || (input.action === 'tip' && !receipt.tipAllowed)) return null;
  const context = row.intake_context;
  const at = new Date(now).toISOString();
  if (input.action === 'withdraw_tip') {
    // This receipt exists only for the no-charge agreement. Withdrawal
    // changes the saved preference, not the meter, payment, or refunds.
    if (!receipt.tipAllowed || !receipt.tip) return null;
    if (receipt.tip.percent === 0) return { unchanged: receipt };
    return { next: {
      ...context,
      workflow: { ...context.workflow as Record<string, unknown>, revision: receipt.revision + 1 },
      operationalVisitTip: { percent: 0, cents: 0, selectedAt: at },
    } };
  }
  if (input.action === 'dismiss_rebooking') {
    if (receipt.outcome !== 'completed' || !receipt.tip) return null;
    if (receipt.rebookingDismissed) return { unchanged: receipt };
    return { next: {
      ...context,
      workflow: { ...context.workflow as Record<string, unknown>, revision: receipt.revision + 1 },
      operationalRebookingPromptDismissed: true,
    } };
  }
  if (input.action === 'withdraw_review_permission') {
    if (!receipt.review) return null;
    if (receipt.review.permission === 'private') return { unchanged: receipt };
    return { next: {
      ...context,
      workflow: { ...context.workflow as Record<string, unknown>, revision: receipt.revision + 1 },
      operationalVisitReview: { review: { permission: 'private', comment: receipt.review.comment }, submittedAt: at },
    } };
  }
  if (input.action === 'rating') {
    if (receipt.rating !== null) return receipt.rating === input.rating ? { unchanged: receipt } : null;
  } else if (input.action === 'review') {
    if (receipt.outcome !== 'completed' || !receipt.rating) return null;
    if (receipt.review) {
      return JSON.stringify(receipt.review) === JSON.stringify(input.review) ? { unchanged: receipt } : null;
    }
  } else if (receipt.tip) return receipt.tip.percent === input.percent ? { unchanged: receipt } : null;
  const next = { ...context, workflow: { ...context.workflow as Record<string, unknown>, revision: receipt.revision + 1 },
    ...(input.action === 'rating' ? { operationalVisitFeedback: { rating: input.rating, submittedAt: at } }
      : input.action === 'review' ? { operationalVisitReview: { review: input.review, submittedAt: at } }
      : { operationalVisitTip: { percent: input.percent, cents: previewVisitTip(receipt.onSiteCents, input.percent), selectedAt: at } }),
  };
  return { next };
}
