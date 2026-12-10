import 'server-only';

import { z } from 'zod';
import { TIMEOUT_LIMITS, withTimeout } from '@/lib/api-timeout';
import { operationalVisitCheckoutScope, readMatchingOperationalVisitCheckoutAttempt } from '@/lib/operational-visit-checkout-evidence';
import { operationalVisitStripeTestReadbackEnabled, readOperationalVisitStripeTestResult } from '@/lib/operational-visit-stripe-test-readback';
import { getSupabaseAdmin } from '@/lib/supabase';

const savedReadbackLink = z.object({
  provider: z.literal('stripe'),
  operation_type: z.literal('operational_visit_checkout_test_readback'),
  idempotency_key: z.string(),
  status: z.literal('pending'),
  provider_reference: z.string().regex(/^pi_[A-Za-z0-9]+$/),
  request_metadata: z.object({
    scope: operationalVisitCheckoutScope,
    customerId: z.string().regex(/^cus_[A-Za-z0-9]+$/),
    paymentMethodId: z.string().regex(/^pm_[A-Za-z0-9]+$/),
  }).strict(),
  response_metadata: z.object({ testMode: z.literal(true), kind: z.literal('readback_only') }).strict(),
}).strict();

/**
 * Internal link from the trusted closed visit snapshot to an independently
 * recorded test payment intent. Namespace is stable per visit; changing a
 * booking, agreement or amount cannot make an older link valid.
 * This may read one separately provisioned local row and one Stripe test
 * result. It inserts nothing and never returns customer or provider IDs.
 */
export async function readRecordedOperationalVisitStripeTestResult(scope: unknown) {
  const checkout = operationalVisitCheckoutScope.safeParse(scope);
  if (!checkout.success || !operationalVisitStripeTestReadbackEnabled(checkout.data)) return 'unavailable' as const;
  const key = 'calmer-operational-stripe-test:' + checkout.data.visitId + ':checkout';
  try {
    const response = await withTimeout(Promise.resolve(getSupabaseAdmin().from('provider_operations')
      .select('provider,operation_type,idempotency_key,status,provider_reference,request_metadata,response_metadata')
      .eq('provider', 'stripe').eq('idempotency_key', key).maybeSingle()),
    TIMEOUT_LIMITS.DATABASE, 'Read the protected test checkout link');
    if (response.error) return 'unverified' as const;
    if (!response.data) return 'unavailable' as const;
    const row = savedReadbackLink.safeParse(response.data);
    if (!row.success || row.data.idempotency_key !== key) return 'unverified' as const;
    const attempt = readMatchingOperationalVisitCheckoutAttempt(checkout.data, {
      ...row.data.request_metadata, intentId: row.data.provider_reference,
    });
    if (!attempt) return 'unverified' as const;
    return await readOperationalVisitStripeTestResult(checkout.data, attempt);
  } catch {
    return 'unverified' as const;
  }
}
