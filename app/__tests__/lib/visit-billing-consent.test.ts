import { describe, expect, it } from 'vitest';
import { matchingTestVisitConsent, testVisitBillingOffer, testVisitConsentInput, visitBillingAuthorization, visitBillingTermsVersion } from '@/lib/visit-billing-consent';
import { matchingTestMeteredConsent, prepareTestMeteredOffer, readTestMeteredOffer, snapshotTestMeteredConsent, testMeteredConsentInput } from '@/lib/visit-billing-consent';
import { visitMeteredRates, visitMeteredRateVersion } from '@/lib/visit-pricing';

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

describe('fictional metered consent', () => {
  const offer = {
    approvalRevision: 2, scope, startsAt: '2026-12-04T14:00:00.000Z', endsAt: '2026-12-04T14:30:00.000Z',
    rates: { ...visitMeteredRates },
    estimateMinutes: { travel: 15, work: 30 },
    capMinutes: { travel: 20, work: 35 },
  };
  const identity = { userId, agreementId: reference, consentedAt: '2026-12-03T15:00:00.000Z' };

  it('requires yes to the correct version without accepting client-supplied rates', () => {
    const choice = { ...input, termsVersion: visitMeteredRateVersion };
    expect(testMeteredConsentInput.safeParse(choice).success).toBe(true);
    expect(testMeteredConsentInput.safeParse(input).success).toBe(false);
    expect(testMeteredConsentInput.safeParse({ ...choice, rates: offer.rates }).success).toBe(false);
    expect(testMeteredConsentInput.safeParse({ ...choice, accepted: false }).success).toBe(false);
  });

  it('builds the approved offer from server rates and the booked slot, not the browser', () => {
    const quote = { estimateMinutes: offer.estimateMinutes, capMinutes: offer.capMinutes };
    const approved = { revision: offer.approvalRevision, scope, start: offer.startsAt, end: offer.endsAt };
    expect(prepareTestMeteredOffer(quote, approved)).toEqual(offer);
    expect(prepareTestMeteredOffer({ ...quote, capMinutes: { travel: 14, work: 35 } }, approved)).toBeNull();
  });

  it('keeps the agreed rates and limits if the defaults or draft change', () => {
    const editable = { ...offer, rates: { ...offer.rates }, capMinutes: { ...offer.capMinutes } };
    const saved = snapshotTestMeteredConsent(editable, identity);
    editable.rates.workRateCentsPerMinute += 25;
    editable.capMinutes.travel += 5;
    expect(saved?.rates.workRateCentsPerMinute).toBe(100);
    expect(saved?.capMinutes.travel).toBe(20);
    expect(matchingTestMeteredConsent([saved], userId, offer)).toEqual(saved);
    expect(matchingTestMeteredConsent([saved], userId, editable)).toBeUndefined();
    expect(matchingTestMeteredConsent([saved], reference, offer)).toBeUndefined();
    expect(matchingTestMeteredConsent([saved], userId, { ...offer, approvalRevision: 3 })).toBeUndefined();
    expect(matchingTestMeteredConsent([saved, saved], userId, offer)).toBeUndefined();
  });

  it('binds the metered terms to the saved scope, revision and slot while denying the legacy offer', () => {
    const saved = { ...context, meteredBillingOffer: offer };
    expect(readTestMeteredOffer(saved, start, '2026-12-04T14:30:00+00:00')).toEqual(offer);
    expect(readTestMeteredOffer(saved, start, end)).toBeNull();
    expect(readTestMeteredOffer({ ...saved, billingApprovalRevision: 3 }, start, offer.endsAt)).toBeNull();
    expect(readTestMeteredOffer({ ...saved, goals: 'Different task' }, start, offer.endsAt)).toBeNull();
    expect(testVisitBillingOffer(saved, start, end)).toBeNull();
  });

  it('rejects invalid terms and never accepts historical consent as metered approval', () => {
    expect(snapshotTestMeteredConsent({ ...offer, endsAt: offer.startsAt }, identity)).toBeNull();
    expect(snapshotTestMeteredConsent({ ...offer, capMinutes: { travel: 1, work: 20 } }, identity)).toBeNull();
    expect(snapshotTestMeteredConsent({ ...offer, rates: { ...offer.rates, version: 'unknown' } }, identity)).toBeNull();
    expect(snapshotTestMeteredConsent({ ...offer, rates: { ...offer.rates, workRateCentsPerMinute: Number.MAX_SAFE_INTEGER } }, identity)).toBeNull();
    expect(matchingTestMeteredConsent([{ ...testVisitBillingOffer(context, start, end), ...identity, termsVersion: visitBillingTermsVersion }], userId, offer)).toBeUndefined();
    expect(matchingTestVisitConsent([snapshotTestMeteredConsent(offer, identity)], userId, testVisitBillingOffer(context, start, end)!)).toBeUndefined();
  });
});
