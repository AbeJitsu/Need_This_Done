import 'server-only';

import { z } from 'zod';

const pinnedIds = z.object({ visitId: z.uuid(), userId: z.uuid(), ownerId: z.uuid() });
// Shared identity only for the pinned, loopback fixture. None of these IDs
// come from a browser, identify a real card, or are persisted.
export const operationalTestCardFixture = {
  customerId: 'cus_LocalFictional1',
  setupSessionId: 'cs_test_LocalFictional1',
  setupIntentId: 'seti_LocalFictional1',
  paymentMethodId: 'pm_LocalFictional1',
  checkoutIntentId: 'pi_LocalFictionalCheckout1',
} as const;

const loopbackHosts = new Set(['localhost', '127.0.0.1', '[::1]']);

export function operationalTestCheckoutLoopbackOrigin(value: string | undefined) {
  try {
    const site = new URL(value ?? '');
    if (!loopbackHosts.has(site.hostname) || !['http:', 'https:'].includes(site.protocol)
      || site.pathname !== '/' || site.username || site.password || site.search || site.hash) return null;
    return site.origin;
  } catch { return null; }
}

export function operationalTestCardBrowserSettings(env = process.env) {
  if (env.CALMER_LOCAL_TEST_CARD_BROWSER_ENABLED !== 'true' || env.ENV_TARGET !== 'local'
    || env.VERCEL_ENV === 'production' || env.NEXT_PUBLIC_SUPABASE_URL !== 'http://127.0.0.1:54321'
    || env.OFFLINE_ASSEMBLY_PROOF !== 'true' || env.STRIPE_INVOICE_PROVIDER !== 'disabled') return null;
  const ids = pinnedIds.safeParse({
    visitId: env.CALMER_LOCAL_TEST_CARD_EVIDENCE_VISIT_ID,
    userId: env.CALMER_LOCAL_TEST_CARD_EVIDENCE_USER_ID,
    ownerId: env.CALMER_REQUEST_PILOT_OWNER_ID,
  });
  if (!ids.success || ids.data.userId === ids.data.ownerId) return null;
  const origin = operationalTestCheckoutLoopbackOrigin(env.NEXT_PUBLIC_SITE_URL);
  return origin ? { origin, ...ids.data } : null;
}
