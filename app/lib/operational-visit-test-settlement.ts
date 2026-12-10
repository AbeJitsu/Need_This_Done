import 'server-only';

import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { operationalTestCardBrowserSettings, operationalTestCardFixture } from '@/lib/operational-test-card-browser-settings';
import {
  operationalVisitCheckoutMetadata, operationalVisitCheckoutScope, verifyOperationalVisitCheckoutResult,
} from '@/lib/operational-visit-checkout-evidence';
import { workflowSchema } from '@/lib/visit-workflow';
import { readOperationalReceipt, receiptRow, type ReceiptRow } from '@/lib/operational-visit-receipt';
import { matchingTestMeteredConsent, readTestMeteredOffer } from '@/lib/visit-billing-consent';
import { readTimeSuggestion } from '@/lib/visit-time-suggestion';
import { operationalVisitTestCardSetupKey, operationalVisitTestCardSetupMarker } from '@/lib/operational-visit-test-card-evidence-store';

// Validate from the saved visit, not any browser-supplied amounts or results.
function projectSavedOperationalVisitTestSettlement(
  row: ReceiptRow,
  ownerId: string,
  now: number,
) {
  if (!z.uuid().safeParse(ownerId).success || !Number.isSafeInteger(now)) {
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

/**
 * Internal offline-only read of the same saved checkout as the customer
 * receipt. Test setup only proves a booking binding, never a settlement.
 */
export function projectOperationalVisitTestSettlement(row: ReceiptRow, ownerId: string, now: number) {
  if (process.env.OFFLINE_ASSEMBLY_PROOF !== 'true' || process.env.STRIPE_INVOICE_PROVIDER !== 'disabled') {
    return { outcome: 'unverified' } as const;
  }
  return projectSavedOperationalVisitTestSettlement(row, ownerId, now);
}

export const operationalVisitTestCheckoutKey = 'operationalVisitTestCheckout';
export const operationalVisitTestCheckoutAttemptKey = 'operationalVisitTestCheckoutAttempt';
const testCheckoutAttempt = operationalVisitCheckoutScope.extend({
  mode: z.literal('simulated_attempt_only'),
}).strict();
const testCheckoutMarker = operationalVisitCheckoutScope.extend({
  mode: z.literal('simulated_checkout_only'),
}).strict();

function readBoundOperationalVisitCheckoutScope(row: ReceiptRow, ownerId: string, now: number) {
  const settlement = projectSavedOperationalVisitTestSettlement(row, ownerId, now);
  if (settlement.outcome !== 'test_setup_verified') return null;
  const context = row.intake_context;
  const setup = operationalVisitTestCardSetupMarker.safeParse(context[operationalVisitTestCardSetupKey]);
  const workflow = workflowSchema.safeParse(context.workflow);
  if (!setup.success || !workflow.success) return null;
  const { mode: _setupMode, ...scope } = setup.data;
  const { travelCents, onSiteCents, totalCents } = settlement;
  // Feedback can increment the workflow revision, but cannot alter the
  // actual closed clock or the agreement and itemization used at checkout.
  const checkout = operationalVisitCheckoutScope.safeParse({
    ...scope, currency: 'usd', endedAtMs: Date.parse(workflow.data.endedAt ?? ''),
    travelCents, onSiteCents, totalCents,
  });
  if (!checkout.success || travelCents + onSiteCents !== totalCents) return null;
  return checkout.data;
}

/**
 * Internal read-only projector for independently gated local test readback.
 * The caller owns local environment, pinned visit and authorization checks.
 * It can read a prior offline-stage marker even while simulation is disabled.
 */
export function readStagedOperationalVisitCheckoutScope(row: ReceiptRow, ownerId: string, now: number) {
  const scope = readBoundOperationalVisitCheckoutScope(row, ownerId, now);
  if (!scope) return null;
  const context = row.intake_context;
  const staged = testCheckoutAttempt.safeParse(context[operationalVisitTestCheckoutAttemptKey]);
  if (!staged.success || !isDeepStrictEqual(staged.data, { ...scope, mode: 'simulated_attempt_only' })) return null;
  if (Object.prototype.hasOwnProperty.call(context, operationalVisitTestCheckoutKey)) {
    const result = testCheckoutMarker.safeParse(context[operationalVisitTestCheckoutKey]);
    if (!result.success || !isDeepStrictEqual(result.data, { ...scope, mode: 'simulated_checkout_only' })) return null;
  }
  return scope;
}

type TestCheckoutResult = {
  checkout: 'not_rehearsed' | 'test_checkout_staged' | 'simulated_checkout_verified';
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
  step: 'read' | 'stage' | 'verify',
): TestCheckoutResult | null {
  const settings = operationalTestCardBrowserSettings();
  if (!settings || settings.visitId !== row.id || settings.userId !== row.user_id
    || settings.ownerId !== ownerId) return null;
  const checkoutScope = readBoundOperationalVisitCheckoutScope(row, ownerId, now);
  if (!checkoutScope) return null;
  const context = row.intake_context;
  const { travelCents, onSiteCents, totalCents } = checkoutScope;
  const expected = { ...checkoutScope, mode: 'simulated_checkout_only' };
  const expectedAttempt = { ...checkoutScope, mode: 'simulated_attempt_only' };
  const hasResult = Object.prototype.hasOwnProperty.call(context, operationalVisitTestCheckoutKey);
  if (!Object.prototype.hasOwnProperty.call(context, operationalVisitTestCheckoutAttemptKey)) {
    if (hasResult || step === 'verify') return null;
    if (step === 'read') return { checkout: 'not_rehearsed', totalCents };
    return {
      checkout: 'test_checkout_staged', totalCents,
      nextContext: { ...context, [operationalVisitTestCheckoutAttemptKey]: expectedAttempt },
    };
  }
  const savedAttempt = testCheckoutAttempt.safeParse(context[operationalVisitTestCheckoutAttemptKey]);
  if (!savedAttempt.success || !isDeepStrictEqual(savedAttempt.data, expectedAttempt)) return null;
  if (hasResult) {
    const stored = testCheckoutMarker.safeParse(context[operationalVisitTestCheckoutKey]);
    return stored.success && isDeepStrictEqual(stored.data, expected)
      ? { checkout: 'simulated_checkout_verified', totalCents } : null;
  }
  // A repeated stage request stays read-only, not an implicit verify.
  if (step !== 'verify') return { checkout: 'test_checkout_staged', totalCents };

  const { checkoutIntentId, customerId, paymentMethodId } = operationalTestCardFixture;
  const { mode: _attemptMode, ...savedScope } = savedAttempt.data;
  // Read the attempt from storage before comparing. The provider-side
  // response here is still synthetic, and no card identifiers get saved.
  const attempt = { scope: savedScope, intentId: checkoutIntentId, customerId, paymentMethodId };
  const metadata = operationalVisitCheckoutMetadata(checkoutScope);
  if (!verifyOperationalVisitCheckoutResult(checkoutScope, attempt, {
    id: checkoutIntentId, object: 'payment_intent', livemode: false, status: 'succeeded',
    customer: customerId, payment_method: paymentMethodId, currency: checkoutScope.currency,
    amount: travelCents + onSiteCents, amount_received: travelCents + onSiteCents, metadata,
  })) return null;

  // Only the simulation marker returns for compare-and-save, no provider IDs.
  return {
    checkout: 'simulated_checkout_verified', totalCents,
    nextContext: { ...context, [operationalVisitTestCheckoutKey]: expected },
  };
}
