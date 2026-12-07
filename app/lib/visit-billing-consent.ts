import { readTimeSuggestion } from '@/lib/visit-time-suggestion';
import type { VisitState } from '@/lib/visit-workflow';
import { z } from 'zod';
import { calculateCalmerLaborCents, CALMER_RATES } from '@/lib/calmer-public';
import { readVisitMeter, visitMeterActions } from '@/lib/visit-meter';
import { isMeteredVisitRecord, estimateMeteredVisit, visitEstimateSettings, visitMeteredRates, visitMeteredRateVersion } from '@/lib/visit-pricing';

export const visitBillingTermsVersion = 'visit-labor-v1';
export const visitBillingAuthorization = 'arrival-and-final-labor';
export const maxTestConsentRecords = 12;

export const testVisitConsentInput = z.object({
  reference: z.string().uuid(),
  approvalRevision: z.number().int().positive(),
  termsVersion: z.literal(visitBillingTermsVersion),
  accepted: z.literal(true),
}).strict();

const consentRecord = z.object({
  approvalRevision: z.number().int().positive(),
  agreementId: z.string().uuid(),
  userId: z.string().uuid(),
  termsVersion: z.literal(visitBillingTermsVersion),
  authorization: z.literal(visitBillingAuthorization),
  consentedAt: z.iso.datetime(),
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime(),
  scope: z.string().min(3).max(1000),
  maximumLaborCents: z.number().int().min(CALMER_RATES.firstHour * 100),
}).strict();

export const testVisitConsentHistory = z.array(consentRecord).max(maxTestConsentRecords);
export type TestVisitConsent = z.infer<typeof consentRecord>;

export function testVisitBillingOffer(context: unknown, start: unknown, end: unknown) {
  if (isMeteredVisitRecord(context)) return null;
  const candidate = z.object({
    kind: z.literal('visit_request'),
    goals: z.string().min(3).max(1000),
    billingApprovalRevision: z.number().int().positive(),
    meteredBillingOffer: z.undefined().optional(),
    meteredBillingConsentHistory: z.undefined().optional(),
  }).safeParse(context);
  if (!candidate.success || typeof start !== 'string' || typeof end !== 'string') return null;
  const starts = Date.parse(start), ends = Date.parse(end);
  if (!Number.isFinite(starts) || !Number.isFinite(ends) || ends - starts < 3_600_000) return null;
  const maximumLaborCents = calculateCalmerLaborCents((ends - starts) / 1000);
  if (maximumLaborCents === null) return null;
  return {
    approvalRevision: candidate.data.billingApprovalRevision,
    scope: candidate.data.goals,
    startsAt: new Date(starts).toISOString(),
    endsAt: new Date(ends).toISOString(),
    maximumLaborCents,
  };
}
type Offer = NonNullable<ReturnType<typeof testVisitBillingOffer>>;

export function matchingTestVisitConsent(history: unknown, userId: unknown, offer: Offer) {
  if (typeof userId !== 'string') return undefined;
  const parsed = testVisitConsentHistory.safeParse(history ?? []);
  return parsed.success ? parsed.data.find(entry => entry.userId === userId
    && entry.approvalRevision === offer.approvalRevision
    && entry.scope === offer.scope && entry.startsAt === offer.startsAt && entry.endsAt === offer.endsAt
    && entry.maximumLaborCents === offer.maximumLaborCents) : undefined;
}

// Offline contract only. Keep the separate historical v1 records and readers
// intact. No browser supplies rates, minutes, customer identity or time here.
const meteredMinutes = z.object({
  travel: z.number().int().min(0).max(visitEstimateSettings.maxTravelMinutes),
  work: z.number().int().positive().max(visitEstimateSettings.maxWorkMinutes),
}).strict();
const meteredOffer = z.object({
  approvalRevision: z.number().int().positive(),
  scope: z.string().min(3).max(1000),
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime(),
  rates: z.object({
    version: z.literal(visitMeteredRateVersion),
    travelRateCentsPerMinute: z.number().int().nonnegative(),
    workRateCentsPerMinute: z.number().int().nonnegative(),
  }).strict(),
  estimateMinutes: meteredMinutes,
  capMinutes: meteredMinutes,
}).strict();
const meteredTerms = meteredOffer.refine(offer =>
  Date.parse(offer.endsAt) > Date.parse(offer.startsAt)
  && offer.estimateMinutes.travel <= offer.capMinutes.travel
  && offer.estimateMinutes.work <= offer.capMinutes.work
  && estimateMeteredVisit(offer.rates, offer.capMinutes) !== null);
