import 'server-only';

import { isDeepStrictEqual } from 'node:util';
import Stripe from 'stripe';
import { z } from 'zod';
import { TIMEOUT_LIMITS } from '@/lib/api-timeout';
import { operationalVisitBookingSettings } from '@/lib/operational-visit-booking';
import { ordinaryLiveCardSetupEnabled, recheckOrdinaryBookedLiveCard } from '@/lib/ordinary-stripe-live-card-adapter';
import {
  ordinaryBookingHoldEvidence, ordinaryBookingHoldRequestKey, planOrdinaryVisitBookingHold, readExactOrdinaryBookingHoldClaim,
} from '@/lib/ordinary-visit-booking-hold';
import { visitBookingHoldPolicy as policy } from '@/lib/visit-pricing';

const intentId = ordinaryBookingHoldEvidence.shape.intentId;
const seconds = z.number().int().positive().max(Math.floor(Number.MAX_SAFE_INTEGER / 1000));
const liveCharge = z.object({
  object: z.literal('charge'), livemode: z.literal(true), payment_intent: intentId,
  customer: z.string(), payment_method: z.string(), amount: z.literal(policy.amountCents), currency: z.literal(policy.currency),
  captured: z.literal(false), amount_captured: z.literal(0), amount_refunded: z.literal(0),
  payment_method_details: z.object({ type: z.literal('card'), card: z.object({ capture_before: seconds }) }),
});
const liveIntent = z.object({
  id: intentId, object: z.literal('payment_intent'), livemode: z.literal(true),
  amount: z.literal(policy.amountCents), amount_received: z.literal(0), currency: z.literal(policy.currency),
  capture_method: z.literal('manual'), confirmation_method: z.literal('automatic'),
  customer: z.string(), payment_method: z.string(), payment_method_types: z.tuple([z.literal('card')]),
  status: ordinaryBookingHoldEvidence.shape.status, amount_capturable: z.number().int().nonnegative(),
  cancellation_reason: z.string().min(1).nullable(), canceled_at: seconds.nullable(),
  metadata: z.record(z.string(), z.string()), latest_charge: z.unknown(),
});
type HoldInput = {
  origin: string; ownerId: string; currentBooking: unknown; savedConsent: unknown; savedAttempt: unknown;
  savedDispatch?: unknown;
};

function configuration(origin: string) {
  const env = process.env;
  const booking = operationalVisitBookingSettings();
  const key = z.string().regex(/^rk_live_[A-Za-z0-9]+$/).safeParse(env.CALMER_ORDINARY_STRIPE_LIVE_BOOKING_HOLD_SECRET_KEY);
  const account = ordinaryBookingHoldEvidence.shape.card.shape.stripeAccountId.safeParse(env.CALMER_ORDINARY_STRIPE_LIVE_CARD_ACCOUNT_ID);
  if (!booking || !key.success || !account.success || booking.origin !== origin
    || env.CALMER_ORDINARY_STRIPE_LIVE_BOOKING_HOLD_ENABLED !== 'true'
    || env.CALMER_ORDINARY_STRIPE_LIVE_BOOKING_HOLD_ORIGIN !== origin
    || env.CALMER_ORDINARY_STRIPE_TEST_BOOKING_HOLD_ENABLED === 'true'
    || !ordinaryLiveCardSetupEnabled(origin)) return null;
  return { origin, ownerId: booking.ownerId, key: key.data, account: account.data };
}

function scoped(input: HoldInput, now: number) {
  const config = configuration(input.origin);
  const claim = readExactOrdinaryBookingHoldClaim(input.currentBooking, input.savedConsent, input.savedAttempt, now);
  if (!config || !claim || config.ownerId !== input.ownerId || claim.booking.userId.toLowerCase() === config.ownerId.toLowerCase()
    || claim.booking.card.mode !== 'live' || claim.booking.card.stripeAccountId !== config.account) return null;
  const dispatch = { bindingDigest: claim.digest, generation: claim.attempt.generation };
  return { ...claim, config, dispatch, metadata: {
    calmer_purpose: 'ordinary_booking_hold_live_v1', calmer_hold_digest: claim.digest,
    calmer_hold_generation: String(claim.attempt.generation),
  } };
}
type Scope = NonNullable<ReturnType<typeof scoped>>;
type Dispatch = Scope['dispatch'];

