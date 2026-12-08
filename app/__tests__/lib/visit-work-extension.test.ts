import { describe, expect, it } from 'vitest';
import { prepareTestMeteredOffer, snapshotTestMeteredConsent } from '@/lib/visit-billing-consent';
import { decideVisitWorkExtension, prepareVisitWorkExtension } from '@/lib/visit-work-extension';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const userId = uuid(1), reference = uuid(2), bookingId = uuid(3), agreementId = uuid(4), proposalId = uuid(5);
const scheduledStart = '2026-12-08T12:00:00Z', scheduledEnd = '2026-12-08T13:00:00Z';
const startMs = Date.parse(scheduledStart);
const nowMs = startMs + 15 * 60_000;
const meteredBillingOffer = prepareTestMeteredOffer({
  estimateMinutes: { travel: 5, work: 20 }, capMinutes: { travel: 5, work: 20 },
}, { revision: 2, scope: 'Organize pantry', start: scheduledStart, end: scheduledEnd });
const context = {
  kind: 'visit_request', goals: 'Organize pantry', billingApprovalRevision: 2, meteredBillingOffer,
  customerBookedSuggestionId: bookingId, workflow: { state: 'accepted', revision: 7 },
  meteredBillingConsentHistory: [snapshotTestMeteredConsent(meteredBillingOffer, {
    userId, agreementId, consentedAt: '2026-12-08T11:45:00Z',
  })],
  meteredVisitClock: { agreementId, events: [
    { action: 'depart', atMs: startMs - 5 * 60_000, actorId: 'owner' },
    { action: 'arrive', atMs: startMs, actorId: 'owner' },
    { action: 'with_customer', atMs: startMs, actorId: 'owner' },
  ] },
};
const snapshot = { context, userId, reference, scheduledStart, scheduledEnd, nowMs };
const input = { proposalId, approvalRevision: 2, decision: 'accept' };

describe('work extension consent guard', () => {
  it('prepares a work-only amount and binds assent to the agreement, reservation and customer', () => {
    const offer = prepareVisitWorkExtension(snapshot, proposalId, 30);
    expect(offer).toMatchObject({ bookingId, agreementId, previousWorkCapMinutes: 20, nextWorkCapMinutes: 30,
      extraMaximumCents: 1000 });
    expect(decideVisitWorkExtension(snapshot, userId, offer, input)).toMatchObject({ decision: 'accept', userId });
    expect(decideVisitWorkExtension(snapshot, userId, offer, { ...input, decision: 'decline' }))
      .toMatchObject({ decision: 'decline' });
    expect(decideVisitWorkExtension(snapshot, uuid(6), offer, input)).toBeNull();
    expect(decideVisitWorkExtension(snapshot, userId, offer, { ...input, nextWorkCapMinutes: 100 })).toBeNull();
    expect(decideVisitWorkExtension(snapshot, userId, offer, { ...input, approvalRevision: 3 })).toBeNull();
    expect(decideVisitWorkExtension(snapshot, userId, { ...offer, extraMaximumCents: 1 }, input)).toBeNull();
    expect(decideVisitWorkExtension({ ...snapshot, context: { ...context, customerBookedSuggestionId: uuid(7) } },
      userId, offer, input)).toBeNull();
    expect(context.meteredBillingOffer?.capMinutes.work).toBe(20);
  });

  it('rejects a reservation overrun, retroactive work and closed visits', () => {
    expect(prepareVisitWorkExtension(snapshot, proposalId, 61)).toBeNull();
    expect(prepareVisitWorkExtension(snapshot, proposalId, 20)).toBeNull();
    const offer = prepareVisitWorkExtension(snapshot, proposalId, 30);
    expect(decideVisitWorkExtension({ ...snapshot, nowMs: startMs + 20 * 60_000 }, userId, offer, input)).toBeNull();
    expect(prepareVisitWorkExtension({ ...snapshot, context: { ...context, meteredCheckoutPreview: {} } },
      proposalId, 30)).toBeNull();
  });
});
