import 'server-only';

import { z } from 'zod';
import { hostedStripeTestPreBookingCardSettings, operationalBookedStripeTestCardKey, readHostedPreviewBookedStripeTestCard, readOperationalBookedStripeTestCard } from '@/lib/operational-pre-booking-stripe-test';
import { operationalVisitCheckoutScope } from '@/lib/operational-visit-checkout-evidence';
import { readOperationalReceipt, receiptRow } from '@/lib/operational-visit-receipt';
import { matchingTestMeteredConsent, readTestMeteredOffer } from '@/lib/visit-billing-consent';
import { readTimeSuggestion } from '@/lib/visit-time-suggestion';
import { workflowSchema } from '@/lib/visit-workflow';

const testCheckoutSessionId = z.string().regex(/^cs_test_[A-Za-z0-9]+$/);
export const hostedBookedStripeTestCheckoutRow = receiptRow.omit({ email: true });

type ClosedCheckoutRow = z.infer<typeof hostedBookedStripeTestCheckoutRow>;

/** Derives the exact frozen checkout from the saved meter, never browser totals. */
export function closedOperationalVisitCheckoutScope(row: ClosedCheckoutRow, ownerId: string, now: number) {
  if (!z.uuid().safeParse(ownerId).success || row.user_id === ownerId || !Number.isSafeInteger(now)) return null;
  const receipt = readOperationalReceipt(row, ownerId, now);
  if (receipt?.outcome !== 'completed' || receipt.totalCents <= 0
    || receipt.travelCents + receipt.onSiteCents !== receipt.totalCents) return null;

  const context = row.intake_context;
  const offer = readTestMeteredOffer(context, row.visit_scheduled_start, row.visit_scheduled_end);
  const agreement = offer && matchingTestMeteredConsent(context.meteredBillingConsentHistory, row.user_id, offer);
  const booking = readTimeSuggestion(context.timeSuggestion);
  const workflow = workflowSchema.safeParse(context.workflow);
  if (!agreement || !booking || !workflow.success) return null;
  const scope = operationalVisitCheckoutScope.safeParse({
    visitId: row.id, userId: row.user_id, bookingId: booking.id, agreementId: agreement.agreementId,
    approvalRevision: agreement.approvalRevision, rateVersion: agreement.rates.version,
    endedAtMs: Date.parse(workflow.data.endedAt ?? ''), currency: 'usd',
    travelCents: receipt.travelCents, onSiteCents: receipt.onSiteCents, totalCents: receipt.totalCents,
  });
  return scope.success ? scope.data : null;
}

/**
 * Read only the closed visit and exact saved booking/test-card association.
 * Caller owns local test configuration, access checks, and fixture pinning.
 * The session and payment scope are internal inputs, never public receipt data.
 * This does not access Stripe, collect payment, or update the visit.
 */
export function prepareOperationalBookedStripeTestCheckout(savedRow: unknown, ownerId: string, now: number, lane: 'local' | 'hosted-preview' = 'local') {
  const saved = (lane === 'hosted-preview' ? hostedBookedStripeTestCheckoutRow : receiptRow).safeParse(savedRow);
  if (!saved.success || !z.uuid().safeParse(ownerId).success || !Number.isSafeInteger(now)
    || saved.data.user_id === ownerId) return null;
  const row = saved.data;
  if (lane === 'hosted-preview') {
    const settings = hostedStripeTestPreBookingCardSettings();
    if (!settings || row.intake_context.operationalHostedCardTestFixture !== true
      || row.id !== settings.visitId || row.user_id !== settings.userId || ownerId !== settings.ownerId) return null;
  } else if (row.intake_context.operationalHostedCardTestFixture === true) return null;
  const scope = closedOperationalVisitCheckoutScope(row, ownerId, now);
  if (!scope) return null;
  const { endedAtMs: _endedAt, currency: _currency, travelCents: _travel, onSiteCents: _onSite, totalCents: _total, ...binding } = scope;
  const savedCard = row.intake_context[operationalBookedStripeTestCardKey];
  const card = lane === 'hosted-preview' ? readHostedPreviewBookedStripeTestCard(binding, savedCard)
    : readOperationalBookedStripeTestCard(binding, savedCard);
  const sessionId = testCheckoutSessionId.safeParse(card?.sessionId);
  return sessionId.success ? { scope, sessionId: sessionId.data, ...(lane === 'hosted-preview' ? { lane } : {}) } : null;
}
