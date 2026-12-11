import 'server-only';

import Stripe from 'stripe';
import { z } from 'zod';
import { isDeepStrictEqual } from 'node:util';
import { TIMEOUT_LIMITS, withTimeout } from '@/lib/api-timeout';
import { attemptType, ordinaryTestSettlementAttemptKey, readPinnedOrdinaryCheckout } from '@/lib/ordinary-visit-test-settlement-attempt';
import { ordinaryTestSettlementMetadata } from '@/lib/ordinary-visit-test-settlement-event';
import { ordinaryTestSettlementWriteSettings } from '@/lib/ordinary-visit-test-settlement-writer';
import { getSupabaseAdmin } from '@/lib/supabase';

function config() {
  const env = process.env;
  if (env.CALMER_ORDINARY_TEST_SETTLEMENT_REGISTER_ENABLED !== 'true') return null;
  const gate = ordinaryTestSettlementWriteSettings();
  const pins = z.object({
    visitId: z.uuid(), userId: z.uuid(), intentId: z.string().regex(/^pi_[A-Za-z0-9]{1,120}$/),
    customerId: z.string().regex(/^cus_[A-Za-z0-9]{1,120}$/), paymentMethodId: z.string().regex(/^pm_[A-Za-z0-9]{1,120}$/),
    key: z.string().regex(/^rk_test_[A-Za-z0-9]{8,200}$/),
  }).safeParse({
    visitId: env.CALMER_ORDINARY_TEST_SETTLEMENT_WEBHOOK_VISIT_ID,
    userId: env.CALMER_ORDINARY_TEST_SETTLEMENT_EXPECTED_USER_ID,
    intentId: env.CALMER_ORDINARY_TEST_SETTLEMENT_EXPECTED_INTENT_ID,
    customerId: env.CALMER_ORDINARY_TEST_SETTLEMENT_EXPECTED_CUSTOMER_ID,
    paymentMethodId: env.CALMER_ORDINARY_TEST_SETTLEMENT_EXPECTED_METHOD_ID,
    key: env.CALMER_ORDINARY_TEST_SETTLEMENT_READ_ONLY_KEY,
  });
  return gate && pins.success && pins.data.userId.toLowerCase() !== gate.ownerId.toLowerCase()
    ? { ...gate, ...pins.data } : null;
}

export function ownerTestSettlementRegistrationScope() {
  const gate = config();
  return gate ? { origin: gate.origin, ownerId: gate.ownerId, visitId: gate.visitId } : null;
}

const unconfirmed = z.object({
  id: z.string(), object: z.literal('payment_intent'), livemode: z.literal(false),
  status: z.literal('requires_confirmation'), amount: z.number().int(), amount_received: z.literal(0),
  currency: z.literal('usd'), customer: z.string(), payment_method: z.string(),
  metadata: z.record(z.string(), z.string()),
});

/** Default-off server action backend, not a public endpoint. Only reads a pre-existing
 * pinned test intent; it never creates, confirms, cancels, or returns any account details.
 * A future caller must first authenticate and authorize the designated operator.
 */
export async function registerPinnedOrdinaryTestSettlementAttempt(operatorId: string, visitId: string) {
  const gate = config();
  if (!gate || operatorId !== gate.ownerId || visitId !== gate.visitId) return 'unavailable' as const;
  try {
    const db = getSupabaseAdmin();
    const scope = await readPinnedOrdinaryCheckout(db, gate.visitId, gate.userId, gate.ownerId);
    if (!scope) return 'unavailable' as const;
    const key = ordinaryTestSettlementAttemptKey(gate.accountId, gate.visitId);
    const row = {
      provider: 'stripe', operation_type: attemptType,
      idempotency_key: key, provider_reference: gate.intentId, status: 'pending',
      request_metadata: { scope, accountId: gate.accountId, customerId: gate.customerId, paymentMethodId: gate.paymentMethodId, mode: 'test' },
    };
    const read = () => withTimeout(Promise.resolve(db.from('provider_operations')
      .select('provider,operation_type,idempotency_key,provider_reference,status,request_metadata')
      .eq('provider', 'stripe').eq('idempotency_key', key).maybeSingle()),
    TIMEOUT_LIMITS.DATABASE, 'Read pinned expected test attempt');
    const existing = await read();
    if (existing.error) return 'unavailable' as const;
    if (existing.data) return isDeepStrictEqual(existing.data, row) ? 'recorded' as const : 'conflict' as const;

    const stripe = new Stripe(gate.key, { timeout: TIMEOUT_LIMITS.EXTERNAL_API, maxNetworkRetries: 0 });
    const result = unconfirmed.safeParse(await stripe.paymentIntents.retrieve(gate.intentId, { stripeAccount: gate.accountId }));
    const tags = ordinaryTestSettlementMetadata(scope);
    if (!result.success || result.data.id !== gate.intentId || result.data.customer !== gate.customerId
      || result.data.payment_method !== gate.paymentMethodId || result.data.amount !== scope.totalCents
      || !Object.entries(tags).every(([name, value]) => result.data.metadata[name] === value)) return 'unverified' as const;
    const current = await readPinnedOrdinaryCheckout(db, gate.visitId, gate.userId, gate.ownerId);
    if (!isDeepStrictEqual(current, scope) || !isDeepStrictEqual(config(), gate)) return 'conflict' as const;
    const saved = await withTimeout(Promise.resolve(db.from('provider_operations')
      .upsert(row, { onConflict: 'provider,idempotency_key', ignoreDuplicates: true })),
    TIMEOUT_LIMITS.DATABASE, 'Save pinned expected test attempt');
    if (saved.error) return 'unavailable' as const;
    const readback = await read();
    if (readback.error || !readback.data || !isDeepStrictEqual(config(), gate)) return 'unavailable' as const;
    return isDeepStrictEqual(readback.data, row) ? 'recorded' as const : 'conflict' as const;
  } catch {
    return 'unavailable' as const;
  }
}
