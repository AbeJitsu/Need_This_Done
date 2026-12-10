import 'server-only';

import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { verifyTestVisitPaymentIntent } from '@/lib/visit-billing';
import { operationalVisitTestCardSetupMarker } from '@/lib/operational-visit-test-card-evidence-store';

const cents = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
export const operationalVisitCheckoutScope = operationalVisitTestCardSetupMarker.omit({ mode: true }).extend({
  endedAtMs: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  currency: z.literal('usd'),
  travelCents: cents,
  onSiteCents: cents,
  totalCents: cents.positive(),
}).strict();

const savedTestAttempt = z.object({
  scope: operationalVisitCheckoutScope,
  intentId: z.string().regex(/^pi_[A-Za-z0-9]+$/),
  customerId: z.string().regex(/^cus_[A-Za-z0-9]+$/),
  paymentMethodId: z.string().regex(/^pm_[A-Za-z0-9]+$/),
}).strict();

export function operationalVisitCheckoutMetadata(scope: z.infer<typeof operationalVisitCheckoutScope>) {
  return {
    visit_id: scope.visitId,
    visit_booking_id: scope.bookingId,
    visit_agreement_id: scope.agreementId,
    visit_approval_revision: String(scope.approvalRevision),
    visit_rate_version: scope.rateVersion,
    visit_checkout_ended_at_ms: String(scope.endedAtMs),
    visit_payment_purpose: 'operational_test_checkout',
  };
}

export function readMatchingOperationalVisitCheckoutAttempt(scope: unknown, savedAttempt: unknown) {
  const checkout = operationalVisitCheckoutScope.safeParse(scope);
  const attempt = savedTestAttempt.safeParse(savedAttempt);
  if (!checkout.success || !attempt.success || !isDeepStrictEqual(checkout.data, attempt.data.scope)) return null;
  const { travelCents, onSiteCents, totalCents } = checkout.data;
  return travelCents + onSiteCents === totalCents ? attempt.data : null;
}

/**
 * Compare the frozen visit checkout with an independently loaded server-side
 * attempt and a trusted test payment response. Payload shape does not prove
 * provenance: never wire this to a browser payload or unsigned webhook.
 * No provider calls, persistence, retry permission, or receipt side effects.
 */
export function verifyOperationalVisitCheckoutResult(scope: unknown, savedAttempt: unknown, evidence: unknown): boolean {
  const attempt = readMatchingOperationalVisitCheckoutAttempt(scope, savedAttempt);
  if (!attempt) return false;
  const { intentId, customerId, paymentMethodId } = attempt;
  return verifyTestVisitPaymentIntent({
    intentId, customerId, paymentMethodId, amountCents: attempt.scope.totalCents,
    metadata: operationalVisitCheckoutMetadata(attempt.scope),
  }, evidence);
}
