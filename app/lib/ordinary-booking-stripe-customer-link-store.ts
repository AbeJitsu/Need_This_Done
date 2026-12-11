import 'server-only';

import { TIMEOUT_LIMITS, withTimeout } from '@/lib/api-timeout';
import { prepareOrdinaryStripeCustomerLink, readOrdinaryStripeCustomerLink } from '@/lib/ordinary-booking-stripe-customer-link';
import type { getSupabaseAdmin } from '@/lib/supabase';

const fields = 'provider,operation_type,idempotency_key,status,provider_reference,request_metadata,response_metadata';

type CustomerLinkWrite = 'saved' | 'conflict' | 'unavailable' | 'invalid';

/**
 * Internal storage only. The caller must authenticate the app customer and
 * independently select the Stripe account and expected customer before using
 * evidence retrieved directly from Stripe. No public route invokes this writer.
 */
export async function storeOrdinaryStripeCustomerLink(
  db: ReturnType<typeof getSupabaseAdmin>,
  scope: unknown, trustedAccount: unknown, expectedCustomer: unknown, retrievedCustomer: unknown,
): Promise<CustomerLinkWrite> {
  const row = prepareOrdinaryStripeCustomerLink(scope, trustedAccount, expectedCustomer, retrievedCustomer);
  if (!row) return 'invalid';

  try {
    const result = await withTimeout(Promise.resolve(db.from('provider_operations').insert(row)),
      TIMEOUT_LIMITS.DATABASE, 'Record verified booking customer link');
    // A concurrent insert may have won. Only exact readback counts as success.
    if (result.error && result.error.code !== '23505') return 'unavailable';
    const fresh = await withTimeout(Promise.resolve(db.from('provider_operations').select(fields)
      .eq('provider', row.provider).eq('operation_type', row.operation_type)
      .eq('idempotency_key', row.idempotency_key).maybeSingle()),
    TIMEOUT_LIMITS.DATABASE, 'Read back verified booking customer link');
    if (fresh.error) return 'unavailable';
    if (!fresh.data) return result.error ? 'conflict' : 'unavailable';
    const linked = readOrdinaryStripeCustomerLink(scope, fresh.data);
    return linked?.customerId === row.provider_reference ? 'saved' : 'conflict';
  } catch {
    return 'unavailable';
  }
}
