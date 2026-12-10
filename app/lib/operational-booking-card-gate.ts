import 'server-only';

import { z } from 'zod';
import { operationalTestCheckoutLoopbackOrigin } from '@/lib/operational-test-card-browser-settings';
import { prepareLoopbackCardSetup, verifiedTestSetupMethod } from '@/lib/visit-card-setup';

const bindingSchema = z.object({
  visitId: z.uuid(), userId: z.uuid(), suggestionId: z.uuid(),
  revision: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
}).strict();
type BookingCardBinding = z.infer<typeof bindingSchema>;
const pinSchema = z.object({
  customerId: z.string().regex(/^cus_[A-Za-z0-9]+$/),
  expectedIntent: z.string().regex(/^seti_[A-Za-z0-9]+$/),
}).strict();
const witnessSchema = bindingSchema.extend({ kind: z.literal('booking_card_test_v1') }).strict();

export function bookingCardSetupRequired(env = process.env) {
  return env.CALMER_OPERATIONAL_VISIT_REQUIRE_CARD_SETUP === 'true';
}

const customerSchema = pinSchema.shape.customerId;

function setupTags({ visitId, userId, suggestionId, revision }: BookingCardBinding) {
  return { visit_id: visitId, visit_customer_account_id: userId, visit_proposal_id: suggestionId,
    visit_approval_revision: String(revision), visit_payment_purpose: 'pre_booking_card_setup_v1' };
}

// Prepares (but does not start) a card-only, no-payment test setup session.
export function preparePreBookingTestCard(binding: BookingCardBinding, customerId: string, siteUrl: string) {
  const scope = bindingSchema.safeParse(binding);
  if (!scope.success || !customerSchema.safeParse(customerId).success) return null;
  const { visitId, userId, suggestionId, revision } = scope.data;
  return prepareLoopbackCardSetup({ visitId, customerId, siteUrl, tags: setupTags(scope.data),
    idempotencyKey: ['calmer-test', 'pre-booking-setup', visitId, userId, suggestionId, revision, customerId].join(':') });
}

// Only the server may supply stored provider/customer pins and retrieved test
// evidence. Do not call this with a browser callback, assertion, or card data.
export function verifyPreBookingTestCard(binding: BookingCardBinding, pins: unknown, trustedIntent: unknown) {
  const scope = bindingSchema.safeParse(binding);
  const pin = pinSchema.safeParse(pins);
  if (!scope.success || !pin.success) return null;
  if (!verifiedTestSetupMethod({ ...pin.data, tags: setupTags(scope.data) }, trustedIntent)) return null;
  // Persist only the gate's result and scope, not a reusable card ID.
  return { ...scope.data, kind: 'booking_card_test_v1' as const };
}

export function hasOfflinePreBookingCard(binding: BookingCardBinding, saved: unknown, env = process.env) {
  if (env.OFFLINE_ASSEMBLY_PROOF !== 'true' || env.STRIPE_INVOICE_PROVIDER !== 'disabled'
    || env.ENV_TARGET !== 'local' || env.VERCEL_ENV === 'production'
    || !operationalTestCheckoutLoopbackOrigin(env.NEXT_PUBLIC_SUPABASE_URL)) return false;
  const proof = witnessSchema.safeParse(saved);
  return proof.success && proof.data.visitId === binding.visitId && proof.data.userId === binding.userId
    && proof.data.suggestionId === binding.suggestionId && proof.data.revision === binding.revision;
}
