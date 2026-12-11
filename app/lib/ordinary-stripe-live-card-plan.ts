import 'server-only';

import { createHash } from 'node:crypto';
import { z } from 'zod';
import { ordinaryBookingCardSetupMetadata } from '@/lib/operational-ordinary-booking-card-evidence';
import { prepareCanonicalCardSetup } from '@/lib/visit-card-setup';

const verifiedLink = z.object({
  userId: z.uuid(), stripeAccountId: z.string().regex(/^acct_[A-Za-z0-9]{1,120}$/),
  customerId: z.string().regex(/^cus_[A-Za-z0-9]{1,120}$/), mode: z.literal('live'),
}).strict();

/**
 * Plan only. The caller must supply the authenticated, server-loaded quote and
 * account-scoped verified link. No route invokes this plan and it never opens a
 * Stripe session, authorizes a payment or reserves a visit.
 */
export function prepareOrdinaryLiveBookingCardSetup(binding: unknown, trustedLink: unknown, env = process.env) {
  const origin = env.CALMER_ORDINARY_STRIPE_LIVE_CARD_ORIGIN;
  if (env.CALMER_ORDINARY_STRIPE_LIVE_CARD_SETUP_ENABLED !== 'true'
    || env.CALMER_OPERATIONAL_VISIT_REQUIRE_CARD_SETUP !== 'true'
    || env.CALMER_OPERATIONAL_VISIT_BOOKING_ENABLED !== 'true'
    || env.CALMER_ORDINARY_STRIPE_TEST_CARD_SETUP_ENABLED === 'true'
    || env.CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_ENABLED === 'true'
    || env.OFFLINE_ASSEMBLY_PROOF !== 'false'
    || env.ENV_TARGET !== 'cloud' || env.VERCEL_ENV !== 'production'
    || !origin || origin !== env.NEXT_PUBLIC_SITE_URL) return null;

  const accountId = env.CALMER_ORDINARY_STRIPE_LIVE_CARD_ACCOUNT_ID;
  const owner = z.uuid().safeParse(env.CALMER_REQUEST_PILOT_OWNER_ID);
  const link = verifiedLink.safeParse(trustedLink);
  const tags = ordinaryBookingCardSetupMetadata(binding);
  if (!owner.success || !link.success || !tags || link.data.stripeAccountId !== accountId
    || link.data.userId !== tags.visit_customer_account_id
    || owner.data.toLowerCase() === link.data.userId.toLowerCase()) return null;

  const idempotencyKey = 'ordinary-live-setup:' + createHash('sha256').update(JSON.stringify([
    origin, link.data.stripeAccountId, tags.visit_id, tags.visit_customer_account_id,
    tags.visit_proposal_id, tags.visit_approval_revision, link.data.customerId,
  ])).digest('hex');
  return prepareCanonicalCardSetup({
    visitId: tags.visit_id, customerId: link.data.customerId, siteUrl: env.NEXT_PUBLIC_SITE_URL,
    tags, idempotencyKey,
  }, origin);
}
