import 'server-only';

import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { ordinaryLiveCardWitness } from '@/lib/ordinary-booked-live-card';
import { visitBookingHoldPolicy as policy } from '@/lib/visit-pricing';

const instant = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const sequence = z.number().int().positive().max(Number.MAX_SAFE_INTEGER - 1);
const intentId = z.string().regex(/^pi_[A-Za-z0-9]{1,120}$/);
const cents = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const holdCard = ordinaryLiveCardWitness.extend({ mode: z.enum(['test', 'live']) });
const binding = z.object({
  visitId: z.uuid(), userId: z.uuid(), proposalId: z.uuid(), quoteRevision: sequence,
  startsAtMs: instant, card: holdCard,
}).strict();

const consentSchema = z.object({
  booking: binding, policy: z.literal(policy.version), amountCents: z.literal(policy.amountCents),
  currency: z.literal(policy.currency), acceptedAtMs: instant, renewAfterExpiry: z.literal(true),
}).strict();

export function readOrdinaryBookingHoldConsent(value: unknown) {
  const saved = consentSchema.safeParse(value);
  return saved.success ? saved.data : null;
}

export function createOrdinaryBookingHoldConsent(booking: unknown, now: number) {
  return readOrdinaryBookingHoldConsent({ booking, policy: policy.version, amountCents: policy.amountCents,
    currency: policy.currency, acceptedAtMs: now, renewAfterExpiry: true });
}

const attempt = z.object({
  bindingDigest: z.string().regex(/^[a-f0-9]{64}$/), generation: sequence,
  claimedAtMs: instant, intentId: intentId.nullable(), captureBeforeMs: instant.nullable(),
}).strict();

export const ordinaryBookingHoldEvidence = z.object({
  bindingDigest: z.string().regex(/^[a-f0-9]{64}$/), generation: sequence,
  intentId, card: holdCard, readAtMs: instant,
  captureMethod: z.literal('manual'), amountCents: z.literal(policy.amountCents), currency: z.literal(policy.currency),
  status: z.enum(['requires_capture', 'canceled', 'requires_action', 'requires_confirmation', 'processing', 'requires_payment_method', 'succeeded']),
  captureBeforeMs: instant.nullable(), amountCapturable: cents, amountReceived: cents,
  cancellationReason: z.string().min(1).nullable(), canceledAtMs: instant.nullable(),
}).strict();
function matchHoldConsent(currentBooking: unknown, savedConsent: unknown, now: number) {
  const current = binding.safeParse(currentBooking);
  const consent = consentSchema.safeParse(savedConsent);
  if (!current.success || !consent.success || !instant.safeParse(now).success
    || !isDeepStrictEqual(current.data, consent.data.booking)
    || consent.data.acceptedAtMs > now || now >= current.data.startsAtMs) return null;
  const digest = createHash('sha256').update(JSON.stringify(consent.data)).digest('hex');
  return { booking: current.data, acceptedAtMs: consent.data.acceptedAtMs, digest };
}

export function ordinaryBookingHoldRequestKey(digest: string, generation: number) {
  return ['calmer-booking-hold-v1', digest, generation].join(':');
}

export function readExactOrdinaryBookingHoldClaim(currentBooking: unknown, savedConsent: unknown, savedAttempt: unknown, now: number) {
  const scope = matchHoldConsent(currentBooking, savedConsent, now);
  const saved = attempt.safeParse(savedAttempt);
  return scope && saved.success && saved.data.bindingDigest === scope.digest
    && saved.data.claimedAtMs >= scope.acceptedAtMs && saved.data.claimedAtMs <= now
    ? { ...scope, attempt: saved.data } : null;
}

const attention = { outcome: 'needs_review' } as const;

/** Pure planning for an owned, fresh booking and a server-normalized Stripe
 * read. The caller must CAS a new claim before contacting Stripe and must
 * never pass client-supplied payment evidence. This module doesn't send,
 * reserve, authorize, renew, cancel, capture, or persist anything.
 */
export function planOrdinaryVisitBookingHold(args: {
  currentBooking: unknown; savedConsent: unknown; savedAttempt: unknown;
  providerHold: unknown; now: number; bookingState: 'pending' | 'confirmed' | 'closed';
}) {
  const now = args.now;
  const scope = matchHoldConsent(args.currentBooking, args.savedConsent, now);
  if (!scope || (args.bookingState !== 'pending' && args.bookingState !== 'confirmed')) return attention;
  const { booking, digest } = scope;
  const claim = (generation: number) => ({
    outcome: 'claim_authorization', policyVersion: policy.version, amountCents: policy.amountCents,
    currency: policy.currency, captureMethod: 'manual',
    idempotencyKey: ordinaryBookingHoldRequestKey(digest, generation),
    next: { bindingDigest: digest, generation, claimedAtMs: now, intentId: null, captureBeforeMs: null },
  }) as const;
  if (args.savedAttempt === undefined) {
    return args.bookingState === 'pending' && args.providerHold === undefined ? claim(1) : attention;
  }
  const saved = attempt.safeParse(args.savedAttempt);
  if (!saved.success || saved.data.bindingDigest !== digest || saved.data.claimedAtMs < scope.acceptedAtMs
    || saved.data.claimedAtMs > now) return attention;
  if (saved.data.intentId === null) {
    return saved.data.captureBeforeMs === null && args.providerHold === undefined
      ? { outcome: 'awaiting_readback' } as const : attention;
  }
  const provider = ordinaryBookingHoldEvidence.safeParse(args.providerHold);
  if (!provider.success || provider.data.bindingDigest !== digest || provider.data.generation !== saved.data.generation
    || provider.data.intentId !== saved.data.intentId || !isDeepStrictEqual(provider.data.card, booking.card)
    || provider.data.readAtMs < saved.data.claimedAtMs || now - provider.data.readAtMs > 60_000
    || provider.data.readAtMs > now || provider.data.amountReceived !== 0) return attention;

  const result = provider.data;
  if (result.status === 'requires_capture' && result.amountCapturable === policy.amountCents
    && result.cancellationReason === null && result.canceledAtMs === null && result.captureBeforeMs !== null && result.captureBeforeMs > now
    && (saved.data.captureBeforeMs === null || result.captureBeforeMs === saved.data.captureBeforeMs)) {
    return { outcome: 'held', amountCents: policy.amountCents, captureBeforeMs: result.captureBeforeMs } as const;
  }
  if (result.status === 'requires_action' && result.amountCapturable === 0 && result.cancellationReason === null && result.canceledAtMs === null) {
    return { outcome: 'bank_verification_required' } as const;
  }
  // The clock alone is insufficient. Require an exact fresh provider read
  // proving the old authorization expired, was canceled automatically, and
  // has nothing captured or capturable. Do not renew a manually voided hold.
  if (result.status === 'canceled' && result.cancellationReason === 'automatic' && result.amountCapturable === 0
    && saved.data.captureBeforeMs !== null && saved.data.captureBeforeMs > saved.data.claimedAtMs
    && result.canceledAtMs !== null && saved.data.captureBeforeMs <= result.canceledAtMs
    && result.canceledAtMs <= result.readAtMs
    && (result.captureBeforeMs === null || result.captureBeforeMs === saved.data.captureBeforeMs)
    && sequence.safeParse(saved.data.generation + 1).success) return claim(saved.data.generation + 1);
  return attention;
}
