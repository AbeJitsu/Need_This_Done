import 'server-only';

import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { TIMEOUT_LIMITS, withTimeout } from '@/lib/api-timeout';
import { operationalVisitAccessSettings } from '@/lib/operational-visit-access';
import { readOrdinaryTestSettlementAttemptRow } from '@/lib/ordinary-visit-test-settlement-attempt';
import { operationalVisitCheckoutScope } from '@/lib/operational-visit-checkout-evidence';
import { getSupabaseAdmin } from '@/lib/supabase';

import { ordinaryTestSettlementKey, ordinaryTestSettlementOperation as operationType } from '@/lib/ordinary-visit-test-settlement-event';
const stripeAccount = z.string().regex(/^acct_[A-Za-z0-9]{1,120}$/);
const intentId = z.string().regex(/^pi_[A-Za-z0-9]{1,120}$/);
const eventId = z.string().regex(/^evt_[A-Za-z0-9]{1,120}$/);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const proofRow = z.object({
  provider: z.literal('stripe'), operation_type: z.literal(operationType), idempotency_key: z.string(),
  status: z.literal('succeeded'), provider_reference: intentId,
  request_metadata: z.object({
    accountId: stripeAccount, mode: z.literal('test'), scope: operationalVisitCheckoutScope,
  }).strict(),
  response_metadata: z.object({
    intentId, status: z.literal('succeeded'), eventType: z.literal('payment_intent.succeeded'),
    eventId, payloadSha256: digest, livemode: z.literal(false), currency: z.literal('usd'),
    amountCents: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    amountReceivedCents: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  }).strict(),
}).strict();
const webhookRow = z.object({
  provider: z.literal('stripe'), provider_event_id: eventId, payload_sha256: digest,
  signature_verified: z.literal(true), status: z.literal('processed'),
  processed_at: z.string().refine(value => Number.isFinite(Date.parse(value))),
}).strict();

export function ordinaryTestSettlementSettings() {
  const env = process.env;
  if (env.CALMER_ORDINARY_TEST_SETTLEMENT_READ_ENABLED !== 'true'
    || env.CALMER_OPERATIONAL_VISIT_RECEIPT_ENABLED !== 'true'
    || env.CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_ENABLED === 'true'
    || env.CALMER_ORDINARY_STRIPE_TEST_CARD_SETUP_ENABLED === 'true'
    || env.STRIPE_INVOICE_PROVIDER !== 'disabled' || env.TRANSACTIONAL_RESEND_PROVIDER !== 'disabled'
    || env.SKIP_EMAILS !== 'true' || env.OFFLINE_ASSEMBLY_PROOF !== 'false') return null;
  const ordinary = operationalVisitAccessSettings();
  const account = stripeAccount.safeParse(env.CALMER_ORDINARY_TEST_SETTLEMENT_ACCOUNT_ID);
  return ordinary && account.success ? { ...ordinary, accountId: account.data } : null;
}

type Status = 'verified' | 'awaiting_confirmation' | 'needs_review' | 'not_recorded' | 'unavailable';

/**
 * Interpret already-recorded test evidence only. The caller must build the
 * frozen scope from an authorized saved ordinary receipt, never browser values.
 * The writer only records proof after validating the exact signed test
 * PaymentIntent event against a separately registered attempt. The generic webhook ledger separately
 * proves processing and digest, not event contents or authorization to charge.
 */
export async function loadOrdinaryVisitTestSettlementStatus(scope: unknown): Promise<Status> {
  const gate = ordinaryTestSettlementSettings();
  const current = operationalVisitCheckoutScope.safeParse(scope);
  if (!gate || !current.success || current.data.userId.toLowerCase() === gate.ownerId.toLowerCase()
    || current.data.travelCents + current.data.onSiteCents !== current.data.totalCents) return 'unavailable';
  const expected = current.data;
  const key = ordinaryTestSettlementKey(gate.accountId, expected.visitId);
  try {
    const db = getSupabaseAdmin();
    const found = await withTimeout(Promise.resolve(db.from('provider_operations')
      .select('provider,operation_type,idempotency_key,status,provider_reference,request_metadata,response_metadata')
      .eq('provider', 'stripe').eq('operation_type', operationType).eq('idempotency_key', key).maybeSingle()),
    TIMEOUT_LIMITS.DATABASE, 'Read ordinary test settlement evidence');
    if (found.error) return 'unavailable';
    const proof = found.data === null ? null : proofRow.safeParse(found.data);
    if (proof && (!proof.success || proof.data.idempotency_key !== key || proof.data.request_metadata.accountId !== gate.accountId
      || !isDeepStrictEqual(proof.data.request_metadata.scope, expected)
      || proof.data.response_metadata.intentId !== proof.data.provider_reference
      || proof.data.response_metadata.amountCents !== expected.totalCents
      || proof.data.response_metadata.amountReceivedCents !== expected.totalCents)) return 'needs_review';

    const attempt = await readOrdinaryTestSettlementAttemptRow(db, expected.visitId, gate.accountId);
    if (attempt.status === 'unavailable' || !isDeepStrictEqual(ordinaryTestSettlementSettings(), gate)) return 'unavailable';
    if (attempt.status === 'invalid') return 'needs_review';
    if (attempt.status === 'missing') return proof ? 'needs_review' : 'not_recorded';
    if (!isDeepStrictEqual(attempt.row.request_metadata.scope, expected)) return 'needs_review';
    if (!proof) return 'awaiting_confirmation';
    if (!proof.success || attempt.row.provider_reference !== proof.data.provider_reference) return 'needs_review';

    const { eventId, payloadSha256 } = proof.data.response_metadata;
    const event = await withTimeout(Promise.resolve(db.from('provider_webhook_receipts')
      .select('provider,provider_event_id,payload_sha256,signature_verified,status,processed_at')
      .eq('provider', 'stripe').eq('provider_event_id', eventId).eq('payload_sha256', payloadSha256).maybeSingle()),
    TIMEOUT_LIMITS.DATABASE, 'Read signed ordinary test settlement receipt');
    if (event.error) return 'unavailable';
    const signed = webhookRow.safeParse(event.data);
    if (!signed.success || signed.data.provider_event_id !== eventId || signed.data.payload_sha256 !== payloadSha256
      || Date.parse(signed.data.processed_at) < expected.endedAtMs) return 'needs_review';
    return isDeepStrictEqual(ordinaryTestSettlementSettings(), gate) ? 'verified' : 'unavailable';
  } catch {
    return 'unavailable';
  }
}
