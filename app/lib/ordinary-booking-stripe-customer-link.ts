import 'server-only';

import { z } from 'zod';

const operationType = 'ordinary_booking_stripe_customer_link_v1';
const stripeCustomerId = z.string().regex(/^cus_[A-Za-z0-9]{1,120}$/);
const stripeAccountId = z.string().regex(/^acct_[A-Za-z0-9]{1,120}$/);
const scopeSchema = z.object({
  userId: z.uuid().transform(value => value.toLowerCase()),
  stripeAccountId,
  mode: z.enum(['test', 'live']),
}).strict();
export function ordinaryStripeCustomerLinkMetadata(input: unknown) {
  const parsed = scopeSchema.safeParse(input);
  return parsed.success ? {
    booking_customer_account_id: parsed.data.userId,
    booking_customer_purpose: operationType,
  } : null;
}

const ledgerRow = z.object({
  provider: z.literal('stripe'),
  operation_type: z.literal(operationType),
  idempotency_key: z.string(),
  status: z.literal('succeeded'),
  provider_reference: stripeCustomerId,
  request_metadata: scopeSchema,
  response_metadata: z.object({ kind: z.literal('verified_customer_link_v1') }).strict(),
}).strict();

export function ordinaryStripeCustomerLinkQuery(input: unknown) {
  const parsed = scopeSchema.safeParse(input);
  if (!parsed.success) return null;
  const scope = parsed.data;
  return { scope, operationType, key: [operationType, scope.stripeAccountId, scope.mode, scope.userId].join(':') };
}

/** This result is for server adapters only. Never serialize the Stripe ID to a customer. */
export function readOrdinaryStripeCustomerLink(input: unknown, candidate: unknown) {
  const expected = ordinaryStripeCustomerLinkQuery(input);
  const row = ledgerRow.safeParse(candidate);
  if (!expected || !row.success || row.data.idempotency_key !== expected.key
    || row.data.request_metadata.userId !== expected.scope.userId
    || row.data.request_metadata.stripeAccountId !== expected.scope.stripeAccountId
    || row.data.request_metadata.mode !== expected.scope.mode) return null;
  return { customerId: row.data.provider_reference };
}

const stripeCustomer = z.object({
  id: stripeCustomerId,
  object: z.literal('customer'),
  livemode: z.boolean(),
  deleted: z.literal(false).optional(),
  metadata: z.record(z.string(), z.string()),
});

/**
 * Prepare the exact ledger record from a trusted server retrieval. Its Stripe
 * account and requested customer must be independently known before reading
 * the object. Email matches, browser input and old commerce records are not
 * ownership evidence. This function performs no retrieval or write.
 */
export function prepareOrdinaryStripeCustomerLink(
  input: unknown, trustedAccount: unknown, expectedCustomer: unknown, evidence: unknown,
) {
  const expected = ordinaryStripeCustomerLinkQuery(input);
  const customer = stripeCustomer.safeParse(evidence);
  if (!expected || !customer.success || trustedAccount !== expected.scope.stripeAccountId
    || expectedCustomer !== customer.data.id || customer.data.livemode !== (expected.scope.mode === 'live')) return null;
  const { metadata } = customer.data;
  if (!Object.prototype.hasOwnProperty.call(metadata, 'booking_customer_account_id')
    || metadata.booking_customer_account_id !== expected.scope.userId
    || !Object.prototype.hasOwnProperty.call(metadata, 'booking_customer_purpose')
    || metadata.booking_customer_purpose !== operationType) return null;
  return ledgerRow.parse({
    provider: 'stripe', operation_type: operationType, idempotency_key: expected.key,
    status: 'succeeded', provider_reference: customer.data.id, request_metadata: expected.scope,
    response_metadata: { kind: 'verified_customer_link_v1' },
  });
}
