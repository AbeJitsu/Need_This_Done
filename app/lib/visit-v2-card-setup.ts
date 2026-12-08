import 'server-only';
import { z } from 'zod';
import { matchingTestMeteredConsent, readTestMeteredOffer } from '@/lib/visit-billing-consent';
import { prepareLoopbackCardSetup, verifiedTestSetupMethod } from '@/lib/visit-card-setup';

const identity = z.object({
  visitId: z.uuid(),
  userId: z.uuid(),
  customerId: z.string().regex(/^cus_[A-Za-z0-9]+$/),
});
const booked = z.object({
  customerBookedSuggestionId: z.uuid(),
  workflow: z.object({ state: z.literal('accepted') }),
  meteredBillingConsentHistory: z.unknown(),
});

// Load identity and the provider customer mapping from the server. No
// customer-supplied amount, booking identifier, or Stripe result is trusted.
export function prepareVisitV2CardSetup(input: {
  visitId: string; userId: string; customerId: string; context: unknown;
  scheduledStart: unknown; scheduledEnd: unknown; siteUrl: string;
}) {
  const ids = identity.safeParse({ visitId: input.visitId, userId: input.userId, customerId: input.customerId });
  const booking = booked.safeParse(input.context);
  const offer = readTestMeteredOffer(input.context, input.scheduledStart, input.scheduledEnd);
  if (!ids.success || !booking.success || !offer) return null;
  const consent = matchingTestMeteredConsent(booking.data.meteredBillingConsentHistory, ids.data.userId, offer);
  if (!consent) return null;
  const binding = {
    agreementId: consent.agreementId, bookingId: booking.data.customerBookedSuggestionId,
    approvalRevision: consent.approvalRevision, rateVersion: consent.rates.version,
  };
  const tags = {
    visit_id: ids.data.visitId,
    visit_agreement_id: binding.agreementId,
    visit_booking_id: binding.bookingId,
    visit_approval_revision: String(binding.approvalRevision),
    visit_rate_version: binding.rateVersion,
    visit_payment_purpose: 'setup_v2',
  };
  const setup = prepareLoopbackCardSetup({
    visitId: ids.data.visitId, customerId: ids.data.customerId, siteUrl: input.siteUrl, tags,
    idempotencyKey: ['visit-v2-offline', ids.data.visitId, 'setup', binding.bookingId, binding.agreementId].join(':'),
  });
  return setup && { ...setup, binding };
}

// A marker is not payment evidence and contains no reusable card identifier.
// Call only with a provider response retrieved against the stored setup intent.
export function verifyVisitV2TestCardSetup(plan: NonNullable<ReturnType<typeof prepareVisitV2CardSetup>>,
  expectedIntent: string, trustedEvidence: unknown) {
  return verifiedTestSetupMethod({ customerId: plan.parameters.customer,
    tags: plan.parameters.metadata, expectedIntent }, trustedEvidence)
    ? { ...plan.binding, mode: 'test_setup_only' as const } : null;
}

const completedTestSetupSession = z.object({
  id: z.string().regex(/^cs_test_[A-Za-z0-9]+$/),
  object: z.literal('checkout.session'),
  livemode: z.literal(false),
  status: z.literal('complete'),
  mode: z.literal('setup'),
  payment_status: z.literal('no_payment_required'),
  payment_intent: z.null(),
  client_reference_id: z.uuid(),
  customer: z.string(),
  setup_intent: z.string().regex(/^seti_[A-Za-z0-9]+$/),
  metadata: z.record(z.string(), z.string()),
});

// This checks two trusted test-provider records. Neither a browser redirect
// nor an ID on its own marks a card ready. Do not return provider identifiers.
export function verifyVisitV2CompletedCardSetup(
  plan: NonNullable<ReturnType<typeof prepareVisitV2CardSetup>>,
  expectedSessionId: string,
  evidence: { session: unknown; intent: unknown },
) {
  const session = completedTestSetupSession.safeParse(evidence.session);
  if (!session.success || session.data.id !== expectedSessionId
    || session.data.client_reference_id !== plan.parameters.client_reference_id
    || session.data.customer !== plan.parameters.customer
    || !Object.entries(plan.parameters.metadata).every(([key, value]) => session.data.metadata[key] === value)) return null;
  return verifyVisitV2TestCardSetup(plan, session.data.setup_intent, evidence.intent);
}
