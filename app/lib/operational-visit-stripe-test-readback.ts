import 'server-only';

import Stripe from 'stripe';
import { operationalTestCheckoutLoopbackOrigin } from '@/lib/operational-test-card-browser-settings';
import { operationalVisitCheckoutScope, readMatchingOperationalVisitCheckoutAttempt, verifyOperationalVisitCheckoutResult } from '@/lib/operational-visit-checkout-evidence';
import { visitRequestTestEnabled } from '@/lib/visit-request-test-mode';

type Readback = 'verified_test_result' | 'unavailable' | 'unverified';

function readbackKey() {
  if (!visitRequestTestEnabled() || process.env.VERCEL_ENV === 'production'
    || process.env.CALMER_OPERATIONAL_TEST_STRIPE_READBACK_ENABLED !== 'true'
    || process.env.VISIT_STRIPE_SANDBOX_MODE === 'approved-test'
    || process.env.OFFLINE_ASSEMBLY_PROOF !== 'false'
    || process.env.STRIPE_INVOICE_PROVIDER !== 'disabled'
    || process.env.TRANSACTIONAL_RESEND_PROVIDER !== 'disabled'
    || process.env.SKIP_EMAILS !== 'true'
    || !operationalTestCheckoutLoopbackOrigin(process.env.NEXT_PUBLIC_SITE_URL)) return null;

  const key = process.env.VISIT_STRIPE_SANDBOX_SECRET_KEY ?? '';
  return /^rk_test_[A-Za-z0-9]+$/.test(key) ? key : null;
}

export function operationalVisitStripeTestReadbackConfigured(): boolean {
  return readbackKey() !== null;
}

function pinnedScope(value: unknown) {
  const scope = operationalVisitCheckoutScope.safeParse(value);
  return scope.success && scope.data.visitId === process.env.CALMER_LOCAL_TEST_CARD_EVIDENCE_VISIT_ID
    && scope.data.userId === process.env.CALMER_LOCAL_TEST_CARD_EVIDENCE_USER_ID
    && scope.data.travelCents + scope.data.onSiteCents === scope.data.totalCents;
}

export function operationalVisitStripeTestReadbackEnabled(scope: unknown): boolean {
  return readbackKey() !== null && pinnedScope(scope);
}

/**
 * Internal only: the caller must read both inputs from saved server state.
 * No provider IDs or raw evidence are returned.
 * A blocked or uncertain read never grants permission to create or retry a payment.
 */
export async function readOperationalVisitStripeTestResult(scope: unknown, savedAttempt: unknown): Promise<Readback> {
  const key = readbackKey();
  if (!key) return 'unavailable';
  const attempt = readMatchingOperationalVisitCheckoutAttempt(scope, savedAttempt);
  if (!attempt || !pinnedScope(attempt.scope)) return 'unavailable';

  try {
    const stripe = new Stripe(key, { timeout: 8_000, maxNetworkRetries: 0 });
    const evidence = await stripe.paymentIntents.retrieve(attempt.intentId);
    return verifyOperationalVisitCheckoutResult(attempt.scope, attempt, evidence) ? 'verified_test_result' : 'unverified';
  } catch {
    return 'unverified';
  }
}