export const testMeteredQuoteMinutes = z.object({
  estimateMinutes: meteredMinutes,
  capMinutes: meteredMinutes,
}).strict();

export function prepareTestMeteredOffer(
  quote: z.infer<typeof testMeteredQuoteMinutes>,
  approval: { revision: number; scope: unknown; start: string; end: string },
) {
  const parsed = meteredTerms.safeParse({
    ...quote, approvalRevision: approval.revision, scope: approval.scope,
    startsAt: approval.start, endsAt: approval.end, rates: visitMeteredRates,
  });
  return parsed.success ? parsed.data : null;
}

const meteredConsent = meteredOffer.extend({
  agreementId: z.string().uuid(),
  userId: z.string().uuid(),
  consentedAt: z.iso.datetime(),
}).strict();
export const testMeteredConsentHistory = z.array(meteredConsent).max(maxTestConsentRecords);
export const testMeteredConsentInput = testVisitConsentInput.extend({
  termsVersion: z.literal(visitMeteredRateVersion),
}).strict();

// Copy the full server-approved offer into the agreement; future config changes
// cannot affect the saved rates. Validation performs no authorization or writes.
export function snapshotTestMeteredConsent(offer: unknown, identity: {
  agreementId: string; userId: string; consentedAt: string;
}) {
  const terms = meteredTerms.safeParse(offer);
  if (!terms.success) return null;
  const record = meteredConsent.safeParse({
    ...terms.data, agreementId: identity.agreementId, userId: identity.userId, consentedAt: identity.consentedAt,
  });
  return record.success ? record.data : null;
}

export function matchingTestMeteredConsent(history: unknown, userId: string, offer: unknown) {
  const parsed = testMeteredConsentHistory.safeParse(history);
  const current = meteredTerms.safeParse(offer);
  if (!parsed.success || !current.success) return undefined;
  const terms = current.data;
  const compareCounts = (a: z.infer<typeof meteredMinutes>, b: z.infer<typeof meteredMinutes>) =>
    a.travel === b.travel && a.work === b.work;
  // One matching record only. A conflicting duplicate revision is not safe to use.
  const candidates = parsed.data.filter(entry => entry.approvalRevision === terms.approvalRevision);
  if (candidates.length !== 1) return undefined;
  const entry = candidates[0];
  if (entry.userId !== userId || entry.scope !== terms.scope || entry.startsAt !== terms.startsAt || entry.endsAt !== terms.endsAt
    || entry.rates.version !== terms.rates.version
    || entry.rates.travelRateCentsPerMinute !== terms.rates.travelRateCentsPerMinute
    || entry.rates.workRateCentsPerMinute !== terms.rates.workRateCentsPerMinute
    || !compareCounts(entry.estimateMinutes, terms.estimateMinutes) || !compareCounts(entry.capMinutes, terms.capMinutes)) return undefined;
  return entry;
}

// A fictional offer is prepared by the server and bound to the current row.
// Supabase may return a UTC offset; normalize both saved slot columns.
export function readTestMeteredOffer(context: unknown, start: unknown, end: unknown) {
  const row = z.object({
    kind: z.literal('visit_request'),
    goals: z.string(),
    billingApprovalRevision: z.number().int().positive(),
    meteredBillingOffer: meteredTerms,
  }).safeParse(context);
  if (!row.success || typeof start !== 'string' || typeof end !== 'string') return null;
  const offer = row.data.meteredBillingOffer;
  if (offer.approvalRevision !== row.data.billingApprovalRevision || offer.scope !== row.data.goals
    || Date.parse(start) !== Date.parse(offer.startsAt) || Date.parse(end) !== Date.parse(offer.endsAt)) return null;
  return offer;
}

