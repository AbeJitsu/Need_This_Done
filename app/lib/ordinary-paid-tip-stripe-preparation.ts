import 'server-only';

import { isDeepStrictEqual } from 'node:util';
import Stripe from 'stripe';
import { z } from 'zod';
import { TIMEOUT_LIMITS } from '@/lib/api-timeout';
import { ordinaryLiveHoldCaptureEnabled, ordinaryLiveHoldPaidWitnessKey, readOrdinaryStripeLiveBookingHoldCaptureWitness } from '@/lib/ordinary-stripe-live-booking-hold';
import { ordinaryPaidTipAuthorizationInput, planOrdinaryPaidTipPreparation, readSavedOrdinaryPaidTipPreparation, readOrdinaryTipPaidBase } from '@/lib/ordinary-paid-tip-authorization';
import { ordinaryStripeCustomerPaymentEnabled, ordinaryStripePaidWitnessEnabled, readOrdinaryStripePaidWitness } from '@/lib/ordinary-stripe-confirm-payment';
import { recheckOrdinaryBookedLiveCard } from '@/lib/ordinary-stripe-live-card-adapter';
import { ordinaryUnconfirmedStripeEnabled } from '@/lib/ordinary-visit-unconfirmed-stripe';
import { stripeOrdinaryTipIssuerVerificationResult } from '@/lib/visit-payment-review';
import { visitReceiptPath } from '@/lib/visit-receipt-link';
import type { ReceiptRow } from '@/lib/operational-visit-receipt';

const intentId = z.string().regex(/^pi_[A-Za-z0-9]{1,120}$/);
const preparedLink = z.object({ intentId, operationKey: z.string() }).strict();
const preparedIntent = z.object({
  id: intentId, object: z.literal('payment_intent'), livemode: z.literal(true),
  status: z.literal('requires_confirmation'), confirmation_method: z.literal('automatic'),
  capture_method: z.literal('automatic'), amount: z.number().int().positive(),
  amount_received: z.literal(0), amount_capturable: z.literal(0), currency: z.literal('usd'),
  customer: z.string(), payment_method: z.string(), payment_method_types: z.tuple([z.literal('card')]),
  latest_charge: z.null(), metadata: z.record(z.string(), z.string()),
});
const recent = 60_000;

const usesHold = (row?: ReceiptRow) => Boolean(row
  && Object.prototype.hasOwnProperty.call(row.intake_context, ordinaryLiveHoldPaidWitnessKey));

function settings(origin: string, row?: ReceiptRow) {
  const account = z.string().regex(/^acct_[A-Za-z0-9]{1,120}$/).safeParse(process.env.CALMER_ORDINARY_STRIPE_LIVE_CARD_ACCOUNT_ID);
  const key = z.string().regex(/^rk_live_[A-Za-z0-9]+$/).safeParse(process.env.CALMER_ORDINARY_STRIPE_LIVE_INTENT_SECRET_KEY);
  return process.env.CALMER_ORDINARY_PAID_TIP_PREPARATION_ENABLED === 'true'
    && (usesHold(row)
      ? ordinaryLiveHoldCaptureEnabled(origin)
      : ordinaryUnconfirmedStripeEnabled(origin) && ordinaryStripePaidWitnessEnabled(origin))
    && account.success && key.success ? { account: account.data, key: key.data } : null;
}

export const ordinaryPaidTipPreparationEnabled = (origin: string, row?: ReceiptRow) => Boolean(settings(origin, row));
type Scope = NonNullable<ReturnType<typeof readOrdinaryTipPaidBase>>;
type Claim = NonNullable<ReturnType<typeof readSavedOrdinaryPaidTipPreparation>>;

