import { z } from 'zod';
import { calculateCalmerLaborCents, CALMER_RATES } from '@/lib/calmer-public';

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
  const candidate = z.object({
    kind: z.literal('visit_request'),
    goals: z.string().min(3).max(1000),
    billingApprovalRevision: z.number().int().positive(),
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
