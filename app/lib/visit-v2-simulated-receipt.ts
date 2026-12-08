import 'server-only';
import { z } from 'zod';
import { readVisitV2CheckoutHandoff } from '@/lib/visit-v2-checkout-handoff';
import { visitMeteredConsentTestEnabled } from '@/lib/visit-request-test-mode';
import { prepareVisitV2CardSetup, verifyVisitV2CompletedCardSetup } from '@/lib/visit-v2-card-setup';
import { savedTestVisitMeter } from '@/lib/visit-billing-consent';
import { readVisitMeter } from '@/lib/visit-meter';

const operationKey = (visitId: string, revision: number) => ['visit-v2-offline', visitId, 'checkout', revision].join(':');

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
  const key = operationKey(visit.data, summary.checkoutRevision);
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
const savedCheckoutContext = z.object({
  workflow: z.object({ revision: z.number().int().nonnegative() }),
  protectedCheckoutHandoff: z.unknown(),
  meteredCheckoutPreview: z.unknown(),
  meteredVisitClock: savedTestVisitMeter,
});

/** Guarded disposable fixture. It cannot write or call Stripe. */
export function prepareVisitV2SimulatedSettlement(input: {
  setup: Parameters<typeof prepareVisitV2CardSetup>[0];
  handoff: Parameters<typeof readVisitV2CheckoutHandoff>[0];
  checkout: Parameters<typeof readVisitV2CheckoutHandoff>[1];
}) {
  if (!visitMeteredConsentTestEnabled() || !/^cus_FakeV2[A-Za-z0-9]+$/.test(input.setup.customerId)) return null;
  const plan = prepareVisitV2CardSetup(input.setup);
  const summary = readVisitV2CheckoutHandoff(input.handoff, input.checkout);
  const saved = savedCheckoutContext.safeParse(input.setup.context);
  // Rebuild the closed timer from the saved events, not the caller's
  // meter or amount. Later feedback may have advanced the visit revision.
  const events = saved.success ? saved.data.meteredVisitClock.events : [];
  const clock = summary && saved.success && saved.data.meteredVisitClock.agreementId === summary.agreementId
    && readVisitMeter(events, events.at(-1)?.atMs ?? -1);
  const savedSummary = saved.success && clock && readVisitV2CheckoutHandoff(saved.data.protectedCheckoutHandoff, {
    ...input.checkout, meter: clock, checkout: saved.data.meteredCheckoutPreview,
  });
  if (!saved.success || !savedSummary || !summary || summary.checkoutRevision > saved.data.workflow.revision
    || savedSummary.endedAtMs !== summary.endedAtMs || savedSummary.travelCents !== summary.travelCents
    || savedSummary.workCents !== summary.workCents || savedSummary.totalCents !== summary.totalCents
    || !plan || plan.binding.agreementId !== summary.agreementId
    || plan.binding.bookingId !== summary.bookingId || plan.binding.approvalRevision !== summary.approvalRevision
    || plan.binding.rateVersion !== summary.rateVersion) return null;

  if (summary.totalCents === 0) return { kind: 'nothing_due', totalCents: 0, testMode: true } as const;

  const suffix = plan.binding.agreementId.replace(/-/g, '');
  const setupIntent = 'seti_FakeV2' + suffix;
  const sessionId = 'cs_test_FakeV2' + suffix;
  const card = verifyVisitV2CompletedCardSetup(plan, sessionId, {
    session: {
      id: sessionId, object: 'checkout.session', livemode: false, status: 'complete',
      mode: 'setup', payment_status: 'no_payment_required', payment_intent: null,
      client_reference_id: input.setup.visitId, customer: plan.parameters.customer,
      setup_intent: setupIntent, metadata: plan.parameters.metadata,
    },
    intent: {
      id: setupIntent, object: 'setup_intent', livemode: false, status: 'succeeded',
      customer: plan.parameters.customer, payment_method: 'pm_FakeV2' + suffix,
      usage: 'off_session', metadata: plan.parameters.metadata,
    },
  });
  if (!card) return null;
  const fixture = simulatedSettlement.parse({
    provider: 'stripe', operation_type: 'visit_v2_checkout_simulation', status: 'succeeded',
    idempotency_key: operationKey(input.setup.visitId, summary.checkoutRevision),
    provider_reference: 'pi_FakeV2' + suffix,
    request_metadata: {
      visit_id: input.setup.visitId, booking_id: card.bookingId, agreement_id: card.agreementId,
      approval_revision: card.approvalRevision, checkout_revision: summary.checkoutRevision,
      rate_version: card.rateVersion,
    },
    response_metadata: {
      simulated: true, mode: 'payment', currency: summary.currency,
      amount_cents: summary.totalCents, amount_received_cents: summary.totalCents,
    },
  });
  return { kind: 'fake_operation', fixture } as const;
}