async function exactBase(scope: Scope, origin: string, ownerId: string) {
    if (scope.lane === 'hold') {
      const fresh = await readOrdinaryStripeLiveBookingHoldCaptureWitness(scope.row, ownerId, origin, scope.requested);
      if (!fresh) return false;
      const { verifiedAtMs, ...identity } = fresh;
      const { verifiedAtMs: savedAt, ...expected } = scope.witness;
      return isDeepStrictEqual(identity, expected) && verifiedAtMs >= savedAt && verifiedAtMs <= Date.now();
    }
    const fresh = await readOrdinaryStripePaidWitness(scope.row, ownerId, origin, scope.consent, scope.startedAt);
    if (!fresh) return false;
    const { verifiedAt, ...identity } = fresh;
    const { verifiedAt: savedAt, ...expected } = scope.witness;
    return isDeepStrictEqual(identity, expected) && Date.parse(verifiedAt) >= Date.parse(savedAt)
      && Date.parse(verifiedAt) <= Date.now();
}

function matchesIntent(raw: unknown, ref: string, scope: Scope, claim: Claim) {
  const parsed = preparedIntent.safeParse(raw);
  const { card } = scope;
  return parsed.success && parsed.data.id === ref && ref !== scope.witness.intentId
    && parsed.data.amount === claim.tipCents && parsed.data.customer === card.stripeCustomerId
    && parsed.data.payment_method === card.paymentMethodId
    && isDeepStrictEqual(parsed.data.metadata, tipMetadata(claim));
}

const tipMetadata = (claim: Claim) => ({
  calmer_purpose: 'ordinary_visit_labor_tip_v1', calmer_tip_operation: claim.operationKey,
});

/** Creates only an unconfirmed non-capturable tip intent after a verified
 * exact CAS. Lost replies never trigger another create from this adapter. */
export async function prepareOrdinaryPaidTip(row: ReceiptRow, ownerId: string, origin: string,
  commitClaim: (next: Record<string, unknown>) => Promise<ReceiptRow | null>, stillAllowed: () => boolean) {
  const config = settings(origin, row);
  if (!config || !stillAllowed()) return null;
  const began = Date.now();
  const scope = readOrdinaryTipPaidBase(row, ownerId, began, origin);
  const plan = planOrdinaryPaidTipPreparation(row, ownerId, began, origin);
  if (!scope || plan?.state !== 'new' || scope.card.stripeAccountId !== config.account) return null;
  const unchanged = () => Date.now() - began < recent && stillAllowed() && isDeepStrictEqual(settings(origin, row), config);
  try {
    if (!await exactBase(scope, origin, ownerId) || !unchanged()
      || !await recheckOrdinaryBookedLiveCard(row.user_id, origin, scope.card) || !unchanged()) return null;
    const committed = await commitClaim(plan.next);
    if (!committed || !unchanged()) return null;
    const { updated_at: _oldTime, intake_context: _old, ...expectedRow } = row;
    const { updated_at: _newTime, intake_context, ...writtenRow } = committed;
    if (!isDeepStrictEqual(writtenRow, expectedRow) || !isDeepStrictEqual(intake_context, plan.next)
      || !isDeepStrictEqual(readSavedOrdinaryPaidTipPreparation(committed, ownerId, Date.now(), origin), plan.claim)) return null;
    const stripe = new Stripe(config.key, { timeout: TIMEOUT_LIMITS.EXTERNAL_API, maxNetworkRetries: 0 });
    const options = { stripeAccount: config.account };
    const created = await stripe.paymentIntents.create({
      amount: plan.claim.tipCents, currency: 'usd', customer: scope.card.stripeCustomerId, payment_method: scope.card.paymentMethodId,
      payment_method_types: ['card'], confirm: false, confirmation_method: 'automatic', capture_method: 'automatic',
      metadata: tipMetadata(plan.claim),
    }, { ...options, idempotencyKey: plan.claim.operationKey });
    if (!unchanged() || created.livemode !== true || !intentId.safeParse(created.id).success
      || created.id === scope.witness.intentId) return null;
    const readback = await stripe.paymentIntents.retrieve(created.id, options);
    return unchanged() && matchesIntent(readback, created.id, scope, plan.claim)
      ? { intentId: created.id, operationKey: plan.claim.operationKey } : null;
  } catch { return null; }
}

/** Read-only verification of a previously linked unconfirmed tip intent.
 * Never exposes raw Stripe responses or marks the tip paid. */
