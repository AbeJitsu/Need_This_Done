import 'server-only';

import { isDeepStrictEqual } from 'node:util';
import Stripe from 'stripe';
import { z } from 'zod';
import { TIMEOUT_LIMITS } from '@/lib/api-timeout';
import { readOrdinaryBookedLiveCard } from '@/lib/ordinary-booked-live-card';
import { ordinaryPaidWitness } from '@/lib/ordinary-live-paid-witness';
import { planOrdinaryFinalPaymentAuthorization } from '@/lib/ordinary-final-payment-authorization';
import { ordinaryVisitPaymentReview } from '@/lib/ordinary-visit-payment-approval';
import { ordinaryUnconfirmedStripeEnabled } from '@/lib/ordinary-visit-unconfirmed-stripe';
import type { ReceiptRow } from '@/lib/operational-visit-receipt';
import { stripeIssuerVerificationResult, type ordinaryFinalPaymentAuthorizationInput } from '@/lib/visit-payment-review';

type Consent = z.infer<typeof ordinaryFinalPaymentAuthorizationInput>;
const intentStatus = z.object({
  id: z.string(), object: z.literal('payment_intent'), livemode: z.literal(true), currency: z.literal('usd'),
  amount: z.number().int().positive(), amount_received: z.number().int().nonnegative(), amount_capturable: z.literal(0),
  confirmation_method: z.literal('automatic'), capture_method: z.enum(['automatic', 'automatic_async']),
  customer: z.string(), payment_method: z.string().nullable(), payment_method_types: z.tuple([z.literal('card')]),
  metadata: z.record(z.string(), z.string()),
  status: z.enum(['requires_confirmation', 'requires_action', 'requires_payment_method', 'processing', 'succeeded', 'canceled']),
});
const unknown = { outcome: 'unverified' } as const;
const maxConsentAgeMs = 20 * 60 * 60 * 1000;

function settings(origin: string) {
  const env = process.env;
  const key = z.string().regex(/^rk_live_[A-Za-z0-9]+$/).safeParse(env.CALMER_ORDINARY_STRIPE_CONFIRM_SECRET_KEY);
  const account = z.string().regex(/^acct_[A-Za-z0-9]{1,120}$/).safeParse(env.CALMER_ORDINARY_STRIPE_LIVE_CARD_ACCOUNT_ID);
  if (!key.success || !account.success || !ordinaryUnconfirmedStripeEnabled(origin)
    || env.CALMER_ORDINARY_FINAL_PAYMENT_AUTHORIZATION_ENABLED !== 'true'
    || env.CALMER_ORDINARY_STRIPE_CONFIRM_ENABLED !== 'true') return null;
  return { key: key.data, account: account.data };
}

export function ordinaryStripeConfirmationEnabled(origin: string) {
  return Boolean(settings(origin));
}

type Expected = { intentId: string; stageDigest: string; totalCents: number; customerId: string; methodId: string };
function verifiedState(raw: unknown, expected: Expected) {
  const found = intentStatus.safeParse(raw);
  if (!found.success) return unknown;
  const value = found.data;
  if (value.id !== expected.intentId || value.amount !== expected.totalCents || value.customer !== expected.customerId
    || !isDeepStrictEqual(value.metadata, { calmer_purpose: 'ordinary_visit_checkout_v1', calmer_stage_digest: expected.stageDigest })) return unknown;
  const failed = value.status === 'requires_payment_method' || value.status === 'canceled';
  if (value.payment_method !== expected.methodId && !(failed && value.payment_method === null)) return unknown;
  if (value.status === 'succeeded') return value.amount_received === expected.totalCents ? { outcome: 'paid' } as const : unknown;
  if (value.amount_received !== 0) return unknown;
  if (value.status === 'requires_confirmation') return { outcome: 'not_confirmed' } as const;
  if (value.status === 'requires_action') return { outcome: 'issuer_verification_required' } as const;
  if (value.status === 'processing') return { outcome: 'processing' } as const;
  return { outcome: value.status === 'canceled' ? 'canceled' : 'not_paid' } as const;
}

