import 'server-only';
import { z } from 'zod';
import { withTimeout, TIMEOUT_LIMITS } from '@/lib/api-timeout';
import { getSupabaseAdmin } from '@/lib/supabase';

export async function readOperationalLifecycleLedger(db: ReturnType<typeof getSupabaseAdmin>, key: string, expectedReceipt?: string) {
  const ledger = await withTimeout(Promise.resolve(db.from('provider_operations')
    .select('idempotency_key,status,provider_reference,request_metadata')
    .eq('provider', 'resend_transactional').eq('operation_type', 'send_email')
    .eq('idempotency_key', key).limit(2)), TIMEOUT_LIMITS.DATABASE, 'Read saved notice delivery outcome');
  if (ledger.error || !ledger.data || (expectedReceipt !== undefined && ledger.data.length !== 1)
    || ledger.data.some(entry => !z.uuid().safeParse(entry.provider_reference).success
      || (expectedReceipt !== undefined && expectedReceipt !== entry.provider_reference))) {
    throw new Error('Notice delivery outcome needs review.');
  }
  return ledger.data;
}
