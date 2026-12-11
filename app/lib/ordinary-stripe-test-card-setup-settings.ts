import 'server-only';

import { z } from 'zod';
import { APPROVED_CLOUD_SUPABASE_URL } from '@/lib/request-only-staging-profile.mjs';
import { stripeTestPreviewOrigin } from '@/lib/visit-card-setup';

const owner = z.uuid().transform(value => value.toLowerCase());
const stripeAccount = z.string().regex(/^acct_[A-Za-z0-9]{1,120}$/);
const restrictedKey = z.string().regex(/^rk_test_[A-Za-z0-9]+$/);

export function readOrdinaryStripeTestCardSetupSettings(env = process.env) {
  if (env.CALMER_ORDINARY_STRIPE_TEST_CARD_SETUP_ENABLED !== 'true'
    || env.CALMER_ORDINARY_STRIPE_CUSTOMER_LINK_READ_ENABLED !== 'true'
    || env.CALMER_OPERATIONAL_VISIT_BOOKING_ENABLED !== 'true'
    || env.CALMER_OPERATIONAL_VISIT_ACCESS_ENABLED !== 'true'
    || env.CALMER_OPERATIONAL_VISIT_REQUIRE_CARD_SETUP !== 'true'
    || env.CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_ENABLED === 'true'
    || env.VERCEL_ENV !== 'preview' || env.ENV_TARGET !== 'cloud'
    || env.NEXT_PUBLIC_SUPABASE_URL !== APPROVED_CLOUD_SUPABASE_URL
    || env.SKIP_CACHE === 'true' || !env.REDIS_URL
    || env.SKIP_EMAILS !== 'true' || env.OFFLINE_ASSEMBLY_PROOF !== 'false'
    || env.STRIPE_INVOICE_PROVIDER !== 'disabled' || env.TRANSACTIONAL_RESEND_PROVIDER !== 'disabled'
    || env.VISIT_STRIPE_SANDBOX_MODE === 'approved-test') return null;

  const origin = stripeTestPreviewOrigin(env.NEXT_PUBLIC_SITE_URL);
  const host = origin?.slice('https://'.length);
  if (!origin || !host || host === env.VERCEL_PROJECT_PRODUCTION_URL
    || (host !== env.VERCEL_URL && host !== env.VERCEL_BRANCH_URL)) return null;

  const ownerId = owner.safeParse(env.CALMER_REQUEST_PILOT_OWNER_ID);
  const account = stripeAccount.safeParse(env.CALMER_ORDINARY_STRIPE_TEST_CARD_SETUP_ACCOUNT_ID);
  const key = restrictedKey.safeParse(env.CALMER_ORDINARY_STRIPE_TEST_CARD_SETUP_SECRET_KEY);
  return ownerId.success && account.success && key.success
    ? { origin, ownerId: ownerId.data, stripeAccountId: account.data, key: key.data } : null;
}