function evidence(raw: unknown, expected: Scope, now: number) {
  const parsed = liveIntent.safeParse(raw);
  if (!parsed.success) return null;
  const found = parsed.data;
  const card = expected.booking.card;
  if ((expected.attempt.intentId && expected.attempt.intentId !== found.id)
    || found.customer !== card.stripeCustomerId || found.payment_method !== card.paymentMethodId
    || !isDeepStrictEqual(found.metadata, expected.metadata) || found.status === 'succeeded'
    || found.amount_capturable !== (found.status === 'requires_capture' ? policy.amountCents : 0)) return null;
  let captureBeforeMs: number | null = null;
  if (found.status === 'requires_capture') {
    const charge = liveCharge.safeParse(found.latest_charge);
    if (!charge.success || charge.data.payment_intent !== found.id || charge.data.customer !== card.stripeCustomerId
      || charge.data.payment_method !== card.paymentMethodId || found.canceled_at !== null || found.cancellation_reason !== null) return null;
    captureBeforeMs = charge.data.payment_method_details.card.capture_before * 1000;
  }
  const normalized = ordinaryBookingHoldEvidence.safeParse({
    ...expected.dispatch, intentId: found.id, card, readAtMs: now, captureMethod: found.capture_method,
    amountCents: found.amount, currency: found.currency, status: found.status, captureBeforeMs,
    amountCapturable: found.amount_capturable, amountReceived: found.amount_received,
    cancellationReason: found.cancellation_reason, canceledAtMs: found.canceled_at === null ? null : found.canceled_at * 1000,
  });
  return normalized.success ? normalized.data : null;
}
const stripe = (s: Scope) => new Stripe(s.config.key, { timeout: TIMEOUT_LIMITS.EXTERNAL_API, maxNetworkRetries: 0 });

/** Read only: requires an already linked attempt and its exact durable dispatch. */
export async function readOrdinaryStripeLiveBookingHold(input: HoldInput) {
  const target = scoped(input, Date.now());
  if (!target?.attempt.intentId || !isDeepStrictEqual(input.savedDispatch, target.dispatch)) return null;
  try {
    const raw = await stripe(target).paymentIntents.retrieve(target.attempt.intentId, { expand: ['latest_charge'] },
      { stripeAccount: target.config.account });
    const now = Date.now();
    return isDeepStrictEqual(scoped(input, now), target) ? evidence(raw, target, now) : null;
  } catch { return null; }
}

/** The caller must atomically claim and read back this exact dispatch on the
 * unchanged owned row. Returning an existing dispatch is not sufficient.
 * There is no retry, capture, or cancellation here. The caller must persist the
 * returned intent identity and independently read it before admitting booking.
 */
export async function startOrdinaryStripeLiveBookingHold(input: HoldInput, claimDispatch: (expected: Dispatch) => Promise<unknown>,
  previous?: { savedAttempt: unknown; savedDispatch: unknown }) {
  const target = scoped(input, Date.now());
  if (!target || target.attempt.intentId !== null || target.attempt.captureBeforeMs !== null || input.savedDispatch !== undefined
    || (target.attempt.generation === 1 ? previous !== undefined : !previous)) return null;
  const fresh = () => Date.now() - target.attempt.claimedAtMs <= 60_000 && isDeepStrictEqual(scoped(input, Date.now()), target);
  const card = target.booking.card;
  try {
    if (!fresh()) return null;
    if (previous) {
      // Do not renew based on the timer or a caller-supplied provider result.
      const old = { ...input, savedAttempt: previous.savedAttempt, savedDispatch: previous.savedDispatch };
      const providerHold = await readOrdinaryStripeLiveBookingHold(old);
      const renewal = planOrdinaryVisitBookingHold({ ...old, providerHold, now: Date.now(), bookingState: 'confirmed' });
      if (renewal.outcome !== 'claim_authorization' || renewal.next.generation !== target.attempt.generation
        || renewal.next.bindingDigest !== target.digest) return null;
    }
    if (!fresh() || !await recheckOrdinaryBookedLiveCard(target.booking.userId, target.config.origin, card)
      || !fresh() || !isDeepStrictEqual(await claimDispatch(target.dispatch), target.dispatch) || !fresh()) return null;
    const returnUrl = new URL('/my-visits', target.config.origin);
    returnUrl.searchParams.set('visit', target.booking.visitId);
    const raw = await stripe(target).paymentIntents.create({
      amount: policy.amountCents, currency: policy.currency, capture_method: 'manual', confirmation_method: 'automatic',
      customer: card.stripeCustomerId, payment_method: card.paymentMethodId, payment_method_types: ['card'],
      confirm: true, metadata: target.metadata, expand: ['latest_charge'],
      ...(previous ? { off_session: true } : { use_stripe_sdk: true, return_url: returnUrl.href }),
    }, { stripeAccount: target.config.account, idempotencyKey: ordinaryBookingHoldRequestKey(target.digest, target.attempt.generation) });
    return fresh() ? evidence(raw, target, Date.now()) : null;
  } catch { return null; }
}