export async function readOrdinaryPreparedTip(row: ReceiptRow, ownerId: string, origin: string, link: unknown) {
  const config = settings(origin, row);
  const parsed = preparedLink.safeParse(link);
  if (!config || !parsed.success) return null;
  const now = Date.now();
  const scope = readOrdinaryTipPaidBase(row, ownerId, now, origin);
  const claim = readSavedOrdinaryPaidTipPreparation(row, ownerId, now, origin);
  if (!scope || !claim || claim.operationKey !== parsed.data.operationKey
    || parsed.data.intentId === scope.witness.intentId || scope.card.stripeAccountId !== config.account) return null;
  try {
    if (!await exactBase(scope, origin, ownerId) || !isDeepStrictEqual(settings(origin, row), config)) return null;
    const stripe = new Stripe(config.key, { timeout: TIMEOUT_LIMITS.EXTERNAL_API, maxNetworkRetries: 0 });
    const raw = await stripe.paymentIntents.retrieve(parsed.data.intentId, { stripeAccount: config.account });
    return isDeepStrictEqual(settings(origin, row), config) && matchesIntent(raw, parsed.data.intentId, scope, claim)
      ? parsed.data : null;
  } catch { return null; }
}

export const ordinaryPaidTipConfirmationInput = ordinaryPaidTipAuthorizationInput.omit({ authorizeExactTip: true })
  .extend({ confirmExactTip: z.literal(true) }).strict();
export const ordinaryPaidTipExecutionDispatchKey = 'operationalOrdinaryPaidTipExecutionDispatch';
const executionMarker = ordinaryPaidTipConfirmationInput.omit({ confirmExactTip: true }).extend({
  kind: z.literal('ordinary_live_paid_tip_execution_v1'), intentId,
  operationKey: z.string().regex(/^calmer:live:visit-tip:v1:[a-f0-9]{64}:confirm$/),
  startedAt: z.iso.datetime(),
}).strict();
const confirmKey = (claim: Claim) => claim.operationKey.replace(/:prepare$/, ':confirm');
const successfulTipCharge = z.object({
  id: z.string().regex(/^ch_[A-Za-z0-9]{1,120}$/), object: z.literal('charge'), livemode: z.literal(true),
  payment_intent: intentId, customer: z.string(), payment_method: z.string(),
  amount: z.number().int().positive(), amount_captured: z.number().int().positive(), currency: z.literal('usd'),
  status: z.literal('succeeded'), paid: z.literal(true), captured: z.literal(true), refunded: z.literal(false),
  disputed: z.literal(false), amount_refunded: z.literal(0), created: z.number().int().nonnegative(),
});
const settledIntent = preparedIntent.extend({
  status: z.literal('succeeded'), amount_received: z.number().int().positive(), latest_charge: successfulTipCharge,
});

export const ordinaryPaidTipExecutionEnabled = (origin: string, row?: ReceiptRow) =>
  process.env.CALMER_ORDINARY_PAID_TIP_EXECUTION_ENABLED === 'true' && ordinaryPaidTipPreparationEnabled(origin, row);
function issuerKey(origin: string, row?: ReceiptRow) {
  const key = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY;
  return process.env.CALMER_ORDINARY_PAID_TIP_ISSUER_ENABLED === 'true'
    && ordinaryPaidTipExecutionEnabled(origin, row)
    && (usesHold(row) ? process.env.CALMER_ORDINARY_STRIPE_CUSTOMER_PAYMENT_ENABLED === 'true'
      : ordinaryStripeCustomerPaymentEnabled(origin))
    && key && /^pk_live_[A-Za-z0-9]+$/.test(key) ? key : null;
}
export const ordinaryPaidTipIssuerEnabled = (origin: string, row?: ReceiptRow) => Boolean(issuerKey(origin, row));

