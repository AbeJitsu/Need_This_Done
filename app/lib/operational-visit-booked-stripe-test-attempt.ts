import 'server-only';

import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { prepareOperationalBookedStripeTestCheckout } from '@/lib/operational-visit-booked-stripe-test-checkout';
import { operationalVisitCheckoutScope } from '@/lib/operational-visit-checkout-evidence';
import type { ReceiptRow } from '@/lib/operational-visit-receipt';
import { hasOperationalVisitTestPaymentConsent } from '@/lib/operational-visit-test-payment-consent';

export const operationalBookedStripeTestAttemptKey = 'operationalBookedStripeTestAttempt';
export const operationalBookedStripeTestIntentProgressKey = 'operationalBookedStripeTestIntentProgress';
export const operationalBookedStripeTestConfirmationKey = 'operationalBookedStripeTestConfirmation';

const digest = z.string().regex(/^[0-9a-f]{64}$/);
const attempt = z.object({
  mode: z.literal('booked_stripe_test_attempt_only'),
  version: z.literal(1),
  attemptId: digest,
  scope: operationalVisitCheckoutScope,
  sessionDigest: digest,
}).strict();

const intentId = z.string().regex(/^pi_[A-Za-z0-9]+$/);
const intentResult = z.object({ intentId }).strict();
const progressBase = z.object({
  mode: z.literal('booked_stripe_test_intent_progress_only'),
  version: z.literal(1),
  attempt,
});
const progress = z.discriminatedUnion('stage', [
  progressBase.extend({ stage: z.literal('claimed') }).strict(),
  progressBase.extend({ stage: z.literal('linked'), intentId }).strict(),
]);

const linkedIntent = progressBase.extend({ stage: z.literal('linked'), intentId }).strict();
const confirmationBase = z.object({
  mode: z.literal('booked_stripe_test_confirmation_only'),
  version: z.literal(1),
  linked: linkedIntent,
});
const confirmation = z.discriminatedUnion('stage', [
  confirmationBase.extend({ stage: z.literal('claimed') }).strict(),
  confirmationBase.extend({ stage: z.literal('verified') }).strict(),
]);
const confirmationResult = z.object({ attemptId: digest, intentId }).strict();

type Prepared = NonNullable<ReturnType<typeof prepareOperationalBookedStripeTestCheckout>>;
type IntentPlan =
  | { outcome: 'claim'; prepared: Prepared; attemptId: string; nextContext: Record<string, unknown> }
  | { outcome: 'already_prepared' }
  | { outcome: 'in_review'; prepared: Prepared; attemptId: string }
  | { outcome: 'link'; nextContext: Record<string, unknown> };

type ConfirmationPlan =
  | { outcome: 'claim'; prepared: Prepared; attemptId: string; intentId: string; nextContext: Record<string, unknown> }
  | { outcome: 'in_review'; prepared: Prepared; attemptId: string; intentId: string }
  | { outcome: 'already_verified' | 'not_ready' }
  | { outcome: 'verify'; nextContext: Record<string, unknown> };

function hash(parts: string[]) {
  return createHash('sha256').update(JSON.stringify(parts), 'utf8').digest('hex');
}

type AttemptPlan = { outcome: 'staged'; nextContext: Record<string, unknown> }
  | { outcome: 'already_staged' };

function prepareExpectedAttempt(row: ReceiptRow, ownerId: string, now: number) {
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
  return expected.success ? { prepared, expected: expected.data } : null;
}

/**
 * Prepare, but do not write, a one-attempt marker for the exact closed test
 * booking. The caller must own local access and compare-and-save protections.
 * Replaying an identical request never creates another write plan. An
 * inconsistent or malformed saved marker cannot be repaired by overwriting it.
 */
export function planOperationalBookedStripeTestAttempt(row: ReceiptRow, ownerId: string, now: number): AttemptPlan | null {
  const binding = prepareExpectedAttempt(row, ownerId, now);
  if (!binding) return null;
  const { expected } = binding;
  const context = row.intake_context;
  const hasProgress = Object.prototype.hasOwnProperty.call(context, operationalBookedStripeTestIntentProgressKey);
  if (Object.prototype.hasOwnProperty.call(context, operationalBookedStripeTestAttemptKey)) {
    if (hasProgress) {
      const savedProgress = progress.safeParse(context[operationalBookedStripeTestIntentProgressKey]);
      if (!savedProgress.success || !isDeepStrictEqual(savedProgress.data.attempt, expected)) return null;
    }
    const saved = attempt.safeParse(context[operationalBookedStripeTestAttemptKey]);
    return saved.success && isDeepStrictEqual(saved.data, expected) ? { outcome: 'already_staged' } : null;
  }
  if (hasProgress || Object.prototype.hasOwnProperty.call(context, operationalBookedStripeTestConfirmationKey)) return null;
  return { outcome: 'staged', nextContext: { ...context, [operationalBookedStripeTestAttemptKey]: expected } };
}

