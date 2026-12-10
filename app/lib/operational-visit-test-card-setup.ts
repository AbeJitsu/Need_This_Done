import 'server-only';

import { z } from 'zod';
import { operationalVisitMode, verifiedOperationalVisitEmail } from '@/lib/operational-visit-access';
import { matchingTestMeteredConsent, readTestMeteredOffer } from '@/lib/visit-billing-consent';
import { prepareVisitV2CardSetup, verifyVisitV2CompletedCardSetup } from '@/lib/visit-v2-card-setup';
import { readTimeSuggestion } from '@/lib/visit-time-suggestion';
import { workflowSchema } from '@/lib/visit-workflow';

const savedBookingRow = z.object({
  id: z.uuid(),
  user_id: z.uuid(),
  email: z.email(),
  intake_context: z.record(z.string(), z.unknown()),
  visit_scheduled_start: z.string(),
  visit_scheduled_end: z.string(),
  visit_change_request: z.null(),
});

type TestCardSetupInput = {
  row: unknown;
  user: { id: string; email?: string; email_confirmed_at?: string; is_anonymous?: boolean };
  ownerId: string;
  customerId: string;
  siteUrl: string;
  now: number;
};

// The caller supplies a server-loaded visit, authenticated identity, and a
// trusted test fixture's customer mapping. No browser-provided payment data,
// database mutation, or network calls belong in this rehearsal adapter.
export function prepareOperationalVisitTestCardSetup(input: TestCardSetupInput, env = process.env) {
  if (env.OFFLINE_ASSEMBLY_PROOF !== 'true' || env.STRIPE_INVOICE_PROVIDER !== 'disabled'
    || !Number.isSafeInteger(input.now) || !z.uuid().safeParse(input.ownerId).success) return null;

  const parsed = savedBookingRow.safeParse(input.row);
  const email = verifiedOperationalVisitEmail(input.user);
  if (!parsed.success || !email || parsed.data.email !== email || parsed.data.user_id !== input.user.id
    || input.user.id === input.ownerId) return null;
  const row = parsed.data;
  const context = row.intake_context;
  const workflow = workflowSchema.safeParse(context.workflow);
  if (context.kind !== 'visit_request' || context.requestMode !== operationalVisitMode
    || context.operationalBookingPaymentMode !== 'no_charge' || !workflow.success || workflow.data.state !== 'accepted'
    || workflow.data.startedAt !== undefined || workflow.data.endedAt !== undefined
    || workflow.data.simulatedArrivalCents !== undefined || workflow.data.simulatedFinalCents !== undefined
    || context.operationalVisitClock !== undefined || context.meteredVisitClock !== undefined
    || context.meteredCheckoutPreview !== undefined || context.billingSandboxAgreement !== undefined
    || context.billingArrivalClaim !== undefined
    || (context.operationalVisitReplacement !== null && context.operationalVisitReplacement !== undefined)) return null;

  const booking = readTimeSuggestion(context.timeSuggestion);
  const offer = readTestMeteredOffer(context, row.visit_scheduled_start, row.visit_scheduled_end);
  const consent = offer && matchingTestMeteredConsent(context.meteredBillingConsentHistory, row.user_id, offer);
  const accepted = workflow.data.events.at(-1);
  if (!booking || booking.reply !== 'works' || booking.id !== context.customerBookedSuggestionId || !consent
    || booking.start !== consent.startsAt || booking.end !== consent.endsAt
    || workflow.data.revision <= consent.approvalRevision
    || accepted?.state !== 'accepted' || accepted.actor !== row.user_id || accepted.at !== consent.consentedAt
    || input.now < Date.parse(consent.consentedAt) || input.now >= Date.parse(booking.end)) return null;

  // The common planner permits only loopback return URLs and setup mode,
  // with no amount or payment intent.
  return prepareVisitV2CardSetup({
    visitId: row.id, userId: row.user_id, customerId: input.customerId, context,
    scheduledStart: row.visit_scheduled_start, scheduledEnd: row.visit_scheduled_end, siteUrl: input.siteUrl,
  });
}

// Recompute against the current saved row so an old or unrelated setup cannot
// verify after a booking replacement, departure, or change request. Evidence
// must come from the server-side fixture, never a redirect or the browser.
export function verifyOperationalVisitTestCardSetup(
  input: TestCardSetupInput,
  expectedSessionId: string,
  evidence: { session: unknown; intent: unknown },
  env = process.env,
) {
  const plan = prepareOperationalVisitTestCardSetup(input, env);
  if (!plan) return null;
  const result = verifyVisitV2CompletedCardSetup(plan, expectedSessionId, evidence);
  return result ? { ...result, visitId: plan.parameters.client_reference_id, userId: input.user.id } : null;
}
