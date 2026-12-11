import 'server-only';

import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import Stripe from 'stripe';
import { z } from 'zod';
import { TIMEOUT_LIMITS } from '@/lib/api-timeout';
import { ordinaryPaymentStageSchema } from '@/lib/ordinary-visit-payment-stage';

export const ordinaryUnconfirmedStripeKey = 'operationalOrdinaryUnconfirmedStripe';
const retryWindowMs = 20 * 60 * 60 * 1000;
const intentId = z.string().regex(/^pi_[A-Za-z0-9]{1,120}$/);
const link = z.object({ intentId, stageDigest: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
const intent = z.object({
  id: intentId, object: z.literal('payment_intent'), livemode: z.literal(true),
  status: z.literal('requires_confirmation'), amount: z.number().int(),
  amount_received: z.literal(0), amount_capturable: z.literal(0), currency: z.literal('usd'),
  customer: z.string(), payment_method: z.string(), payment_method_types: z.tuple([z.literal('card')]),
  metadata: z.record(z.string(), z.string()),
});
const hash = (value: string) => createHash('sha256').update(value).digest('hex');

function configuration(origin: string) {
  const env = process.env;
  const account = z.string().regex(/^acct_[A-Za-z0-9]{1,120}$/).safeParse(env.CALMER_ORDINARY_STRIPE_LIVE_CARD_ACCOUNT_ID);
  const key = z.string().regex(/^rk_live_[A-Za-z0-9]+$/).safeParse(env.CALMER_ORDINARY_STRIPE_LIVE_INTENT_SECRET_KEY);
  if (!account.success || !key.success || env.CALMER_ORDINARY_UNCONFIRMED_STRIPE_INTENT_ENABLED !== 'true'
    || env.CALMER_ORDINARY_PAYMENT_STAGE_ENABLED !== 'true'
    || env.CALMER_ORDINARY_CHECKOUT_CARD_PREFLIGHT_ENABLED !== 'true'
    || env.CALMER_ORDINARY_STRIPE_LIVE_CARD_ORIGIN !== origin
    || env.ENV_TARGET !== 'cloud' || env.VERCEL_ENV !== 'production' || env.OFFLINE_ASSEMBLY_PROOF !== 'false'
    || env.CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_ENABLED === 'true'
    || env.CALMER_ORDINARY_STRIPE_TEST_CARD_SETUP_ENABLED === 'true') return null;
  return { account: account.data, key: key.data };
}

export function ordinaryUnconfirmedStripeEnabled(origin: string) {
  return Boolean(configuration(origin));
}

/** Only accepts a durably saved stage freshly rechecked by the owned receipt route.
 * No confirm/capture method is called, and no raw provider response leaves this adapter.
 */
export async function prepareOrdinaryUnconfirmedStripe(origin: string, savedStage: unknown, context: Record<string, unknown>) {
  const settings = configuration(origin);
  const parsed = ordinaryPaymentStageSchema.safeParse(savedStage);
  if (!settings || !parsed.success || parsed.data.card.stripeAccountId !== settings.account) return null;
  const { basis, card, stagedAt } = parsed.data;
  const stageDigest = hash(JSON.stringify(parsed.data));
  const metadata = { calmer_purpose: 'ordinary_visit_checkout_v1', calmer_stage_digest: stageDigest };
  const hasLink = Object.prototype.hasOwnProperty.call(context, ordinaryUnconfirmedStripeKey);
  const current = hasLink ? link.safeParse(context[ordinaryUnconfirmedStripeKey]) : null;
  if (current && (!current.success || current.data.stageDigest !== stageDigest)) return null;
  const age = Date.now() - Date.parse(stagedAt);
  if (age < 0 || (!current && age >= retryWindowMs)) return null;

  try {
    const stripe = new Stripe(settings.key, { timeout: TIMEOUT_LIMITS.EXTERNAL_API, maxNetworkRetries: 0 });
    const options = { stripeAccount: settings.account };
    // Stable for this visit/account even when a response is lost. Never use a
    // new key after the bounded retry window closes; reconcile read-only instead.
    const evidence = current && current.success
      ? await stripe.paymentIntents.retrieve(current.data.intentId, options)
      : await stripe.paymentIntents.create({
        amount: basis.totalCents, currency: 'usd', customer: card.stripeCustomerId,
        payment_method: card.paymentMethodId, payment_method_types: ['card'], confirm: false, metadata,
      }, { ...options, idempotencyKey: ['calmer-visit-intent-v1', settings.account, basis.visitId].join(':') });
    const verified = intent.safeParse(evidence);
    if (!isDeepStrictEqual(settings, configuration(origin)) || !verified.success
      || (current?.success && current.data.intentId !== verified.data.id)
      || verified.data.amount !== basis.totalCents || verified.data.customer !== card.stripeCustomerId
      || verified.data.payment_method !== card.paymentMethodId || !isDeepStrictEqual(verified.data.metadata, metadata)) return null;
    return { intentId: verified.data.id, stageDigest, alreadyLinked: hasLink };
  } catch { return null; }
}
