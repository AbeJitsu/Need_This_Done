import 'server-only';
import { z } from 'zod';
import { operationalVisitAccessSettings, operationalVisitMode } from '@/lib/operational-visit-access';
import { matchingTestMeteredConsent, readTestMeteredOffer, testMeteredConsentHistory } from '@/lib/visit-billing-consent';
import { operationalBookingInput, readOperationalBookingContext, readOperationalProposal } from '@/lib/operational-visit-booking';
import { readPendingVisitChange, canRequestVisitChange, visitChangeKinds } from '@/lib/visit-change-request';
import { readTimeSuggestion } from '@/lib/visit-time-suggestion';
import { workflowSchema } from '@/lib/visit-workflow';

export function operationalVisitChangeSettings(env = process.env) {
  return env.CALMER_OPERATIONAL_VISIT_CHANGE_ENABLED === 'true'
    && env.STRIPE_INVOICE_PROVIDER === 'disabled' ? operationalVisitAccessSettings(env) : null;
}

const revision = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER - 1);
const proposal = operationalBookingInput.options[0];
const accepted = operationalBookingInput.options[1];
export const operationalChangeInput = z.discriminatedUnion('action', [
  z.object({ action: z.literal('request'), revision, kind: z.enum(visitChangeKinds) }).strict(),
  proposal.extend({ action: z.literal('suggest'), changeId: z.uuid() }).strict(),
  accepted.extend({ action: z.literal('replace'), changeId: z.uuid() }).strict(),
  z.object({ action: z.literal('cancel'), revision, changeId: z.uuid() }).strict(),
  z.object({ action: z.literal('dismiss'), revision, changeId: z.uuid() }).strict(),
  z.object({ action: z.literal('keep_original'), revision, changeId: z.uuid(), suggestionId: z.uuid() }).strict(),
]);

export const operationalChangeFields = 'id,user_id,email,updated_at,intake_context,visit_scheduled_start,visit_scheduled_end,visit_change_request';
export const operationalChangeRow = z.object({
  id: z.uuid(), user_id: z.uuid(), email: z.email(), updated_at: z.iso.datetime({ offset: true }),
  visit_scheduled_start: z.iso.datetime({ offset: true }), visit_scheduled_end: z.iso.datetime({ offset: true }),
  visit_change_request: z.unknown(),
  intake_context: z.object({
    kind: z.literal('visit_request'), requestMode: z.literal(operationalVisitMode), workflow: workflowSchema,
    goals: z.string().min(3).max(1000), estimatedMinutes: z.number().int().positive(),
    operationalBookingPaymentMode: z.literal('no_charge'), operationalVisitClock: z.undefined().optional(),
    meteredVisitClock: z.undefined().optional(), billingArrivalClaim: z.undefined().optional(),
    meteredBillingConsentHistory: testMeteredConsentHistory,
  }).passthrough(),
});

export function readOperationalChange(row: z.infer<typeof operationalChangeRow>, now: number) {
  const context = row.intake_context;
  const workflow = context.workflow;
  if (workflow.state !== 'accepted' || !canRequestVisitChange(workflow.state, row.visit_scheduled_start, now)
    || !revision.safeParse(workflow.revision).success || workflow.startedAt || workflow.endedAt
    || workflow.simulatedArrivalCents !== undefined || workflow.simulatedFinalCents !== undefined) return null;
  const current = readTimeSuggestion(context.timeSuggestion);
  const offer = readTestMeteredOffer(context, row.visit_scheduled_start, row.visit_scheduled_end);
  if (!current || current.reply !== 'works' || current.id !== context.customerBookedSuggestionId || !offer
    || current.start !== offer.startsAt || current.end !== offer.endsAt || Date.parse(current.end) <= Date.parse(current.start)
    || !matchingTestMeteredConsent(context.meteredBillingConsentHistory, row.user_id, offer)) return null;
  const pending = readPendingVisitChange(row.visit_change_request);
  if (row.visit_change_request !== null && !pending) return null;
  return { context, workflow, current, pending, offer };
}

type Change = NonNullable<ReturnType<typeof readOperationalChange>>;
// Reuse first-booking validations without altering the live reservation or its agreement.
export function operationalReplacementDraft(saved: Change) {
  return readOperationalBookingContext({ kind: saved.context.kind, requestMode: saved.context.requestMode,
    goals: saved.context.goals, estimatedMinutes: saved.context.estimatedMinutes,
    workflow: { ...saved.workflow, state: 'under_review' } });
}

export function readOperationalReplacement(saved: Change, now: number) {
  const replacement = z.object({ changeId: z.uuid(), suggestion: z.unknown(), offer: z.unknown(), routeCheck: z.unknown() }).strict()
    .safeParse(saved.context.operationalVisitReplacement);
  if (!replacement.success || saved.pending?.kind !== 'reschedule' || replacement.data.changeId !== saved.pending.id) return null;
  const draft = operationalReplacementDraft(saved);
  if (!draft) return null;
  const next = readOperationalProposal({ ...draft, timeSuggestion: replacement.data.suggestion,
    operationalBookingOffer: { offer: replacement.data.offer, routeCheck: replacement.data.routeCheck } }, now);
  if (!next || next.suggestion.start === saved.current.start || next.offer.approvalRevision <= saved.offer.approvalRevision) return null;
  return next;
}
