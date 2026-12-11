import 'server-only';

import { isDeepStrictEqual } from 'node:util';
import Stripe from 'stripe';
import { z } from 'zod';
import { TIMEOUT_LIMITS } from '@/lib/api-timeout';
import { ordinaryBookingCardSetupMetadata } from '@/lib/operational-ordinary-booking-card-evidence';
import { operationalVisitBookingSettings } from '@/lib/operational-visit-booking';
import { loadOrdinaryStripeCustomerLink, lookupOrdinaryStripeCustomerLink } from '@/lib/ordinary-booking-stripe-customer-link-loader';
import { ordinaryStripeCustomerLinkMetadata, prepareOrdinaryStripeCustomerLink } from '@/lib/ordinary-booking-stripe-customer-link';
import { storeOrdinaryStripeCustomerLink } from '@/lib/ordinary-booking-stripe-customer-link-store';
import { claimOrdinaryStripeLiveCustomer } from '@/lib/ordinary-stripe-live-customer-claim';
import { getSupabaseAdmin } from '@/lib/supabase';
import { prepareOrdinaryLiveBookingCardSetup } from '@/lib/ordinary-stripe-live-card-plan';
import { ordinaryLiveCardRecoveryKey, ordinaryLiveSetupKey, planRecoveredOrdinaryLiveCardRecord,
  planStartedOrdinaryLiveCardRecord, planVerifiedOrdinaryLiveCardRecord,
  readOrdinaryLiveCardRecord } from '@/lib/ordinary-stripe-live-card-record';
import { readOrdinarySetupSession } from '@/lib/ordinary-stripe-setup-session';
import { ordinaryLiveCardWitness } from '@/lib/ordinary-booked-live-card';
import { isVerifiedAttachedSetupCard, verifiedSetupMethod } from '@/lib/visit-card-setup';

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
  return { ...settings, key: key.data, accountId: account.data,
    enrollmentEnabled: env.CALMER_ORDINARY_STRIPE_LIVE_CUSTOMER_ENROLLMENT_ENABLED === 'true' };
}

export function ordinaryLiveCardSetupEnabled(origin: string): boolean {
  return configuration()?.origin === origin;
}

function cardScope(binding: unknown) {
  const settings = configuration();
  const tags = ordinaryBookingCardSetupMetadata(binding);
  if (!settings || !tags || tags.visit_customer_account_id.toLowerCase() === settings.ownerId.toLowerCase()) return null;
  const scope = { userId: tags.visit_customer_account_id, stripeAccountId: settings.accountId, mode: 'live' as const };
  const options = { stripeAccount: settings.accountId };
  return { settings, scope, options };
}

function createStripe(key: string) {
  return new Stripe(key, { timeout: TIMEOUT_LIMITS.EXTERNAL_API, maxNetworkRetries: 0 });
}

async function enrollFirstTimeCustomer(target: NonNullable<ReturnType<typeof cardScope>>) {
  const { settings, scope, options } = target;
  if (!settings.enrollmentEnabled || !isDeepStrictEqual(settings, configuration())) return null;
  const metadata = ordinaryStripeCustomerLinkMetadata(scope);
  if (!metadata) return null;
  const db = getSupabaseAdmin();
  const claim = await claimOrdinaryStripeLiveCustomer(db, scope);
  // Another quote or retry may have saved the link while this claim was read.
  const latest = await lookupOrdinaryStripeCustomerLink(scope);
  if (!isDeepStrictEqual(settings, configuration())) return null;
  if (latest.status === 'found') return { customerId: latest.customerId };
  if (latest.status !== 'missing' || claim.status !== 'ready' || Date.now() >= claim.expiresAt) return null;

  const stripe = createStripe(settings.key);
  const created = await stripe.customers.create({ metadata },
    { ...options, idempotencyKey: claim.idempotencyKey });
  if (!prepareOrdinaryStripeCustomerLink(scope, settings.accountId, created?.id, created)
    || !isDeepStrictEqual(settings, configuration())) return null;
  const retrieved = await stripe.customers.retrieve(created.id, options);
  if (!isDeepStrictEqual(settings, configuration())) return null;
  if (await storeOrdinaryStripeCustomerLink(db, scope, settings.accountId, created.id, retrieved) !== 'saved') return null;
  const saved = await loadOrdinaryStripeCustomerLink(scope);
  return saved?.customerId === created.id && isDeepStrictEqual(settings, configuration()) ? saved : null;
}