function exactExecution(row: ReceiptRow, link: z.infer<typeof preparedLink>, claim: Claim, now: number) {
  const marker = executionMarker.safeParse(row.intake_context[ordinaryPaidTipExecutionDispatchKey]);
  if (!marker.success) return null;
  const value = marker.data;
  return value.intentId === link.intentId && value.operationKey === confirmKey(claim)
    && value.percent === claim.percent && value.tipCents === claim.tipCents && value.paymentRevision === claim.paymentRevision
    && Date.parse(value.startedAt) >= Date.parse(claim.dispatchedAt) && Date.parse(value.startedAt) <= now ? value : null;
}

/** Independently verify only the exact separately dispatched tip. A provider
 * confirmation response or a saved dispatch never claims that money was paid. */
export async function readSettledOrdinaryPaidTip(row: ReceiptRow, ownerId: string, origin: string, link: unknown) {
  const config = settings(origin, row);
  const parsed = preparedLink.safeParse(link);
  if (!config || !parsed.success || !ordinaryPaidTipExecutionEnabled(origin, row)) return null;
  const now = Date.now();
  const scope = readOrdinaryTipPaidBase(row, ownerId, now, origin);
  const claim = readSavedOrdinaryPaidTipPreparation(row, ownerId, now, origin);
  if (!scope || !claim || claim.operationKey !== parsed.data.operationKey
    || parsed.data.intentId === scope.witness.intentId || scope.card.stripeAccountId !== config.account) return null;
  const execution = exactExecution(row, parsed.data, claim, now);
  if (!execution) return null;
  const fresh = () => ordinaryPaidTipExecutionEnabled(origin, row) && isDeepStrictEqual(settings(origin, row), config);
  try {
    if (!await exactBase(scope, origin, ownerId) || !fresh()) return null;
    const stripe = new Stripe(config.key, { timeout: TIMEOUT_LIMITS.EXTERNAL_API, maxNetworkRetries: 0 });
    const result = settledIntent.safeParse(await stripe.paymentIntents.retrieve(parsed.data.intentId,
      { expand: ['latest_charge'] }, { stripeAccount: config.account }));
    if (!fresh() || !result.success) return null;
    const tip = result.data;
    const charge = tip.latest_charge;
    if (tip.id !== parsed.data.intentId || tip.amount !== claim.tipCents || tip.amount_received !== claim.tipCents
      || tip.customer !== scope.card.stripeCustomerId || tip.payment_method !== scope.card.paymentMethodId
      || !isDeepStrictEqual(tip.metadata, tipMetadata(claim)) || charge.payment_intent !== tip.id
      || charge.id === scope.witness.chargeId || charge.customer !== tip.customer || charge.payment_method !== tip.payment_method
      || charge.amount !== claim.tipCents || charge.amount_captured !== claim.tipCents
      || charge.created < Math.floor(Date.parse(execution.startedAt) / 1000) || charge.created > Math.floor(Date.now() / 1000)) return null;
    return { tipCents: claim.tipCents, status: 'paid' } as const;
  } catch { return null; }
}

/** Consume one immutable, customer-authorized execution claim. The caller
 * authenticates and atomically writes the exact owned row before any confirm.
 * A timeout after the write is always read-only recovery, never another confirm. */