/**
 * Plan a write-before-provider claim, or link the trusted result to an
 * already-committed exact claim. Caller must use a compare-and-save on the
 * original authorized row and pass only verified server-side provider data.
 * Once any matching claim is stored, retries are read-only even if the
 * provider result was lost or never arrived.
 */
export function planOperationalBookedStripeTestIntent(
  row: ReceiptRow, ownerId: string, now: number, result?: { intentId: string },
): IntentPlan | null {
  const binding = prepareExpectedAttempt(row, ownerId, now);
  if (!binding) return null;
  const { prepared, expected } = binding;
  const context = row.intake_context;
  const staged = attempt.safeParse(context[operationalBookedStripeTestAttemptKey]);
  if (!staged.success || !isDeepStrictEqual(staged.data, expected)) return null;

  const key = operationalBookedStripeTestIntentProgressKey;
  const base = { mode: 'booked_stripe_test_intent_progress_only', version: 1, attempt: expected } as const;
  if (!Object.prototype.hasOwnProperty.call(context, key)) {
    if (result !== undefined || Object.prototype.hasOwnProperty.call(context, operationalBookedStripeTestConfirmationKey)) return null;
    return {
      outcome: 'claim', prepared, attemptId: expected.attemptId,
      nextContext: { ...context, [key]: { ...base, stage: 'claimed' } },
    };
  }
  const saved = progress.safeParse(context[key]);
  if (!saved.success || !isDeepStrictEqual(saved.data.attempt, expected)) return null;
  if (result === undefined) return saved.data.stage === 'linked' ? { outcome: 'already_prepared' }
    : { outcome: 'in_review', prepared, attemptId: expected.attemptId };
  if (saved.data.stage !== 'claimed' || Object.prototype.hasOwnProperty.call(context, operationalBookedStripeTestConfirmationKey)) return null;
  const trusted = intentResult.safeParse(result);
  if (!trusted.success) return null;
  return {
    outcome: 'link',
    nextContext: { ...context, [key]: { ...base, stage: 'linked', intentId: trusted.data.intentId } },
  };
}


/**
 * Plan an exact test-only confirmation claim. The caller must commit it
 * by compare-and-save before any provider action, and supply a trusted
 * server-side result only after authenticating it against this binding.
 * A saved claim is never a retry authorization. These markers are not a
 * customer receipt and do not change the visit's payment state.
 */
export function planOperationalBookedStripeTestConfirmation(
  row: ReceiptRow, ownerId: string, now: number, result?: { attemptId: string; intentId: string },
): ConfirmationPlan {
  const notReady = { outcome: 'not_ready' } as const;
  const binding = prepareExpectedAttempt(row, ownerId, now);
  if (!binding) return notReady;
  const { prepared, expected } = binding;
  const context = row.intake_context;
  const staged = attempt.safeParse(context[operationalBookedStripeTestAttemptKey]);
  const linked = linkedIntent.safeParse(context[operationalBookedStripeTestIntentProgressKey]);
  if (!staged.success || !linked.success || !isDeepStrictEqual(staged.data, expected)
    || !isDeepStrictEqual(linked.data.attempt, expected)) return notReady;

  const key = operationalBookedStripeTestConfirmationKey;
  const base = { mode: 'booked_stripe_test_confirmation_only', version: 1, linked: linked.data } as const;
  if (!Object.prototype.hasOwnProperty.call(context, key)) {
    if (result !== undefined) return notReady;
    return {
      outcome: 'claim', prepared, attemptId: expected.attemptId, intentId: linked.data.intentId,
      nextContext: { ...context, [key]: { ...base, stage: 'claimed' } },
    };
  }
  const saved = confirmation.safeParse(context[key]);
  if (!saved.success || !isDeepStrictEqual(saved.data.linked, linked.data)) return notReady;
  if (result === undefined) return saved.data.stage === 'verified' ? { outcome: 'already_verified' }
    : { outcome: 'in_review', prepared, attemptId: expected.attemptId, intentId: linked.data.intentId };
  if (saved.data.stage !== 'claimed') return notReady;
  const trusted = confirmationResult.safeParse(result);
  if (!trusted.success || trusted.data.attemptId !== expected.attemptId || trusted.data.intentId !== linked.data.intentId) return notReady;
  return {
    outcome: 'verify',
    nextContext: { ...context, [key]: { ...base, stage: 'verified' } },
  };
}