async function prepare(binding: unknown, attemptEnrollment = false) {
  const target = cardScope(binding);
  if (!target) return null;
  const { settings, scope } = target;
  let customer;
  if (attemptEnrollment && settings.enrollmentEnabled) {
    const association = await lookupOrdinaryStripeCustomerLink(scope);
    customer = association.status === 'found' ? association
      : association.status === 'missing' ? await enrollFirstTimeCustomer(target) : null;
  } else {
    customer = await loadOrdinaryStripeCustomerLink(scope);
  }
  if (!customer || !isDeepStrictEqual(settings, configuration())) return null;
  const plan = prepareOrdinaryLiveBookingCardSetup(binding, { ...scope, customerId: customer.customerId });
  return plan ? { ...target, plan } : null;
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
    const ready = await prepare(binding, context[ordinaryLiveSetupKey] === undefined);
    if (!ready) return null;
    const { settings, scope, plan, options } = ready;
    const stripe = createStripe(settings.key);
    const raw = context[ordinaryLiveSetupKey];
    const previous = readOrdinaryLiveCardRecord(plan, settings.accountId, raw);
    if (raw !== undefined && !previous) return null;
    const session = previous ? await stripe.checkout.sessions.retrieve(previous.sessionId, options)
      : await stripe.checkout.sessions.create(plan.parameters, { ...options, idempotencyKey: plan.idempotencyKey });
    const completed = previous && readOrdinarySetupSession(session, plan, 'live', previous.sessionId);
    let evidence: { session: unknown; intent?: unknown; method?: unknown } = { session };
    if (completed?.status === 'complete' && completed.payment_status === 'no_payment_required' && completed.setup_intent) {
      const intent = await stripe.setupIntents.retrieve(completed.setup_intent, options);
      const methodId = verifiedSetupMethod({ customerId: plan.parameters.customer, expectedIntent: completed.setup_intent,
        mode: 'live', tags: plan.parameters.metadata, exactTags: true }, intent);
      if (methodId) evidence = { session, intent, method: await stripe.paymentMethods.retrieve(methodId, options) };
    }
    const fresh = await loadOrdinaryStripeCustomerLink(scope);
    if (fresh?.customerId !== plan.parameters.customer || !isDeepStrictEqual(configuration(), settings)) return null;
    const now = Date.now();
    const recoveryKey = previous && ordinaryLiveCardRecoveryKey(plan, settings.accountId, context, evidence, now);
    if (!recoveryKey) return planStartedOrdinaryLiveCardRecord(plan, settings.accountId, context, session);
    const replacement = await stripe.checkout.sessions.create(plan.parameters, { ...options, idempotencyKey: recoveryKey });
    const savedCustomer = await loadOrdinaryStripeCustomerLink(scope);
    if (savedCustomer?.customerId !== plan.parameters.customer || !isDeepStrictEqual(configuration(), settings)) return null;
    return planRecoveredOrdinaryLiveCardRecord(plan, settings.accountId, context, evidence, replacement, now);
  } catch { return null; }
}