function exactScope(row: ReceiptRow, ownerId: string, origin: string, consent: Consent, now: number) {
  const config = settings(origin);
  const authorization = planOrdinaryFinalPaymentAuthorization(row, ownerId, now, consent);
  const review = ordinaryVisitPaymentReview(row, ownerId, now);
  if (!config || !review || authorization?.state !== 'unchanged') return null;
  const card = readOrdinaryBookedLiveCard(row.intake_context, review.terms);
  if (!card || card.stripeAccountId !== config.account) return null;
  return { config, authorization: authorization.record,
    expected: { ...authorization.record, customerId: card.stripeCustomerId, methodId: card.paymentMethodId } };
}

/** Reads only; does not confuse issuer verification, processing, or a partial result with paid. */
export async function readOrdinaryStripeConfirmation(row: ReceiptRow, ownerId: string, origin: string, consent: Consent) {
  const scope = exactScope(row, ownerId, origin, consent, Date.now());
  if (!scope) return unknown;
  try {
    const stripe = new Stripe(scope.config.key, { timeout: TIMEOUT_LIMITS.EXTERNAL_API, maxNetworkRetries: 0 });
    const raw = await stripe.paymentIntents.retrieve(scope.expected.intentId, { stripeAccount: scope.config.account });
    return isDeepStrictEqual(settings(origin), scope.config) ? verifiedState(raw, scope.expected) : unknown;
  } catch { return unknown; }
}

const settledCharge = z.object({
  id: ordinaryPaidWitness.shape.chargeId, object: z.literal('charge'),
  livemode: z.literal(true), payment_intent: ordinaryPaidWitness.shape.intentId,
  customer: z.string(), payment_method: z.string(), currency: z.literal('usd'),
  amount: ordinaryPaidWitness.shape.totalCents, amount_captured: ordinaryPaidWitness.shape.totalCents,
  captured: z.literal(true), paid: z.literal(true), status: z.literal('succeeded'),
  disputed: z.literal(false), refunded: z.literal(false), amount_refunded: z.literal(0),
  created: z.number().int().positive(),
});
export const ordinaryStripePaidWitnessEnabled = (origin: string) =>
  process.env.CALMER_ORDINARY_STRIPE_PAID_WITNESS_ENABLED === 'true' && ordinaryStripeConfirmationEnabled(origin);

/** Independently confirms settled gross amount and the exact successful,
 * unrefunded, undisputed charge. Never relies on the confirmation response. */
export async function readOrdinaryStripePaidWitness(row: ReceiptRow, ownerId: string, origin: string,
  consent: Consent, dispatchedAt: string) {
  if (!ordinaryStripePaidWitnessEnabled(origin)) return null;
  const now = Date.now();
  const scope = exactScope(row, ownerId, origin, consent, now);
  const start = Date.parse(dispatchedAt);
  if (!scope || !Number.isFinite(start) || start < Date.parse(scope.authorization.authorizedAt) || start > now) return null;
  const { config, expected, authorization } = scope;
  try {
    const stripe = new Stripe(config.key, { timeout: TIMEOUT_LIMITS.EXTERNAL_API, maxNetworkRetries: 0 });
    const raw = await stripe.paymentIntents.retrieve(expected.intentId, { expand: ['latest_charge'] }, { stripeAccount: config.account });
    const checkedAt = Date.now();
    const found = settledCharge.safeParse(raw.latest_charge);
    if (!ordinaryStripePaidWitnessEnabled(origin) || !isDeepStrictEqual(exactScope(row, ownerId, origin, consent, checkedAt), scope)
      || verifiedState(raw, expected).outcome !== 'paid' || !found.success) return null;
    const charge = found.data;
    if (charge.payment_intent !== expected.intentId || charge.customer !== expected.customerId || charge.payment_method !== expected.methodId
      || charge.amount !== expected.totalCents || charge.amount_captured !== expected.totalCents
      || charge.created < Math.floor(start / 1000) || charge.created > Math.floor(checkedAt / 1000)) return null;
    const witness = ordinaryPaidWitness.safeParse({
      kind: 'ordinary_live_paid_witness_v1', intentId: expected.intentId, stageDigest: expected.stageDigest,
      stripeAccountId: config.account, chargeId: charge.id, totalCents: expected.totalCents, currency: charge.currency,
      authorizedAt: authorization.authorizedAt, verifiedAt: new Date(checkedAt).toISOString(),
    });
    return witness.success ? witness.data : null;
  } catch { return null; }
}

