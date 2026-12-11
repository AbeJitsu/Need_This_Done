import 'server-only';

import { isDeepStrictEqual } from 'node:util';
import Stripe from 'stripe';
import { z } from 'zod';
import { TIMEOUT_LIMITS } from '@/lib/api-timeout';
import { ordinaryBookingCardSetupMetadata } from '@/lib/operational-ordinary-booking-card-evidence';
import { operationalVisitBookingSettings } from '@/lib/operational-visit-booking';
import { loadOrdinaryStripeCustomerLink } from '@/lib/ordinary-booking-stripe-customer-link-loader';
import { prepareOrdinaryLiveBookingCardSetup } from '@/lib/ordinary-stripe-live-card-plan';
import { ordinaryLiveSetupKey, planStartedOrdinaryLiveCardRecord, planVerifiedOrdinaryLiveCardRecord,
  readOrdinaryLiveCardRecord } from '@/lib/ordinary-stripe-live-card-record';
import { readOrdinarySetupSession } from '@/lib/ordinary-stripe-setup-session';
import { verifiedSetupMethod } from '@/lib/visit-card-setup';

type Context = Record<string, unknown>;

function configuration() {
  const env = process.env;
  const settings = operationalVisitBookingSettings();
  const key = z.string().regex(/^rk_live_[A-Za-z0-9]+$/).safeParse(env.CALMER_ORDINARY_STRIPE_LIVE_CARD_SECRET_KEY);
  const account = z.string().regex(/^acct_[A-Za-z0-9]{1,120}$/).safeParse(env.CALMER_ORDINARY_STRIPE_LIVE_CARD_ACCOUNT_ID);
  if (!settings || !key.success || !account.success
    || env.CALMER_ORDINARY_STRIPE_LIVE_CARD_SETUP_ENABLED !== 'true'
    || env.CALMER_ORDINARY_STRIPE_CUSTOMER_LINK_READ_ENABLED !== 'true'
    || settings.origin !== env.CALMER_ORDINARY_STRIPE_LIVE_CARD_ORIGIN
    || env.CALMER_ORDINARY_STRIPE_TEST_CARD_SETUP_ENABLED === 'true'
    || env.CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_ENABLED === 'true'
    || env.CALMER_OPERATIONAL_VISIT_REQUIRE_CARD_SETUP !== 'true'
    || env.ENV_TARGET !== 'cloud'
    || env.OFFLINE_ASSEMBLY_PROOF !== 'false' || env.VERCEL_ENV !== 'production') return null;
  return { ...settings, key: key.data, accountId: account.data };
}

export function ordinaryLiveCardSetupEnabled(origin: string): boolean {
  return configuration()?.origin === origin;
}

async function prepare(binding: unknown) {
  const settings = configuration();
  const tags = ordinaryBookingCardSetupMetadata(binding);
  if (!settings || !tags || tags.visit_customer_account_id.toLowerCase() === settings.ownerId.toLowerCase()) return null;
  const scope = { userId: tags.visit_customer_account_id, stripeAccountId: settings.accountId, mode: 'live' as const };
  const customer = await loadOrdinaryStripeCustomerLink(scope);
  if (!customer || !isDeepStrictEqual(settings, configuration())) return null;
  const plan = prepareOrdinaryLiveBookingCardSetup(binding, { ...scope, customerId: customer.customerId });
  if (!plan) return null;
  const options = { stripeAccount: settings.accountId };
  return { settings, scope, plan, options };
}

function ordinaryContext(context: Context) {
  return context.operationalHostedCardTestFixture !== true && context.operationalOrdinaryCardTestEligible !== true;
}

/**
 * Intended only for an explicit authenticated start action on the current
 * quote. Caller must compare-and-save the returned context before exposing URL.
 * No payment or reservation is ever created here.
 */
export async function stageOrdinaryLiveCardSetup(binding: unknown, context: Context) {
  if (!ordinaryContext(context)) return null;
  try {
    const ready = await prepare(binding);
    if (!ready) return null;
    const { settings, scope, plan, options } = ready;
    const stripe = new Stripe(settings.key, { timeout: TIMEOUT_LIMITS.EXTERNAL_API, maxNetworkRetries: 0 });
    const raw = context[ordinaryLiveSetupKey];
    const previous = readOrdinaryLiveCardRecord(plan, settings.accountId, raw);
    if ((raw !== undefined && !previous) || previous?.state === 'verified') return null;
    const session = previous ? await stripe.checkout.sessions.retrieve(previous.sessionId, options)
      : await stripe.checkout.sessions.create(plan.parameters, { ...options, idempotencyKey: plan.idempotencyKey });
    const fresh = await loadOrdinaryStripeCustomerLink(scope);
    if (fresh?.customerId !== plan.parameters.customer || !isDeepStrictEqual(configuration(), settings)) return null;
    return planStartedOrdinaryLiveCardRecord(plan, settings.accountId, context, session);
  } catch { return null; }
}

/** Fresh evidence, exact saved session, and no payment call; the caller still owns persistence. */
export async function stageVerifiedOrdinaryLiveCardSetup(binding: unknown, context: Context, requirePreviouslyVerified = false) {
  if (!ordinaryContext(context) || context[ordinaryLiveSetupKey] === undefined) return null;
  try {
    const ready = await prepare(binding);
    if (!ready) return null;
    const { settings, scope, plan, options } = ready;
    const stripe = new Stripe(settings.key, { timeout: TIMEOUT_LIMITS.EXTERNAL_API, maxNetworkRetries: 0 });
    const past = readOrdinaryLiveCardRecord(plan, settings.accountId, context[ordinaryLiveSetupKey]);
    if (!past || (requirePreviouslyVerified && past.state !== 'verified')) return null;
    const session = readOrdinarySetupSession(await stripe.checkout.sessions.retrieve(past.sessionId, options), plan, 'live', past.sessionId);
    if (session?.status !== 'complete' || session.payment_status !== 'no_payment_required' || !session.setup_intent) return null;
    const intent = await stripe.setupIntents.retrieve(session.setup_intent, options);
    const methodId = verifiedSetupMethod({ customerId: plan.parameters.customer, expectedIntent: session.setup_intent,
      mode: 'live', tags: plan.parameters.metadata, exactTags: true }, intent);
    if (!methodId) return null;
    const method = await stripe.paymentMethods.retrieve(methodId, options);
    const fresh = await loadOrdinaryStripeCustomerLink(scope);
    if (fresh?.customerId !== plan.parameters.customer || !isDeepStrictEqual(configuration(), settings)) return null;
    return planVerifiedOrdinaryLiveCardRecord(plan, settings.accountId, context, { session, intent, method }, Date.now());
  } catch { return null; }
}


/** Recheck an explicitly verified setup at reservation time; never writes, charges or reserves. */
export async function ordinaryLiveCardReadyForReservation(binding: unknown, context: Context) {
  return Boolean(await stageVerifiedOrdinaryLiveCardSetup(binding, context, true));
}


/** Safe state for the signed-in quote. Reads only the saved association, never Stripe. */
export async function ordinaryLiveCardQuoteStatus(binding: unknown, context: Context) {
  if (!ordinaryContext(context)) return null;
  try {
    const ready = await prepare(binding);
    if (!ready) return null;
    const raw = context[ordinaryLiveSetupKey];
    const record = readOrdinaryLiveCardRecord(ready.plan, ready.settings.accountId, raw);
    if (raw !== undefined && !record) return null;
    return record?.state ?? 'not_started';
  } catch { return null; }
}