/** Fresh evidence, exact saved session, and no payment call; the caller still owns persistence. */
async function verifyOrdinaryLiveCardSetup(binding: unknown, context: Context, requirePreviouslyVerified: boolean) {
  if (!ordinaryContext(context) || context[ordinaryLiveSetupKey] === undefined) return null;
  try {
    const ready = await prepare(binding);
    if (!ready) return null;
    const { settings, scope, plan, options } = ready;
    const stripe = createStripe(settings.key);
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
    const nextContext = planVerifiedOrdinaryLiveCardRecord(plan, settings.accountId, context, { session, intent, method }, Date.now());
    const card = ordinaryLiveCardWitness.safeParse({ mode: 'live', stripeAccountId: settings.accountId,
      stripeCustomerId: plan.parameters.customer, paymentMethodId: methodId });
    return nextContext && card.success ? { nextContext, card: card.data } : null;
  } catch { return null; }
}


export async function stageVerifiedOrdinaryLiveCardSetup(binding: unknown, context: Context) {
  return (await verifyOrdinaryLiveCardSetup(binding, context, false))?.nextContext ?? null;
}

/** Server-only witness from the same fresh verification, with no write or money movement. */
export async function ordinaryLiveCardProofForReservation(binding: unknown, context: Context) {
  return (await verifyOrdinaryLiveCardSetup(binding, context, true))?.card ?? null;
}

/** Read only the exact booked live card, never a replacement or test card. */
export async function recheckOrdinaryBookedLiveCard(userId: string, origin: string, witness: unknown) {
  const settings = configuration();
  const card = ordinaryLiveCardWitness.safeParse(witness);
  if (!settings || settings.origin !== origin || !card.success || card.data.stripeAccountId !== settings.accountId
    || process.env.CALMER_ORDINARY_CHECKOUT_CARD_PREFLIGHT_ENABLED !== 'true'
    || !z.uuid().safeParse(userId).success || userId.toLowerCase() === settings.ownerId.toLowerCase()) return false;
  const scope = { userId, stripeAccountId: settings.accountId, mode: 'live' as const };
  try {
    if ((await loadOrdinaryStripeCustomerLink(scope))?.customerId !== card.data.stripeCustomerId
      || !isDeepStrictEqual(settings, configuration())
      || process.env.CALMER_ORDINARY_CHECKOUT_CARD_PREFLIGHT_ENABLED !== 'true') return false;
    const evidence = await createStripe(settings.key).customers.retrievePaymentMethod(
      card.data.stripeCustomerId, card.data.paymentMethodId, { stripeAccount: settings.accountId });
    return (await loadOrdinaryStripeCustomerLink(scope))?.customerId === card.data.stripeCustomerId
      && isDeepStrictEqual(settings, configuration())
      && process.env.CALMER_ORDINARY_CHECKOUT_CARD_PREFLIGHT_ENABLED === 'true'
      && isVerifiedAttachedSetupCard({ customerId: card.data.stripeCustomerId, methodId: card.data.paymentMethodId,
        mode: 'live' }, evidence, Date.now());
  } catch { return false; }
}

/** Recheck an explicitly verified setup at reservation time; never writes, charges or reserves. */
export async function ordinaryLiveCardReadyForReservation(binding: unknown, context: Context) {
  return Boolean(await ordinaryLiveCardProofForReservation(binding, context));
}


/** Safe state for the signed-in quote. Reads only the saved association, never Stripe. */
export async function ordinaryLiveCardQuoteStatus(binding: unknown, context: Context) {
  if (!ordinaryContext(context)) return null;
  try {
    const ready = await prepare(binding);
    if (!ready) {
      const target = cardScope(binding);
      if (!target?.settings.enrollmentEnabled || context[ordinaryLiveSetupKey] !== undefined) return null;
      const association = await lookupOrdinaryStripeCustomerLink(target.scope);
      return association.status === 'missing' && isDeepStrictEqual(target.settings, configuration()) ? 'not_started' : null;
    }
    const raw = context[ordinaryLiveSetupKey];
    const record = readOrdinaryLiveCardRecord(ready.plan, ready.settings.accountId, raw);
    if (raw !== undefined && !record) return null;
    return record?.state ?? 'not_started';
  } catch { return null; }
}
