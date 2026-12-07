import 'server-only';
import { z } from 'zod';
import { readVisitV2CheckoutHandoff } from '@/lib/visit-v2-checkout-handoff';

const simulatedSettlement = z.object({
  provider: z.literal('stripe'),
  operation_type: z.literal('visit_v2_checkout_simulation'),
  idempotency_key: z.string(),
  status: z.literal('succeeded'),
  provider_reference: z.string().regex(/^pi_FakeV2[A-Za-z0-9]+$/),
  request_metadata: z.object({
    visit_id: z.uuid(), booking_id: z.uuid(), agreement_id: z.uuid(),
    approval_revision: z.number().int().positive(), checkout_revision: z.number().int().positive(),
    rate_version: z.string().min(1),
  }).strict(),
  response_metadata: z.object({
    simulated: z.literal(true), mode: z.literal('payment'), currency: z.literal('usd'),
    amount_cents: z.number().int().positive(), amount_received_cents: z.number().int().positive(),
  }).strict(),
});

// Only accept a trusted, already-persisted fake ledger operation, not a request
// payload. This test-only projector cannot create payments or deliver receipts.
export function projectVisitV2SimulatedReceipt(input: {
  visitId: string;
  handoff: Parameters<typeof readVisitV2CheckoutHandoff>[0];
  checkout: Parameters<typeof readVisitV2CheckoutHandoff>[1];
  expectedProviderReference: string;
  savedOperation: unknown;
}) {
  const visit = z.uuid().safeParse(input.visitId);
  const summary = readVisitV2CheckoutHandoff(input.handoff, input.checkout);
  const parsed = simulatedSettlement.safeParse(input.savedOperation);
  if (!visit.success || !summary || !parsed.success || summary.totalCents <= 0) return null;

  const operation = parsed.data;
  const key = ['visit-v2-offline', visit.data, 'checkout', summary.checkoutRevision].join(':');
  const request = operation.request_metadata;
  const response = operation.response_metadata;
  if (operation.idempotency_key !== key || operation.provider_reference !== input.expectedProviderReference
    || request.visit_id !== visit.data || request.booking_id !== summary.bookingId
    || request.agreement_id !== summary.agreementId || request.approval_revision !== summary.approvalRevision
    || request.checkout_revision !== summary.checkoutRevision || request.rate_version !== summary.rateVersion
    || response.currency !== summary.currency || response.amount_cents !== summary.totalCents
    || response.amount_received_cents !== summary.totalCents) return null;

  return {
    kind: 'simulated_visit_v2_receipt' as const, testMode: true as const, currency: summary.currency,
    endedAtMs: summary.endedAtMs, travelCents: summary.travelCents, workCents: summary.workCents,
    totalCents: summary.totalCents,
  };
}
