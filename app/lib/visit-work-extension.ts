import { z } from 'zod';
import { matchingTestMeteredConsent, readTestMeteredOffer, savedTestVisitMeter } from '@/lib/visit-billing-consent';
import { readVisitMeter } from '@/lib/visit-meter';
import { estimateMeteredVisit, visitEstimateSettings } from '@/lib/visit-pricing';

const revision = z.number().int().positive();
const extensionOffer = z.object({
  version: z.literal(1),
  proposalId: z.uuid(),
  reference: z.uuid(),
  bookingId: z.uuid(),
  agreementId: z.uuid(),
  approvalRevision: revision,
  proposedAt: z.iso.datetime(),
  previousWorkCapMinutes: z.number().int().positive(),
  nextWorkCapMinutes: z.number().int().positive().max(visitEstimateSettings.maxWorkMinutes),
  extraMaximumCents: z.number().int().nonnegative(),
}).strict();

export const visitWorkExtensionDecisionInput = z.object({
  proposalId: z.uuid(),
  approvalRevision: revision,
  decision: z.enum(['accept', 'decline']),
}).strict();

type ExtensionSnapshot = {
  reference: string;
  userId: string;
  context: Record<string, unknown>;
  scheduledStart: string;
  scheduledEnd: string;
  nowMs: number;
};

function extensionSource(snapshot: ExtensionSnapshot) {
  const { context, nowMs, userId, scheduledStart, scheduledEnd } = snapshot;
  const offer = readTestMeteredOffer(context, scheduledStart, scheduledEnd);
  const booking = z.uuid().safeParse(context.customerBookedSuggestionId);
  const workflow = z.object({ state: z.literal('accepted'), revision }).safeParse(context.workflow);
  if (!offer || !booking.success || !workflow.success || workflow.data.revision < offer.approvalRevision
    || context.protectedCheckoutHandoff !== undefined || context.meteredCheckoutPreview !== undefined) return null;
  const agreement = matchingTestMeteredConsent(context.meteredBillingConsentHistory, userId, offer);
  const clock = savedTestVisitMeter.safeParse(context.meteredVisitClock);
  if (!agreement || !clock.success || clock.data.agreementId !== agreement.agreementId) return null;
  const meter = readVisitMeter(clock.data.events, nowMs);
  if (!meter || meter.stage !== 'with_customer' || meter.endedAtMs !== null) return null;
  return { agreement, bookingId: booking.data, elapsedWorkSeconds: meter.onSiteSeconds };
}

// Only offer additional minutes inside the existing reservation. The original
// agreement and timer stay intact; this does not extend the reservation or charge.
export function prepareVisitWorkExtension(
  snapshot: ExtensionSnapshot, proposalId: string, nextWorkCapMinutes: number,
) {
  const source = extensionSource(snapshot);
  if (!source) return null;
  const { agreement, bookingId, elapsedWorkSeconds } = source;
  const previousWorkCapMinutes = agreement.capMinutes.work;
  if (!Number.isSafeInteger(nextWorkCapMinutes) || nextWorkCapMinutes <= previousWorkCapMinutes
    || elapsedWorkSeconds >= previousWorkCapMinutes * 60
    || snapshot.nowMs + (nextWorkCapMinutes * 60 - elapsedWorkSeconds) * 1000 > Date.parse(snapshot.scheduledEnd)) return null;
  const price = estimateMeteredVisit(agreement.rates, { travel: 0, work: nextWorkCapMinutes - previousWorkCapMinutes });
  if (!price) return null;
  const parsed = extensionOffer.safeParse({
    version: 1, proposalId, reference: snapshot.reference, bookingId, agreementId: agreement.agreementId,
    approvalRevision: agreement.approvalRevision, proposedAt: new Date(snapshot.nowMs).toISOString(),
    previousWorkCapMinutes, nextWorkCapMinutes, extraMaximumCents: price.workCents,
  });
  return parsed.success ? parsed.data : null;
}

// Call with the current saved proposal, authenticated customer, and current
// row under CAS. Returning an assent is not permission to raise the meter cap
// until a matching, durable write has been verified.
export function decideVisitWorkExtension(
  snapshot: ExtensionSnapshot, authenticatedUserId: string, savedOffer: unknown, input: unknown,
) {
  if (snapshot.userId !== authenticatedUserId) return null;
  const saved = extensionOffer.safeParse(savedOffer);
  const decision = visitWorkExtensionDecisionInput.safeParse(input);
  if (!saved.success || !decision.success || decision.data.proposalId !== saved.data.proposalId
    || decision.data.approvalRevision !== saved.data.approvalRevision
    || Date.parse(saved.data.proposedAt) > snapshot.nowMs) return null;
  const current = prepareVisitWorkExtension(snapshot, saved.data.proposalId, saved.data.nextWorkCapMinutes);
  if (!current) return null;
  const keys = Object.keys(current) as Array<keyof typeof current>;
  if (keys.some(key => key !== 'proposedAt' && current[key] !== saved.data[key])) return null;
  return {
    ...saved.data, decision: decision.data.decision, userId: authenticatedUserId,
    decidedAt: new Date(snapshot.nowMs).toISOString(),
  };
}
