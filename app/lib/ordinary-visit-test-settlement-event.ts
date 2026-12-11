import 'server-only';

import { createHash } from 'node:crypto';
import Stripe from 'stripe';
import { z } from 'zod';
import {
  operationalVisitCheckoutMetadata,
  readMatchingOperationalVisitCheckoutAttempt,
} from '@/lib/operational-visit-checkout-evidence';
import { verifyTestVisitPaymentIntent } from '@/lib/visit-billing';

export const ordinaryTestSettlementOperation = 'ordinary_visit_stripe_test_settlement_v1';

export function ordinaryTestSettlementKey(accountId: string, visitId: string) {
  return [ordinaryTestSettlementOperation, accountId, 'test', visitId].join(':');
}

const accountSchema = z.string().regex(/^acct_[A-Za-z0-9]{1,120}$/);
const accountAttemptSchema = z.object({
  accountId: accountSchema, mode: z.literal('test'), attempt: z.unknown(),
}).strict();
const envelopeSchema = z.object({
  id: z.string().regex(/^evt_[A-Za-z0-9]{1,120}$/),
  object: z.literal('event'),
  account: accountSchema,
  livemode: z.literal(false),
  type: z.literal('payment_intent.succeeded'),
  created: z.number().int().positive().max(Math.floor(Number.MAX_SAFE_INTEGER / 1000)),
  data: z.object({ object: z.unknown() }),
});

export function ordinaryTestSettlementMetadata(scope: Parameters<typeof operationalVisitCheckoutMetadata>[0]) {
  return {
    ...operationalVisitCheckoutMetadata(scope),
    visit_payment_purpose: ordinaryTestSettlementOperation,
  };
}

/**
 * Builds private ledger records, not payment instructions. The expected account,
 * frozen visit scope, and expected intent/card/customer must be loaded independently
 * from trusted server state. The signed body cannot supply any of those inputs.
 * The caller must bound the raw request stream before calling this verifier.
 */
export function planOrdinaryTestSettlement(input: {
  rawBody: Buffer; signature: string; signingSecret: string;
  accountId: string; scope: unknown; savedAttempt: unknown;
}) {
  if (!Buffer.isBuffer(input.rawBody) || input.rawBody.byteLength > 64 * 1024 || !input.rawBody.byteLength
    || !input.signature || input.signature.length > 2048
    || !/^whsec_[A-Za-z0-9_]{8,200}$/.test(input.signingSecret)
    || !accountSchema.safeParse(input.accountId).success) return null;
  const saved = accountAttemptSchema.safeParse(input.savedAttempt);
  if (!saved.success || saved.data.accountId !== input.accountId) return null;
  const attempt = readMatchingOperationalVisitCheckoutAttempt(input.scope, saved.data.attempt);
  if (!attempt || !/^pi_[A-Za-z0-9]{1,120}$/.test(attempt.intentId)) return null;

  let signed: unknown;
  try {
    signed = Stripe.webhooks.constructEvent(input.rawBody, input.signature, input.signingSecret, 300);
  } catch {
    return null;
  }
  const event = envelopeSchema.safeParse(signed);
  if (!event.success || event.data.account !== input.accountId) return null;
  const { scope, intentId, customerId, paymentMethodId } = attempt;
  const now = Date.now();
  // Stripe's created timestamp is in whole seconds; allow the same second as checkout.
  if (event.data.created < Math.floor(scope.endedAtMs / 1000) || event.data.created > Math.floor(now / 1000) + 300
    || !verifyTestVisitPaymentIntent({
      intentId, customerId, paymentMethodId, amountCents: scope.totalCents, metadata: ordinaryTestSettlementMetadata(scope),
    }, event.data.data.object)) return null;

  const eventId = event.data.id;
  const payloadSha256 = createHash('sha256').update(input.rawBody).digest('hex');
  return {
    operation: {
      provider: 'stripe', operation_type: ordinaryTestSettlementOperation,
      idempotency_key: ordinaryTestSettlementKey(input.accountId, scope.visitId),
      provider_reference: intentId, status: 'succeeded',
      request_metadata: { accountId: input.accountId, mode: 'test', scope },
      response_metadata: {
        intentId, status: 'succeeded', eventType: 'payment_intent.succeeded', eventId,
        payloadSha256, livemode: false, currency: 'usd',
        amountCents: scope.totalCents, amountReceivedCents: scope.totalCents,
      },
    },
    verifiedReceiptIdentity: {
      provider: 'stripe', provider_event_id: eventId, payload_sha256: payloadSha256, signature_verified: true,
    },
  } as const;
}