export async function executeOrdinaryPaidTip(row: ReceiptRow, ownerId: string, origin: string, link: unknown, confirmation: unknown,
  commitClaim: (next: Record<string, unknown>) => Promise<ReceiptRow | null>, stillAllowed: () => boolean) {
  const config = settings(origin, row);
  const parsed = preparedLink.safeParse(link);
  const requested = ordinaryPaidTipConfirmationInput.safeParse(confirmation);
  if (!config || !parsed.success || !requested.success || !ordinaryPaidTipExecutionEnabled(origin, row) || !stillAllowed()
    || Object.prototype.hasOwnProperty.call(row.intake_context, ordinaryPaidTipExecutionDispatchKey)) return null;
  const began = Date.now();
  const scope = readOrdinaryTipPaidBase(row, ownerId, began, origin);
  const claim = readSavedOrdinaryPaidTipPreparation(row, ownerId, began, origin);
  if (!scope || !claim || claim.operationKey !== parsed.data.operationKey || scope.card.stripeAccountId !== config.account
    || requested.data.tipCents !== claim.tipCents || requested.data.percent !== claim.percent
    || requested.data.paymentRevision !== claim.paymentRevision) return null;
  const fresh = () => Date.now() - began < recent && stillAllowed()
    && ordinaryPaidTipExecutionEnabled(origin, row) && isDeepStrictEqual(settings(origin, row), config);
  try {
    // The verifier read of the exact intent also freshly checks the paid base.
    if (!await readOrdinaryPreparedTip(row, ownerId, origin, parsed.data) || !fresh()
      || !await recheckOrdinaryBookedLiveCard(row.user_id, origin, scope.card) || !fresh()) return null;
    const marker = executionMarker.parse({ kind: 'ordinary_live_paid_tip_execution_v1',
      intentId: parsed.data.intentId, operationKey: confirmKey(claim), percent: claim.percent,
      tipCents: claim.tipCents, paymentRevision: claim.paymentRevision, startedAt: new Date().toISOString() });
    const next = { ...row.intake_context, [ordinaryPaidTipExecutionDispatchKey]: marker };
    const committed = await commitClaim(next);
    if (!committed || !fresh()) return null;
    const { updated_at: _oldTime, intake_context: _old, ...expected } = row;
    const { updated_at: _newTime, intake_context, ...actual } = committed;
    if (!isDeepStrictEqual(actual, expected) || !isDeepStrictEqual(intake_context, next)
      || !isDeepStrictEqual(readSavedOrdinaryPaidTipPreparation(committed, ownerId, Date.now(), origin), claim)
      || !isDeepStrictEqual(exactExecution(committed, parsed.data, claim, Date.now()), marker)) return null;
    const stripe = new Stripe(config.key, { timeout: TIMEOUT_LIMITS.EXTERNAL_API, maxNetworkRetries: 0 });
    const path = visitReceiptPath(scope.basis.visitId);
    await stripe.paymentIntents.confirm(marker.intentId, issuerKey(origin, row) && path
      ? { use_stripe_sdk: true, return_url: new URL(path, origin).href }
      : { error_on_requires_action: true }, { stripeAccount: config.account, idempotencyKey: marker.operationKey });
    return fresh() ? readSettledOrdinaryPaidTip(committed, ownerId, origin, parsed.data) : null;
  } catch { return null; }
}

const pendingOrdinaryTipChallenge = preparedIntent.extend({
  status: z.literal('requires_action'), next_action: z.object({ type: z.literal('use_stripe_sdk') }),
  client_secret: z.string(),
});

/** Explicit authenticated customer receipt action only. No provider write or payment
 * proof; Stripe.js may continue the previously dispatched exact charge. */
export async function readOrdinaryPaidTipIssuerHandoff(row: ReceiptRow, ownerId: string, origin: string,
  savedLink: unknown, explicitConfirmation: unknown) {
  const config = settings(origin, row);
  const key = issuerKey(origin, row);
  const link = preparedLink.safeParse(savedLink);
  const request = ordinaryPaidTipConfirmationInput.safeParse(explicitConfirmation);
  if (!config || !key || !link.success || !request.success) return null;
  const now = Date.now();
  const scope = readOrdinaryTipPaidBase(row, ownerId, now, origin);
  const claim = readSavedOrdinaryPaidTipPreparation(row, ownerId, now, origin);
  if (!scope || !claim || claim.operationKey !== link.data.operationKey
    || link.data.intentId === scope.witness.intentId || scope.card.stripeAccountId !== config.account
    || request.data.percent !== claim.percent || request.data.tipCents !== claim.tipCents
    || request.data.paymentRevision !== claim.paymentRevision || !exactExecution(row, link.data, claim, now)) return null;
  const fresh = () => issuerKey(origin, row) === key && isDeepStrictEqual(settings(origin, row), config);
  try {
    if (!await exactBase(scope, origin, ownerId) || !fresh()
      || !await recheckOrdinaryBookedLiveCard(row.user_id, origin, scope.card) || !fresh()) return null;
    const stripe = new Stripe(config.key, { timeout: TIMEOUT_LIMITS.EXTERNAL_API, maxNetworkRetries: 0 });
    const pending = pendingOrdinaryTipChallenge.safeParse(await stripe.paymentIntents.retrieve(link.data.intentId,
      { stripeAccount: config.account }));
    if (!fresh() || !pending.success) return null;
    const tip = pending.data;
    if (tip.id !== link.data.intentId || tip.amount !== claim.tipCents || tip.customer !== scope.card.stripeCustomerId
      || tip.payment_method !== scope.card.paymentMethodId || !isDeepStrictEqual(tip.metadata, tipMetadata(claim))
      || !tip.client_secret.startsWith(tip.id + '_secret_')) return null;
    const handoff = stripeOrdinaryTipIssuerVerificationResult.safeParse({ outcome: 'verify_tip_with_bank',
      revision: claim.paymentRevision, totalCents: scope.witness.totalCents, tipCents: claim.tipCents,
      account: config.account, publishableKey: key, clientSecret: tip.client_secret });
    return handoff.success ? handoff.data : null;
  } catch { return null; }
}

