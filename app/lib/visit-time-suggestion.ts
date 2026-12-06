import { z } from 'zod';
import { MAX_DRIVE_MINUTES } from '@/lib/visit-scheduling';
import { estimateMeteredVisit, visitEstimateSettings, visitMeteredRates } from '@/lib/visit-pricing';

export const timeSuggestionReply = z.enum(['works', 'different']);
export const proposedTravelMinutes = z.number().int().min(0).max(visitEstimateSettings.maxTravelMinutes);
const proposedWorkMinutes = z.number().int().min(1).max(visitEstimateSettings.maxWorkMinutes);
const priceEstimate = z.object({
  rateVersion: z.literal(visitMeteredRates.version),
  travelMinutes: proposedTravelMinutes, workMinutes: proposedWorkMinutes,
  travelCents: z.number().int().nonnegative(), workCents: z.number().int().nonnegative(),
}).strict();

// Display only. This snapshot neither reserves the slot nor authorizes billing.
export function buildSuggestedVisitEstimate(travel: number, work: number) {
  if (!proposedTravelMinutes.safeParse(travel).success || !proposedWorkMinutes.safeParse(work).success) return null;
  const price = estimateMeteredVisit(visitMeteredRates, { travel, work });
  return price ? { rateVersion: visitMeteredRates.version, travelMinutes: travel, workMinutes: work,
    travelCents: price.travelCents, workCents: price.workCents } : null;
}

export type SuggestedVisitEstimate = z.infer<typeof priceEstimate>;
const suggestion = z.object({
  id: z.uuid(), date: z.string().length(10), time: z.string().length(5),
  start: z.iso.datetime(), end: z.iso.datetime(),
  driveMinutes: z.number().int().min(0).max(MAX_DRIVE_MINUTES).optional(),
  reply: timeSuggestionReply.optional(),
  priceEstimate: priceEstimate.optional(),
}).strict();

type NewSuggestion = Omit<z.infer<typeof suggestion>, 'priceEstimate' | 'reply'>;

export function buildVisitTimeSuggestion(slot: NewSuggestion, quote?: { travel: number; work: number }) {
  const estimate = quote ? buildSuggestedVisitEstimate(quote.travel, quote.work) : null;
  if (quote && !estimate) return null;
  return readTimeSuggestion({ ...slot, ...(estimate ? { priceEstimate: estimate } : {}) });
}

export function readTimeSuggestion(value: unknown) {
  const parsed = suggestion.safeParse(value);
  if (!parsed.success) return null;
  const estimate = parsed.data.priceEstimate;
  if (estimate && !Number.isSafeInteger(estimate.travelCents + estimate.workCents)) return null;
  return parsed.data;
}

// Safe for the pinned rehearsal receipt. Return the displayed estimate only,
// never the position in the calendar, the route buffer or any stored JSON.
export function readPendingRehearsalQuote(value: unknown, now: number) {
  const proposed = readTimeSuggestion(value);
  if (!proposed?.priceEstimate || proposed.reply || !Number.isFinite(now)
    || Date.parse(proposed.start) <= now || Date.parse(proposed.end) <= Date.parse(proposed.start)) return null;
  const { travelMinutes, workMinutes, travelCents, workCents } = proposed.priceEstimate;
  const estimate = buildSuggestedVisitEstimate(travelMinutes, workMinutes);
  if (!estimate || estimate.travelCents !== travelCents || estimate.workCents !== workCents) return null;
  return { id: proposed.id, start: proposed.start, travelMinutes, workMinutes, travelCents, workCents };
}

// Confirm a saved decision after refresh without returning any visit details.
export function readRehearsalQuoteDecision(row: {
  state: unknown; suggestion?: unknown; scheduledStart?: unknown; bookedSuggestionId?: unknown;
}) {
  const proposed = readTimeSuggestion(row.suggestion);
  if (!proposed?.priceEstimate) return null;
  if (row.state === 'under_review' && proposed.reply === 'different' && row.scheduledStart === null) {
    return { status: 'declined' } as const;
  }
  if (row.state === 'accepted' && proposed.reply === 'works' && row.bookedSuggestionId === proposed.id
    && typeof row.scheduledStart === 'string' && Date.parse(row.scheduledStart) === Date.parse(proposed.start)) {
    return { status: 'booked', start: proposed.start } as const;
  }
  return null;
}
