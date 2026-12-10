import 'server-only';

import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { operationalTestCardBrowserSettings, operationalTestCardFixture } from '@/lib/operational-test-card-browser-settings';
import { verifyTestVisitPaymentIntent } from '@/lib/visit-billing';
import { workflowSchema } from '@/lib/visit-workflow';
import { readOperationalReceipt, receiptRow, type ReceiptRow } from '@/lib/operational-visit-receipt';
import { matchingTestMeteredConsent, readTestMeteredOffer } from '@/lib/visit-billing-consent';
import { readTimeSuggestion } from '@/lib/visit-time-suggestion';
import { operationalVisitTestCardSetupKey, operationalVisitTestCardSetupMarker } from '@/lib/operational-visit-test-card-evidence-store';

/**
 * Internal offline-only read of the same saved checkout as the customer
 * receipt. Read only a server-written setup marker from the saved visit; an
 * in-memory response or caller-provided marker cannot verify this handoff.
 * Test setup only verifies this booking binding and has no settlement action.
 */
export function projectOperationalVisitTestSettlement(
  row: ReceiptRow,
  ownerId: string,
  now: number,
) {
  if (process.env.OFFLINE_ASSEMBLY_PROOF !== 'true' || process.env.STRIPE_INVOICE_PROVIDER !== 'disabled'
    || !z.uuid().safeParse(ownerId).success || !Number.isSafeInteger(now)) {
    return { outcome: 'unverified' } as const;
  }

  const saved = receiptRow.safeParse(row);
  if (!saved.success || saved.data.user_id === ownerId) return { outcome: 'unverified' } as const;
  const visit = saved.data;
  const receipt = readOperationalReceipt(visit, ownerId, now);
  if (!receipt) return { outcome: 'unverified' } as const;
  if (receipt.outcome === 'no_answer') return { outcome: 'no_answer', payment: receipt.payment } as const;
  if (receipt.totalCents === 0) {
    return { outcome: 'nothing_due', payment: receipt.payment, totalCents: 0 } as const;
  }

  // The receipt already binds these reads to the closed owner clock and
  // reserved slot. Check the setup against that exact saved booking, not the
  // mutable receipt revision (rating and review changes can advance it).
  const context = visit.intake_context;
  const offer = readTestMeteredOffer(context, visit.visit_scheduled_start, visit.visit_scheduled_end);
  const agreement = offer && matchingTestMeteredConsent(context.meteredBillingConsentHistory, visit.user_id, offer);
  const booking = readTimeSuggestion(context.timeSuggestion);
  const marker = operationalVisitTestCardSetupMarker.safeParse(context[operationalVisitTestCardSetupKey]);
  const matchesSetup = agreement && booking && marker.success
    && marker.data.visitId === visit.id && marker.data.userId === visit.user_id
    && marker.data.bookingId === booking.id && marker.data.agreementId === agreement.agreementId
    && marker.data.approvalRevision === agreement.approvalRevision
    && marker.data.rateVersion === agreement.rates.version;
  const totals = {
    payment: receipt.payment,
    travelCents: receipt.travelCents,
    onSiteCents: receipt.onSiteCents,
    totalCents: receipt.totalCents,
  };
  return matchesSetup
    ? { outcome: 'test_setup_verified', ...totals } as const
    : { outcome: 'setup_unverified', ...totals } as const;
}

export const operationalVisitTestCheckoutKey = 'operationalVisitTestCheckout';
const cents = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const testCheckoutMarker = operationalVisitTestCardSetupMarker.omit({ mode: true }).extend({
  mode: z.literal('simulated_checkout_only'),
  endedAtMs: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  currency: z.literal('usd'),
  travelCents: cents,
  onSiteCents: cents,
  totalCents: cents.positive(),
}).strict();

type TestCheckoutResult = {
  checkout: 'not_rehearsed' | 'simulated_checkout_verified';
  totalCents: number;
  nextContext?: Record<string, unknown>;
};

/**
 * Rehearse the completed, previously verified booking without a provider.
 * The route accepts no evidence from the browser. A result is proposed for
 * the local compare-and-save adapter and only the persisted marker is
 * projected on a read. Neither branch can create or collect a payment.
 */
export function evaluateOperationalVisitTestCheckout(
  row: ReceiptRow,
  ownerId: string,
  now: number,
  simulate: boolean,
): TestCheckoutResult | null {
  const settings = operationalTestCardBrowserSettings();
  if (!settings || settings.visitId !== row.id || settings.userId !== row.user_id
    || settings.ownerId !== ownerId) return null;
  const settlement = projectOperationalVisitTestSettlement(row, ownerId, now);
  if (settlement.outcome !== 'test_setup_verified') return null;
  const context = row.intake_context;
  const setup = operationalVisitTestCardSetupMarker.safeParse(context[operationalVisitTestCardSetupKey]);
  const workflow = workflowSchema.safeParse(context.workflow);
  if (!setup.success || !workflow.success) return null;
  const { mode: _setupMode, ...scope } = setup.data;
  const { travelCents, onSiteCents, totalCents } = settlement;
  // Do not use the mutable feedback revision; changes to reviews and tips
  // happen after checkout and must not invalidate the original evidence.
  const expected = testCheckoutMarker.safeParse({
    ...scope, mode: 'simulated_checkout_only', currency: 'usd',
    endedAtMs: Date.parse(workflow.data.endedAt ?? ''),
    travelCents, onSiteCents, totalCents,
  });
  if (!expected.success || travelCents + onSiteCents !== totalCents) return null;
  if (Object.prototype.hasOwnProperty.call(context, operationalVisitTestCheckoutKey)) {
    const stored = testCheckoutMarker.safeParse(context[operationalVisitTestCheckoutKey]);
    return stored.success && isDeepStrictEqual(stored.data, expected.data)
      ? { checkout: 'simulated_checkout_verified', totalCents } : null;
  }
  if (!simulate) return { checkout: 'not_rehearsed', totalCents };

  const { checkoutIntentId, customerId, paymentMethodId } = operationalTestCardFixture;
  const metadata = {
    visit_id: scope.visitId,
    visit_booking_id: scope.bookingId,
    visit_agreement_id: scope.agreementId,
    visit_approval_revision: String(scope.approvalRevision),
    visit_rate_version: scope.rateVersion,
    visit_checkout_ended_at_ms: String(expected.data.endedAtMs),
    visit_payment_purpose: 'operational_test_checkout',
  };
  // The result is synthesized here, never accepted from the caller. Use the
  // same result validator as the older sandbox, but no Stripe client.
  if (!verifyTestVisitPaymentIntent({ intentId: checkoutIntentId, customerId, paymentMethodId,
    amountCents: expected.data.totalCents, metadata }, {
    id: checkoutIntentId, object: 'payment_intent', livemode: false, status: 'succeeded',
    customer: customerId, payment_method: paymentMethodId, currency: expected.data.currency,
    amount: travelCents + onSiteCents, amount_received: travelCents + onSiteCents, metadata,
  })) return null;

  // Only the simulation marker returns for compare-and-save, no provider IDs.
  return {
    checkout: 'simulated_checkout_verified', totalCents,
    nextContext: { ...context, [operationalVisitTestCheckoutKey]: expected.data },
  };
}