export const savedTestVisitMeter = z.object({
  agreementId: z.uuid(),
  events: z.array(z.object({ action: z.enum(visitMeterActions), atMs: z.number().int().nonnegative(),
    actorId: z.string().min(1).max(128) }).strict()).min(1).max(128),
}).strict();

// Both customer views use this same read boundary. No clock can appear for an
// unlinked or stale agreement, and callers only serialize a safe milestone.
export function readTestVisitCustomerMeter(context: {
  meteredBillingConsentHistory?: unknown; meteredVisitClock?: unknown;
}, userId: unknown, offer: ReturnType<typeof readTestMeteredOffer>, nowMs: number) {
  if (typeof userId !== 'string' || !offer) return null;
  const agreement = matchingTestMeteredConsent(context.meteredBillingConsentHistory, userId, offer);
  const clock = savedTestVisitMeter.safeParse(context.meteredVisitClock);
  return agreement && clock.success && clock.data.agreementId === agreement.agreementId
    ? readVisitMeter(clock.data.events, nowMs) : null;
}

// Shared boundary for creating terms from a customer-booked quote.
export function bookedTermsSource(context: Record<string, unknown>, state: VisitState, row: {
  visit_scheduled_start: string | null; visit_scheduled_end: string | null; visit_change_request: unknown;
}, now: number) {
  const suggestion = readTimeSuggestion(context.timeSuggestion);
  if (state !== 'accepted' || !suggestion?.priceEstimate || suggestion.reply !== 'works'
    || context.customerBookedSuggestionId !== suggestion.id || context.billingArrivalClaim !== undefined
    || context.billingApprovalRevision !== undefined || context.meteredBillingOffer !== undefined
    || context.meteredBillingConsentHistory !== undefined || context.meteredVisitClock !== undefined
    || row.visit_change_request !== null || !row.visit_scheduled_start || !row.visit_scheduled_end
    || Date.parse(row.visit_scheduled_start) !== Date.parse(suggestion.start)
    || Date.parse(row.visit_scheduled_end) !== Date.parse(suggestion.end) || Date.parse(suggestion.start) <= now) return null;
  return { ...suggestion, priceEstimate: suggestion.priceEstimate };
}

// Internal test marker only. Never accepts a card, a provider token, or client data.
export function hasRehearsalTestCard(marker: unknown, agreement: { agreementId: string }, bookingId: unknown) {
  if (typeof bookingId !== 'string' || !bookingId || !marker || typeof marker !== 'object') return false;
  return 'agreementId' in marker && marker.agreementId === agreement.agreementId
    && 'bookingId' in marker && marker.bookingId === bookingId;
}

// Only display counts and readiness flags leave the private receipt.
export function projectRehearsalTerms(row: {
  offer?: unknown; approvalRevision?: unknown; consentHistory?: unknown;
  scheduledStart?: unknown; scheduledEnd?: unknown; user_id: string; cardMarker?: unknown; bookedSuggestionId?: unknown;
}) {
  const parsed = meteredTerms.safeParse(row.offer);
  if (!parsed.success) return null;
  const offer = parsed.data;
  if (offer.approvalRevision !== row.approvalRevision || typeof row.scheduledStart !== 'string'
    || typeof row.scheduledEnd !== 'string' || Date.parse(row.scheduledStart) !== Date.parse(offer.startsAt)
    || Date.parse(row.scheduledEnd) !== Date.parse(offer.endsAt)
    || offer.rates.travelRateCentsPerMinute !== visitMeteredRates.travelRateCentsPerMinute
    || offer.rates.workRateCentsPerMinute !== visitMeteredRates.workRateCentsPerMinute) return null;
  const agreement = matchingTestMeteredConsent(row.consentHistory, row.user_id, offer);
  return { approvalRevision: offer.approvalRevision, estimateMinutes: offer.estimateMinutes,
    capMinutes: offer.capMinutes, recorded: Boolean(agreement),
    cardReady: Boolean(agreement && hasRehearsalTestCard(row.cardMarker, agreement, row.bookedSuggestionId)) };
}
