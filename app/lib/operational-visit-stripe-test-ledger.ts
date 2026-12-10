import 'server-only';

import { isDeepStrictEqual } from 'node:util';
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

function operationKey(visitId: string) {
  return 'calmer-operational-stripe-test:' + visitId + ':checkout';
}

async function findRecordedLink(db: ReturnType<typeof getSupabaseAdmin>, key: string) {
  const response = await withTimeout(Promise.resolve(db.from('provider_operations')
    .select('provider,operation_type,idempotency_key,status,provider_reference,request_metadata,response_metadata')
    .eq('provider', 'stripe').eq('idempotency_key', key).maybeSingle()),
  TIMEOUT_LIMITS.DATABASE, 'Read the protected test checkout link');
  if (response.error) throw new Error('Test checkout link could not be read.');
  if (!response.data) return null;
  const row = savedReadbackLink.safeParse(response.data);
  if (!row.success || row.data.idempotency_key !== key) throw new Error('Test checkout link did not match.');
  return row.data;
}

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
  const key = operationKey(checkout.data.visitId);
  try {
    const row = await findRecordedLink(getSupabaseAdmin(), key);
    if (!row) return 'unavailable' as const;
    const attempt = readMatchingOperationalVisitCheckoutAttempt(checkout.data, {
      ...row.request_metadata, intentId: row.provider_reference,
    });
    if (!attempt) return 'unverified' as const;
    return await readOperationalVisitStripeTestResult(checkout.data, attempt);
  } catch {
    return 'unverified' as const;
  }
}

/**
 * Provision one already-successful, independently obtained test intent
 * for a trusted closed local visit. Never take either input from an HTTP
 * request. No provider creation, confirmation, retry, or payment receipt.
 */
export async function recordVerifiedOperationalVisitStripeTestLink(scope: unknown, savedAttempt: unknown) {
  if (process.env.CALMER_OPERATIONAL_TEST_STRIPE_PROVISION_ENABLED !== 'true'
    || !operationalVisitStripeTestReadbackEnabled(scope)) return 'unavailable' as const;
  const attempt = readMatchingOperationalVisitCheckoutAttempt(scope, savedAttempt);
  if (!attempt) return 'unavailable' as const;
  const { intentId, ...requestMetadata } = attempt;
  const key = operationKey(attempt.scope.visitId);
  const expected = savedReadbackLink.parse({
    provider: 'stripe', operation_type: 'operational_visit_checkout_test_readback', idempotency_key: key,
    status: 'pending', provider_reference: intentId, request_metadata: requestMetadata,
    response_metadata: { testMode: true, kind: 'readback_only' },
  });

  try {
    const db = getSupabaseAdmin();
    const existing = await findRecordedLink(db, key);
    if (existing) return isDeepStrictEqual(existing, expected) ? 'recorded' as const : 'unverified' as const;

    if (await readOperationalVisitStripeTestResult(attempt.scope, attempt) !== 'verified_test_result') return 'unverified' as const;
    // Insert only. A race can reuse an identical link but never replace one.
    const inserted = await withTimeout(Promise.resolve(db.from('provider_operations').insert(expected)),
      TIMEOUT_LIMITS.DATABASE, 'Record verified existing test payment link');
    if (inserted.error && inserted.error.code !== '23505') return 'unverified' as const;
    return isDeepStrictEqual(await findRecordedLink(db, key), expected) ? 'recorded' as const : 'unverified' as const;
  } catch {
    return 'unverified' as const;
  }
}
