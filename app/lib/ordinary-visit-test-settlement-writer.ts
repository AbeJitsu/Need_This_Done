import 'server-only';

import { isDeepStrictEqual } from 'node:util';
import { TIMEOUT_LIMITS, withTimeout } from '@/lib/api-timeout';
import { ordinaryTestSettlementSettings } from '@/lib/ordinary-visit-test-settlement-status';
import { planOrdinaryTestSettlement } from '@/lib/ordinary-visit-test-settlement-event';
import { getSupabaseAdmin } from '@/lib/supabase';

const operationColumns = 'provider,operation_type,idempotency_key,status,provider_reference,request_metadata,response_metadata';
const receiptColumns = 'provider,provider_event_id,payload_sha256,signature_verified,status,processed_at';

export function ordinaryTestSettlementWriteSettings() {
  const secret = process.env.CALMER_ORDINARY_TEST_SETTLEMENT_WEBHOOK_SECRET;
  if (process.env.CALMER_ORDINARY_TEST_SETTLEMENT_WRITE_ENABLED !== 'true' || !secret) return null;
  const gate = ordinaryTestSettlementSettings();
  return gate ? { ...gate, secret } : null;
}

type Outcome = 'recorded' | 'rejected' | 'conflict' | 'unavailable';

/**
 * From trusted server scope and attempt only.
 * The existing unique keys serialize competing writes. Nothing replaces an operation
 * or a webhook digest. The receipt only becomes visible after both records match.
 */
export async function recordOrdinaryTestSettlement(input: {
  rawBody: Buffer; signature: string; scope: unknown; savedAttempt: unknown;
}): Promise<Outcome> {
  const gate = ordinaryTestSettlementWriteSettings();
  if (!gate) return 'unavailable';
  const plan = planOrdinaryTestSettlement({
    ...input, accountId: gate.accountId, signingSecret: gate.secret,
  });
  if (!plan || plan.operation.request_metadata.scope.userId.toLowerCase() === gate.ownerId.toLowerCase()) return 'rejected';

  const { operation, verifiedReceiptIdentity: identity } = plan;
  const endedAtMs = operation.request_metadata.scope.endedAtMs;
  const processed = (row: { status: string; processed_at: string | null }) =>
    row.status === 'processed' && row.processed_at !== null && Date.parse(row.processed_at) >= endedAtMs;
  const matchesIdentity = (row: Record<string, unknown>) => Object.entries(identity).every(([key, value]) => row[key] === value);
  try {
    const db = getSupabaseAdmin();
    const run = <T>(query: PromiseLike<T>) =>
      withTimeout(Promise.resolve(query), TIMEOUT_LIMITS.DATABASE, 'Record ordinary test settlement evidence');
    const readReceipt = () => run(db.from('provider_webhook_receipts').select(receiptColumns)
      .eq('provider', identity.provider).eq('provider_event_id', identity.provider_event_id).maybeSingle());

    const announced = await run(db.from('provider_webhook_receipts')
      .upsert(identity, { onConflict: 'provider,provider_event_id', ignoreDuplicates: true }));
    if (announced.error) return 'unavailable';
    const saved = await readReceipt();
    if (saved.error || !saved.data) return 'unavailable';
    if (!matchesIdentity(saved.data) || !(processed(saved.data)
      || (['received', 'failed_retryable'].includes(saved.data.status) && saved.data.processed_at === null))) return 'conflict';

    if (!isDeepStrictEqual(ordinaryTestSettlementWriteSettings(), gate)) return 'unavailable';
    const added = await run(db.from('provider_operations')
      .upsert(operation, { onConflict: 'provider,idempotency_key', ignoreDuplicates: true }));
    if (added.error) return 'unavailable';
    const stored = await run(db.from('provider_operations').select(operationColumns)
      .eq('provider', operation.provider).eq('idempotency_key', operation.idempotency_key).maybeSingle());
    if (stored.error || !stored.data) return 'unavailable';
    if (!isDeepStrictEqual(stored.data, operation)) return 'conflict';

    if (!isDeepStrictEqual(ordinaryTestSettlementWriteSettings(), gate)) return 'unavailable';
    if (processed(saved.data)) return 'recorded';
    const now = new Date();
    if (now.getTime() < endedAtMs) return 'conflict';
    const completed = await run(db.from('provider_webhook_receipts')
      .update({ status: 'processed', processed_at: now.toISOString(), failure_reason: null })
      .eq('provider', identity.provider).eq('provider_event_id', identity.provider_event_id)
      .eq('payload_sha256', identity.payload_sha256).eq('signature_verified', true)
      .in('status', ['received', 'failed_retryable']).is('processed_at', null));
    if (completed.error) return 'unavailable';
    const readback = await readReceipt();
    if (readback.error || !readback.data) return 'unavailable';
    if (!matchesIdentity(readback.data) || !processed(readback.data)) return 'conflict';
    return isDeepStrictEqual(ordinaryTestSettlementWriteSettings(), gate) ? 'recorded' : 'unavailable';
  } catch {
    return 'unavailable';
  }
}
