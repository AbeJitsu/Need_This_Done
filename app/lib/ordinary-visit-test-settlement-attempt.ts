import 'server-only';

import { z } from 'zod';
import { TIMEOUT_LIMITS, withTimeout } from '@/lib/api-timeout';
import { operationalVisitMode } from '@/lib/operational-visit-access';
import { closedOperationalVisitCheckoutScope, hostedBookedStripeTestCheckoutRow } from '@/lib/operational-visit-booked-stripe-test-checkout';
import { operationalVisitCheckoutScope, readMatchingOperationalVisitCheckoutAttempt } from '@/lib/operational-visit-checkout-evidence';
import { getSupabaseAdmin } from '@/lib/supabase';

export const attemptType = 'ordinary_visit_stripe_test_expected_attempt_v1';

export function ordinaryTestSettlementAttemptKey(accountId: string, visitId: string) {
  return [attemptType, accountId, 'test', visitId].join(':');
}

const savedRow = z.object({
  provider: z.literal('stripe'), operation_type: z.literal(attemptType), idempotency_key: z.string(),
  provider_reference: z.string().regex(/^pi_[A-Za-z0-9]{1,120}$/),
  status: z.literal('pending'),
  request_metadata: z.object({
    scope: operationalVisitCheckoutScope,
    accountId: z.string().regex(/^acct_[A-Za-z0-9]{1,120}$/),
    customerId: z.string().regex(/^cus_[A-Za-z0-9]{1,120}$/),
    paymentMethodId: z.string().regex(/^pm_[A-Za-z0-9]{1,120}$/),
    mode: z.literal('test'),
  }).strict(),
}).strict();

export function parseOrdinaryTestSettlementAttemptRow(data: unknown, visitId: string, accountId: string) {
  const key = ordinaryTestSettlementAttemptKey(accountId, visitId);
  const saved = savedRow.safeParse(data);
  return saved.success && saved.data.idempotency_key === key && saved.data.request_metadata.accountId === accountId
    && saved.data.request_metadata.scope.visitId === visitId ? saved.data : null;
}

export async function readOrdinaryTestSettlementAttemptRow(
  db: ReturnType<typeof getSupabaseAdmin>, visitId: string, accountId: string,
) {
  const key = ordinaryTestSettlementAttemptKey(accountId, visitId);
  const result = await withTimeout(Promise.resolve(db.from('provider_operations')
    .select('provider,operation_type,idempotency_key,provider_reference,status,request_metadata')
    .eq('provider', 'stripe').eq('operation_type', attemptType).eq('idempotency_key', key).maybeSingle()),
  TIMEOUT_LIMITS.DATABASE, 'Read independently saved ordinary test attempt');
  if (result.error) return { status: 'unavailable' } as const;
  if (!result.data) return { status: 'missing' } as const;
  const saved = parseOrdinaryTestSettlementAttemptRow(result.data, visitId, accountId);
  return saved ? { status: 'found', row: saved } as const : { status: 'invalid' } as const;
}

/** Read independently recorded evidence; a signed Stripe event cannot create its own expected attempt. */
export async function loadOrdinaryTestSettlementAttempt(visitId: string, accountId: string, ownerId: string) {
  if (!z.uuid().safeParse(visitId).success || !z.uuid().safeParse(ownerId).success
    || !/^acct_[A-Za-z0-9]{1,120}$/.test(accountId)) return null;
  const db = getSupabaseAdmin();
  const saved = await readOrdinaryTestSettlementAttemptRow(db, visitId, accountId);
  if (saved.status !== 'found') return null;
  const { scope: expected, customerId, paymentMethodId, mode } = saved.row.request_metadata;
  if (expected.userId.toLowerCase() === ownerId.toLowerCase()) return null;

  const scope = await readPinnedOrdinaryCheckout(db, visitId, expected.userId, ownerId);
  const attempt = readMatchingOperationalVisitCheckoutAttempt(scope, {
    scope: expected, intentId: saved.row.provider_reference, customerId, paymentMethodId,
  });
  return scope && attempt ? { scope, savedAttempt: { accountId, mode, attempt } } : null;
}


/** The same server-owned closed checkout is required for registration and webhook intake. */
export async function readPinnedOrdinaryCheckout(db: ReturnType<typeof getSupabaseAdmin>, visitId: string, userId: string, ownerId: string) {
  const visit = await withTimeout(Promise.resolve(db.from('projects')
    .select('id,user_id,updated_at,intake_context,visit_scheduled_start,visit_scheduled_end,visit_change_request')
    .eq('id', visitId).eq('user_id', userId).eq('service', 'visit-request')
    .eq('intake_context->>requestMode', operationalVisitMode).maybeSingle()),
  TIMEOUT_LIMITS.DATABASE, 'Read pinned ordinary checkout');
  const row = hostedBookedStripeTestCheckoutRow.safeParse(visit.data);
  if (visit.error || !row.success || row.data.id !== visitId || row.data.user_id !== userId
    || row.data.intake_context.requestMode !== operationalVisitMode
    || row.data.intake_context.operationalHostedCardTestFixture === true
    || row.data.intake_context.operationalOrdinaryCardTestEligible === true) return null;
  return closedOperationalVisitCheckoutScope(row.data, ownerId, Date.now());
}
