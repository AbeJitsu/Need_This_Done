import { z } from 'zod';
import { CALMER_OUTCOMES, calculateCalmerLaborCents } from '@/lib/calmer-public';

const categoryIds: ReadonlySet<string> = new Set(CALMER_OUTCOMES.map(outcome => outcome.id));
const preferredDate = z.string().refine(value => {
  if (!value) return true;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00Z');
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
});

export const visitRequestSchema = z.object({
  requestId: z.string().uuid(),
  categories: z.array(z.string().refine(value => categoryIds.has(value))).max(4).transform(values => [...new Set(values)].sort()),
  goals: z.string().trim().min(3).max(1000),
  minutes: z.number().int().min(60).max(480),
  date: preferredDate,
  block: z.enum(['Flexible', 'Morning', 'Afternoon', 'Full day']),
  participation: z.enum(['Flexible', 'Work together', 'Delegate agreed tasks']),
  zip: z.string().regex(/^\d{5}$/),
  serviceAddress: z.string().trim().max(200).optional(),
  name: z.string().trim().min(1).max(100),
  email: z.string().trim().max(254).email().transform(value => value.toLowerCase()),
  phone: z.string().trim().max(30).regex(/^[0-9+() .-]*$/),
  smsConsent: z.boolean(),
}).strict().refine(value => !value.smsConsent || value.phone.replace(/\D/g, '').length >= 10, { path: ['phone'], message: 'A mobile number is needed for text updates.' });

export type VisitRequest = z.infer<typeof visitRequestSchema>;

// No client-supplied price, status, customer identity or provider metadata.
export function buildVisitRequestContext(request: VisitRequest) {
  const estimate = calculateCalmerLaborCents(request.minutes * 60);
  if (estimate === null) throw new Error('Unsupported visit duration');
  return {
    kind: 'visit_request',
    version: 1,
    categories: request.categories,
    goals: request.goals,
    estimatedMinutes: request.minutes,
    estimatedLaborCents: estimate,
    rateVersion: '2026-12-02',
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
