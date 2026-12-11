import 'server-only';

import { TIMEOUT_LIMITS, withTimeout } from '@/lib/api-timeout';
import { operationalVisitBookingSettings } from '@/lib/operational-visit-booking';
import { ordinaryStripeCustomerLinkQuery, readOrdinaryStripeCustomerLink } from '@/lib/ordinary-booking-stripe-customer-link';
import { readOrdinaryStripeTestCardSetupSettings } from '@/lib/ordinary-stripe-test-card-setup-settings';
import { getSupabaseAdmin } from '@/lib/supabase';

/**
 * Read a previously verified Stripe customer association from the existing
 * provider-operation ledger. The caller must already have authenticated the
 * customer and selected the account/mode server-side. Never pass browser scope.
 * No provider call, write, fallback account, or unmatched row is authorized.
 */
export async function loadOrdinaryStripeCustomerLink(scope: unknown, lane?: 'ordinary-test-preview'): Promise<{ customerId: string } | null> {
  if (process.env.CALMER_ORDINARY_STRIPE_CUSTOMER_LINK_READ_ENABLED !== 'true'
    || process.env.CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_ENABLED === 'true') return null;
  const preview = lane === 'ordinary-test-preview' ? readOrdinaryStripeTestCardSetupSettings() : null;
  const settings = lane === 'ordinary-test-preview' ? preview : operationalVisitBookingSettings();
  const query = ordinaryStripeCustomerLinkQuery(scope);
  if (!settings || !query || query.scope.userId === settings.ownerId.toLowerCase()
    || (preview && (query.scope.mode !== 'test' || query.scope.stripeAccountId !== preview.stripeAccountId))) return null;

  try {
    const found = await withTimeout(Promise.resolve(getSupabaseAdmin().from('provider_operations')
      .select('provider,operation_type,idempotency_key,status,provider_reference,request_metadata,response_metadata')
      .eq('provider', 'stripe').eq('operation_type', query.operationType).eq('idempotency_key', query.key)
      .maybeSingle()), TIMEOUT_LIMITS.DATABASE, 'Read ordinary Stripe customer association');
    if (found.error || !found.data) return null;
    return readOrdinaryStripeCustomerLink(query.scope, found.data);
  } catch {
    // Unknown, unavailable, or duplicate results must not authorize setup.
    return null;
  }
}