export const ordinaryPaidTipPreparedLinkKey = 'operationalOrdinaryPaidTipPreparedLink';
const recoveryCandidate = z.object({ id: intentId, created: z.number().int().nonnegative(),
  metadata: z.object({ calmer_tip_operation: z.string() }) });
const recoveryLimit = 20;
const recoveryResults = z.object({
  object: z.literal('list'), has_more: z.literal(false), data: z.array(z.unknown()).max(recoveryLimit),
});

/** Recover an unlinked exact intent once with list/retrieve only, not create.
 * An incomplete or ambiguous list leaves the existing claim for review. */
export async function recoverOrdinaryPreparedTip(row: ReceiptRow, ownerId: string, origin: string) {
  const config = settings(origin, row);
  if (!config || Object.prototype.hasOwnProperty.call(row.intake_context, ordinaryPaidTipPreparedLinkKey)
    || Object.prototype.hasOwnProperty.call(row.intake_context, ordinaryPaidTipExecutionDispatchKey)) return null;
  const now = Date.now();
  const scope = readOrdinaryTipPaidBase(row, ownerId, now, origin);
  const claim = readSavedOrdinaryPaidTipPreparation(row, ownerId, now, origin);
  if (!scope || !claim || scope.card.stripeAccountId !== config.account) return null;
  const dispatchedAt = Date.parse(claim.dispatchedAt);
  const created = { gte: Math.floor(dispatchedAt / 1000), lte: Math.floor((dispatchedAt + recent) / 1000) };
  const fresh = () => isDeepStrictEqual(settings(origin, row), config);
  try {
    if (!await exactBase(scope, origin, ownerId) || !fresh()
      || !await recheckOrdinaryBookedLiveCard(row.user_id, origin, scope.card) || !fresh()) return null;
    const stripe = new Stripe(config.key, { timeout: TIMEOUT_LIMITS.EXTERNAL_API, maxNetworkRetries: 0 });
    const options = { stripeAccount: config.account };
    const list = recoveryResults.safeParse(await stripe.paymentIntents.list({ customer: scope.card.stripeCustomerId,
      created, limit: recoveryLimit }, options));
    if (!fresh() || !list.success) return null;
    const tag = z.object({ metadata: z.object({ calmer_tip_operation: z.literal(claim.operationKey) }) });
    const matches = list.data.data.filter(item => tag.safeParse(item).success);
    const selected = matches.length === 1 ? recoveryCandidate.safeParse(matches[0]) : null;
    if (!selected?.success || selected.data.created < created.gte || selected.data.created > created.lte
      || selected.data.id === scope.witness.intentId) return null;
    const raw = await stripe.paymentIntents.retrieve(selected.data.id, options);
    return fresh() && raw.created === selected.data.created && matchesIntent(raw, selected.data.id, scope, claim)
      ? { intentId: selected.data.id, operationKey: claim.operationKey } : null;
  } catch { return null; }
}
