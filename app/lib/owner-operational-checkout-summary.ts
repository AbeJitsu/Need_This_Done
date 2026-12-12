import 'server-only';

import { z } from 'zod';
import { operationalVisitAccessSettings, operationalVisitMode } from '@/lib/operational-visit-access';
import { ordinaryLiveHoldPaidWitnessKey, readOrdinaryLiveHoldPaidCheckout } from '@/lib/ordinary-stripe-live-booking-hold';
import { customerApprovedCheckoutMode } from '@/lib/visit-payment-review';
import { readFrozenOperationalVisitCheckout, readOperationalReceipt, receiptRow, type ReceiptRow } from '@/lib/operational-visit-receipt';

type SavedCheckout = {
  id?: unknown;
  email?: unknown;
  updated_at?: unknown;
  intake_context?: unknown;
  user_id: unknown;
  visit_scheduled_start: string;
  visit_scheduled_end: string;
  visit_change_request: unknown;
  request_mode: unknown;
  kind: unknown;
  goals: unknown;
  approval_revision: unknown;
  offer: unknown;
  booking_id: unknown;
  suggestion: unknown;
  consent_history: unknown;
  workflow: unknown;
  workflow_state: unknown;
  operational_clock: unknown;
  payment_mode: unknown;
  test_card_fixture?: unknown;
  hosted_card_fixture?: unknown;
};

export function operationalOwnerCheckoutSettings(env = process.env) {
  return env.CALMER_OPERATIONAL_VISIT_RECEIPT_ENABLED === 'true'
    && env.STRIPE_INVOICE_PROVIDER === 'disabled'
    ? operationalVisitAccessSettings(env) : null;
}

// The clock action projection goes away after checkout. Derive the final
// status from the saved receipt instead of looking for a terminal action.
export function projectOwnerOperationalCheckout(
  row: Pick<ReceiptRow, 'intake_context' | 'user_id' | 'visit_scheduled_start' | 'visit_scheduled_end' | 'visit_change_request'>
    & Partial<Record<'id' | 'email' | 'updated_at', unknown>>,
  ownerId: string, now: number, verifiedHoldOrigin?: string,
) {
  if (row.user_id === ownerId || !z.uuid().safeParse(row.user_id).success || row.visit_change_request !== null
    || row.intake_context.operationalOrdinaryCardTestEligible === true
    || row.intake_context.operationalHostedCardTestFixture === true) return null;
  if (row.intake_context.operationalBookingPaymentMode === customerApprovedCheckoutMode) {
    if (verifiedHoldOrigin && Object.prototype.hasOwnProperty.call(row.intake_context, ordinaryLiveHoldPaidWitnessKey)) {
      const full = receiptRow.safeParse(row);
      const paid = full.success && readOrdinaryLiveHoldPaidCheckout(full.data, ownerId, verifiedHoldOrigin, now);
      if (paid) {
        const { travelMinutes, onSiteMinutes, travelCents, onSiteCents, totalCents } = paid.basis;
        return { outcome: 'hold_payment_verified' as const, travelMinutes, onSiteMinutes, travelCents, onSiteCents, totalCents };
      }
    }
    const closed = readFrozenOperationalVisitCheckout(row, ownerId, now, customerApprovedCheckoutMode);
    if (!closed) return null;
    const { checkout } = closed;
    if (checkout.outcome === 'no_answer') return { outcome: 'no_answer' as const };
    return { outcome: 'payment_review' as const,
      travelMinutes: checkout.travelMinutes, onSiteMinutes: checkout.onSiteMinutes,
      travelCents: checkout.travelCents, onSiteCents: checkout.onSiteCents, totalCents: checkout.totalCents };
  }
  const receipt = readOperationalReceipt(row, ownerId, now);
  if (!receipt) return null;
  return receipt.outcome === 'no_answer' ? { outcome: 'no_answer' as const }
    : { outcome: 'completed' as const, travelMinutes: receipt.travelMinutes, onSiteMinutes: receipt.onSiteMinutes,
      travelCents: receipt.travelCents, onSiteCents: receipt.onSiteCents, totalCents: receipt.totalCents };
}

/** Uses the same calculation as the linked customer's receipt, but only
 * returns totals/counters. Only a verified hold settlement contributes to collections. */
export function summarizeOwnerOperationalCheckouts(rows: readonly SavedCheckout[], ownerId: string, now: number, verifiedHoldOrigin?: string) {
  const summary = { completed: 0, noAnswer: 0, needsReview: 0, travelCents: 0, onSiteCents: 0, totalCents: 0,
    paymentReview: { completed: 0, travelCents: 0, onSiteCents: 0, totalCents: 0 },
    holdPaid: { completed: 0, travelCents: 0, onSiteCents: 0, totalCents: 0 } };
  for (const row of rows) {
    if (row.request_mode !== operationalVisitMode || row.workflow_state !== 'completed'
      || row.test_card_fixture === true || row.hosted_card_fixture === true) continue;
    const customer = z.uuid().safeParse(row.user_id);
    const full = verifiedHoldOrigin ? receiptRow.safeParse(row) : null;
    const receipt = row.visit_change_request === null && customer.success && customer.data !== ownerId
      ? projectOwnerOperationalCheckout(full?.success ? full.data : {
        user_id: customer.data, visit_change_request: row.visit_change_request,
        visit_scheduled_start: row.visit_scheduled_start,
        visit_scheduled_end: row.visit_scheduled_end,
        intake_context: {
          kind: row.kind, requestMode: row.request_mode, goals: row.goals,
          billingApprovalRevision: row.approval_revision, meteredBillingOffer: row.offer,
          customerBookedSuggestionId: row.booking_id, timeSuggestion: row.suggestion,
          meteredBillingConsentHistory: row.consent_history, workflow: row.workflow,
          operationalVisitClock: row.operational_clock, operationalBookingPaymentMode: row.payment_mode,
        },
      }, ownerId, now, verifiedHoldOrigin) : null;
    if (!receipt) summary.needsReview++;
    else if (receipt.outcome === 'no_answer') summary.noAnswer++;
    else {
      const totals = receipt.outcome === 'hold_payment_verified' ? summary.holdPaid
        : receipt.outcome === 'payment_review' ? summary.paymentReview : summary;
      totals.completed++;
      totals.travelCents += receipt.travelCents;
      totals.onSiteCents += receipt.onSiteCents;
      totals.totalCents += receipt.totalCents;
    }
  }
  return summary;
}
