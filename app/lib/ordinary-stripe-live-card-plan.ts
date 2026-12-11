import 'server-only';

import { createHash } from 'node:crypto';
import { z } from 'zod';
import { ordinaryBookingCardSetupMetadata, verifyOrdinaryBookingCardSetup } from '@/lib/operational-ordinary-booking-card-evidence';
import { readOrdinarySetupSession } from '@/lib/ordinary-stripe-setup-session';
import { visitSandboxCheckoutUrl } from '@/lib/visit-sandbox-checkout-url';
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
  const plan = prepareCanonicalCardSetup({
    visitId: tags.visit_id, customerId: link.data.customerId, siteUrl: env.NEXT_PUBLIC_SITE_URL,
    tags, idempotencyKey,
  }, origin);
  return plan ? { ...plan, accountId: link.data.stripeAccountId } : null;
}


type LivePlan = NonNullable<ReturnType<typeof prepareOrdinaryLiveBookingCardSetup>>;

/** Internal only. Persist the exact quote/session before handing out this temporary URL. */
export function readOpenedOrdinaryLiveCardSetup(plan: LivePlan, trustedSession: unknown, expectedSessionId?: string) {
  const session = readOrdinarySetupSession(trustedSession, plan, 'live', expectedSessionId);
  if (session?.status !== 'open') return null;
  const url = visitSandboxCheckoutUrl(session.url);
  if (!url) return null;
  const path = new URL(url).pathname;
  return path === '/c/pay/' + session.id || path === '/pay/' + session.id
    ? { sessionId: session.id, checkoutUrl: url } : null;
}

/** Requires the saved session ID and separate server retrievals from the same Stripe account. */
export function verifyReturnedOrdinaryLiveCardSetup(plan: LivePlan, savedSessionId: unknown,
  trustedSession: unknown, trustedIntent: unknown, trustedMethod: unknown, nowMs: number) {
  if (typeof savedSessionId !== 'string' || !savedSessionId) return null;
  const session = readOrdinarySetupSession(trustedSession, plan, 'live', savedSessionId);
  if (session?.status !== 'complete' || session.payment_status !== 'no_payment_required' || !session.setup_intent) return null;
  const tags = plan.parameters.metadata;
  return verifyOrdinaryBookingCardSetup({
    visitId: tags.visit_id, userId: tags.visit_customer_account_id, suggestionId: tags.visit_proposal_id,
    revision: Number(tags.visit_approval_revision), customerId: session.customer, intentId: session.setup_intent, mode: 'live',
  }, trustedIntent, trustedMethod, nowMs);
}
