import { z } from 'zod';
import { CALMER_OUTCOMES, CALMER_RATES, calculateCalmerLaborCents } from '@/lib/calmer-public';
import { estimateMeteredVisit, visitEstimateSettings, visitMeteredRates } from '@/lib/visit-pricing';

const categoryIds: ReadonlySet<string> = new Set(CALMER_OUTCOMES.map(outcome => outcome.id));
const preferredDate = z.string().refine(value => {
  if (!value) return true;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00Z');
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
});

const visitRequestFields = z.object({
  requestId: z.string().uuid(),
  categories: z.array(z.string().refine(value => categoryIds.has(value))).max(4).transform(values => [...new Set(values)].sort()),
  goals: z.string().trim().min(3).max(1000),
  minutes: z.number().int().min(1).max(visitEstimateSettings.maxWorkMinutes),
  date: preferredDate,
  block: z.enum(['Flexible', 'Morning', 'Afternoon', 'Full day']),
  participation: z.enum(['Flexible', 'Work together', 'Delegate agreed tasks']),
  zip: z.string().regex(/^\d{5}$/),
  serviceAddress: z.string().trim().max(200).optional(),
  name: z.string().trim().min(1).max(100),
  email: z.string().trim().max(254).email().transform(value => value.toLowerCase()),
  phone: z.string().trim().max(30).regex(/^[0-9+() .-]*$/),
  smsConsent: z.boolean(),
});

export const meteredVisitRequestSchema = visitRequestFields.strict().refine(value => !value.smsConsent || value.phone.replace(/\D/g, '').length >= 10, { path: ['phone'], message: 'A mobile number is needed for text updates.' });

// The first contact requires an email and ZIP, never an address or number.
const requestOnlyExcluded = { serviceAddress: true, phone: true, smsConsent: true } as const;
const requestOnlyFields = visitRequestFields.omit(requestOnlyExcluded).strict();
export const requestOnlyVisitRequestSchema = requestOnlyFields.transform(value => ({
  ...value, serviceAddress: undefined, phone: '', smsConsent: false,
}));

export const visitPreferredClockTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const operationalVisitRequestSchema = requestOnlyFields.extend({
  preferredTime: visitPreferredClockTime.optional(),
}).refine(value => value.preferredTime === undefined || Boolean(value.date), {
  path: ['preferredTime'], message: 'Choose a date with a specific time.',
}).transform(value => ({ ...value, serviceAddress: undefined, phone: '', smsConsent: false }));
export type OperationalVisitRequest = z.infer<typeof operationalVisitRequestSchema>;

export const visitRequestSchema = meteredVisitRequestSchema.refine(request => request.minutes >= CALMER_RATES.includedMinutes, { path: ['minutes'] });
export type VisitRequest = z.infer<typeof meteredVisitRequestSchema>;
export const requestOnlyRehearsalMode = 'request_only_rehearsal';
export const requestOnlyPilotMode = 'request_only_pilot';

export function readManualVisitFollowUp(value: unknown) {
  const parsed = z.iso.datetime().safeParse(value);
  return parsed.success ? parsed.data : null;
}

// No client-supplied price, status, customer identity or provider metadata.
export function buildVisitRequestContext(request: VisitRequest, metered = false) {
  // Travel is an example in the browser until the owner quotes the route.
  const estimate = metered ? estimateMeteredVisit(visitMeteredRates, { travel: 0, work: request.minutes })?.workCents
    : calculateCalmerLaborCents(request.minutes * 60);
  if (estimate == null) throw new Error('Unsupported visit duration');
  return {
    kind: 'visit_request',
    version: 1,
    categories: request.categories,
    goals: request.goals,
    estimatedMinutes: request.minutes,
    estimatedLaborCents: estimate,
    rateVersion: metered ? visitMeteredRates.version : '2026-12-02',
    preferredDate: request.date || null,
    preferredBlock: request.block,
    participation: request.participation,
    serviceZip: request.zip,
    serviceAddress: request.serviceAddress || null,
    phone: request.phone || null,
    smsConsent: request.smsConsent,
    smsConsentVersion: request.smsConsent ? 'visit-text-test-v1' : null,
  } as const;
}