/** The caller must verify the booked card and atomically claim dispatch on
 * the exact owned receipt in canSubmit before any provider mutation.
 */
export async function submitOrdinaryStripeConfirmation(row: ReceiptRow, ownerId: string, origin: string,
  consent: Consent, canSubmit: () => Promise<boolean>) {
  const scope = exactScope(row, ownerId, origin, consent, Date.now());
  if (!scope) return unknown;
  const { config, authorization, expected } = scope;
  const allowedNow = () => isDeepStrictEqual(settings(origin), config)
    && Date.now() - Date.parse(authorization.authorizedAt) < maxConsentAgeMs
    && Date.now() >= Date.parse(authorization.authorizedAt);
  try {
    const stripe = new Stripe(config.key, { timeout: TIMEOUT_LIMITS.EXTERNAL_API, maxNetworkRetries: 0 });
    const options = { stripeAccount: config.account };
    const current = verifiedState(await stripe.paymentIntents.retrieve(expected.intentId, options), expected);
    if (!isDeepStrictEqual(settings(origin), config) || current.outcome !== 'not_confirmed') return isDeepStrictEqual(settings(origin), config) ? current : unknown;
    if (!allowedNow() || !await canSubmit() || !allowedNow()) return unknown;
    const returnUrl = new URL('/my-visits', origin);
    returnUrl.searchParams.set('receipt', row.id);
    const raw = await stripe.paymentIntents.confirm(expected.intentId,
      { use_stripe_sdk: true, return_url: returnUrl.href },
      { ...options, idempotencyKey: ['calmer-visit-confirm-v1', config.account, expected.intentId].join(':') });
    return isDeepStrictEqual(settings(origin), config) ? verifiedState(raw, expected) : unknown;
  } catch { return unknown; }
}


function customerKey(origin: string) {
  const key = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY;
  return process.env.CALMER_ORDINARY_STRIPE_CUSTOMER_PAYMENT_ENABLED === 'true'
    && key && /^pk_live_[A-Za-z0-9]+$/.test(key) && ordinaryStripeConfirmationEnabled(origin) ? key : null;
}
export function ordinaryStripeCustomerPaymentEnabled(origin: string) {
  return Boolean(customerKey(origin));
}

/** Only the verified customer gets an ephemeral handoff for this exact intent. */
export async function readOrdinaryStripeIssuerHandoff(row: ReceiptRow, ownerId: string, origin: string, consent: Consent) {
  const key = customerKey(origin);
  const scope = exactScope(row, ownerId, origin, consent, Date.now());
  if (!key || !scope) return null;
  try {
    const stripe = new Stripe(scope.config.key, { timeout: TIMEOUT_LIMITS.EXTERNAL_API, maxNetworkRetries: 0 });
    const raw = await stripe.paymentIntents.retrieve(scope.expected.intentId, { stripeAccount: scope.config.account });
    if (!isDeepStrictEqual(settings(origin), scope.config) || customerKey(origin) !== key
      || verifiedState(raw, scope.expected).outcome !== 'issuer_verification_required'
      || raw.next_action?.type !== 'use_stripe_sdk'
      || !raw.client_secret?.startsWith(scope.expected.intentId + '_secret_')) return null;
    const handoff = stripeIssuerVerificationResult.safeParse({ outcome: 'verify_with_bank', revision: consent.revision,
      totalCents: consent.totalCents, account: scope.config.account, publishableKey: key, clientSecret: raw.client_secret });
    return handoff.success ? handoff.data : null;
  } catch { return null; }
}
