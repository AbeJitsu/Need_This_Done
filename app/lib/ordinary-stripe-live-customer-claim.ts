import 'server-only';

import { createHash } from 'node:crypto';
import { z } from 'zod';
import { TIMEOUT_LIMITS, withTimeout } from '@/lib/api-timeout';
import { ordinaryStripeCustomerLinkQuery } from '@/lib/ordinary-booking-stripe-customer-link';
import type { getSupabaseAdmin } from '@/lib/supabase';

const operation = 'ordinary_booking_stripe_customer_enrollment_v1';
// Stripe can remove keys after 24 hours. Use a shorter window and never
// refresh the original claim time, even after a lost response or conflict.
const maxAgeMs = 20 * 60 * 60 * 1000;
const fields = 'provider,operation_type,idempotency_key,status,provider_reference,request_metadata,response_metadata,created_at';
const claimRow = z.object({
  provider: z.literal('stripe'),
  operation_type: z.literal(operation),
  idempotency_key: z.string(),
  status: z.literal('pending'),
  provider_reference: z.null(),
  request_metadata: z.object({ userId: z.string(), stripeAccountId: z.string(), mode: z.literal('live') }).strict(),
  response_metadata: z.object({}).strict(),
  created_at: z.iso.datetime({ offset: true }),
}).strict();

type Claim = { status: 'ready'; idempotencyKey: string; expiresAt: number }
  | { status: 'invalid' | 'unavailable' | 'conflict' | 'expired' };

/** Called only after authenticated scope is checked and an authoritative link lookup returns missing.
 * Does not contact Stripe. Never amend or delete a claim to permit another attempt.
 */
export async function claimOrdinaryStripeLiveCustomer(
  db: ReturnType<typeof getSupabaseAdmin>, input: unknown,
): Promise<Claim> {
  const lookup = ordinaryStripeCustomerLinkQuery(input);
  if (!lookup || lookup.scope.mode !== 'live') return { status: 'invalid' };
  const { scope } = lookup;
  const idempotencyKey = operation + ':' + createHash('sha256').update(lookup.key).digest('hex');
  const row = {
    provider: 'stripe', operation_type: operation, idempotency_key: idempotencyKey,
    status: 'pending', provider_reference: null, request_metadata: scope, response_metadata: {},
  };

  try {
    const inserted = await withTimeout(Promise.resolve(db.from('provider_operations').insert(row)),
      TIMEOUT_LIMITS.DATABASE, 'Claim first-time Stripe customer enrollment');
    if (inserted.error && inserted.error.code !== '23505') return { status: 'unavailable' };

    const current = await withTimeout(Promise.resolve(db.from('provider_operations').select(fields)
      .eq('provider', row.provider).eq('idempotency_key', idempotencyKey).maybeSingle()),
    TIMEOUT_LIMITS.DATABASE, 'Read back original Stripe enrollment claim');
    if (current.error || current.data === null) return { status: 'unavailable' };
    const parsed = claimRow.safeParse(current.data);
    if (!parsed.success || parsed.data.idempotency_key !== idempotencyKey
      || parsed.data.request_metadata.userId !== scope.userId
      || parsed.data.request_metadata.stripeAccountId !== scope.stripeAccountId) return { status: 'conflict' };

    const created = Date.parse(parsed.data.created_at);
    const now = Date.now();
    if (!Number.isFinite(created) || created > now) return { status: 'conflict' };
    const expiresAt = created + maxAgeMs;
    if (expiresAt <= now) return { status: 'expired' };
    return { status: 'ready', idempotencyKey, expiresAt };
  } catch {
    return { status: 'unavailable' };
  }
}
