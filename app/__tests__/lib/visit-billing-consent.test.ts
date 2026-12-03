import { describe, expect, it } from 'vitest';
import { matchingTestVisitConsent, testVisitBillingOffer, testVisitConsentInput, visitBillingAuthorization, visitBillingTermsVersion } from '@/lib/visit-billing-consent';

const userId = '00000000-0000-4000-8000-000000000004';
const reference = '00000000-0000-4000-8000-000000000001';
const scope = 'Organize the fictional closet';
const context = { kind: 'visit_request', goals: scope, billingApprovalRevision: 2, estimatedLaborCents: 1 };
const start = '2026-12-04T14:00:00+00:00', end = '2026-12-04T16:00:00+00:00';
const input = { reference, approvalRevision: 2, termsVersion: visitBillingTermsVersion, accepted: true };

describe('test visit billing consent', () => {
  it('requires explicit assent and rejects client-supplied amounts or identities', () => {
    expect(testVisitConsentInput.safeParse(input).success).toBe(true);
    for (const candidate of [{ ...input, accepted: false }, { ...input, termsVersion: 'old-terms' },
      { ...input, amount: 1 }, { ...input, userId }]) expect(testVisitConsentInput.safeParse(candidate).success).toBe(false);
  });

  it('uses the server-approved slot and scope, not the initial estimate', () => {
    expect(testVisitBillingOffer(context, start, end)).toEqual({
      approvalRevision: 2, scope, startsAt: '2026-12-04T14:00:00.000Z', endsAt: '2026-12-04T16:00:00.000Z',
      maximumLaborCents: 16000,
    });
    expect(testVisitBillingOffer(context, 'invalid', end)).toBeNull();
    expect(testVisitBillingOffer(context, start, '2026-12-04T14:59:59Z')).toBeNull();
    expect(testVisitBillingOffer({ kind: 'visit_request', goals: scope }, start, end)).toBeNull();
  });

  it('does not reuse consent for another user, approval, scope, time, or limit', () => {
    const offer = testVisitBillingOffer(context, start, end)!;
    const record = { ...offer, agreementId: reference, userId, termsVersion: visitBillingTermsVersion,
      consentedAt: '2026-12-03T15:00:00.000Z', authorization: visitBillingAuthorization };
    expect(matchingTestVisitConsent([record], userId, offer)).toEqual(record);
    expect(matchingTestVisitConsent([record], reference, offer)).toBeUndefined();
    for (const changed of [{ approvalRevision: 4 }, { scope: 'A different scope' }, { startsAt: '2026-12-04T15:00:00.000Z' },
      { maximumLaborCents: 17000 }]) expect(matchingTestVisitConsent([record], userId, { ...offer, ...changed })).toBeUndefined();
    expect(matchingTestVisitConsent([{ ...record, authorization: 'save-only' }], userId, offer)).toBeUndefined();
  });
});
