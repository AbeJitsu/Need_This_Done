import 'server-only';

import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { prepareOperationalBookedStripeTestCheckout } from '@/lib/operational-visit-booked-stripe-test-checkout';
import { operationalVisitCheckoutScope } from '@/lib/operational-visit-checkout-evidence';
import type { ReceiptRow } from '@/lib/operational-visit-receipt';
import { hasOperationalVisitTestPaymentConsent } from '@/lib/operational-visit-test-payment-consent';

export const operationalBookedStripeTestAttemptKey = 'operationalBookedStripeTestAttempt';

const digest = z.string().regex(/^[0-9a-f]{64}$/);
const attempt = z.object({
  mode: z.literal('booked_stripe_test_attempt_only'),
  version: z.literal(1),
  attemptId: digest,
  scope: operationalVisitCheckoutScope,
  sessionDigest: digest,
}).strict();

function hash(parts: string[]) {
  return createHash('sha256').update(JSON.stringify(parts), 'utf8').digest('hex');
}

type AttemptPlan = { outcome: 'staged'; nextContext: Record<string, unknown> }
  | { outcome: 'already_staged' };

/**
 * Prepare, but do not write, a one-attempt marker for the exact closed test
 * booking. The caller must own local access and compare-and-save protections.
 * Replaying an identical request never creates another write plan. An
 * inconsistent or malformed saved marker cannot be repaired by overwriting it.
 */
export function planOperationalBookedStripeTestAttempt(row: ReceiptRow, ownerId: string, now: number): AttemptPlan | null {
  const prepared = prepareOperationalBookedStripeTestCheckout(row, ownerId, now);
  if (!prepared || !hasOperationalVisitTestPaymentConsent(prepared, row.intake_context)) return null;

  const { scope, sessionId } = prepared;
  const expected = attempt.safeParse({
    mode: 'booked_stripe_test_attempt_only',
    version: 1,
    // Independent of elapsed time, amount, and mutable workflow revision.
    // Those details still have to match the frozen scope read back below.
    attemptId: hash(['calmer-booked-stripe-test-checkout:v1', scope.visitId, scope.bookingId, scope.agreementId]),
    scope,
    sessionDigest: hash(['calmer-booked-stripe-test-session:v1', sessionId]),
  });
  if (!expected.success) return null;

  const context = row.intake_context;
  if (Object.prototype.hasOwnProperty.call(context, operationalBookedStripeTestAttemptKey)) {
    const saved = attempt.safeParse(context[operationalBookedStripeTestAttemptKey]);
    return saved.success && isDeepStrictEqual(saved.data, expected.data) ? { outcome: 'already_staged' } : null;
  }
  return { outcome: 'staged', nextContext: { ...context, [operationalBookedStripeTestAttemptKey]: expected.data } };
}
