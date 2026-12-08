import { describe, expect, it } from 'vitest';
import { prepareTestMeteredOffer, snapshotTestMeteredConsent } from '@/lib/visit-billing-consent';
import { currentExistingVisitWorkExtension, planExistingVisitWorkExtension } from '@/lib/existing-visit-work-extension';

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



const owner = { role: 'owner' as const, userId: uuid(8) };
const customer = { role: 'customer' as const, userId };
const proposal = { action: 'propose' as const, revision: 7, nextWorkCapMinutes: 30 };
const assent = { action: 'decide' as const, revision: 8, proposalId, approvalRevision: 2, decision: 'accept' as const };

describe('protected extension persistence plan', () => {
  it('binds a readback and customer decision to the current saved revision without raising the cap', () => {
    expect(planExistingVisitWorkExtension(snapshot, proposal, customer, proposalId)).toBeNull();
    const proposed = planExistingVisitWorkExtension(snapshot, proposal, owner, proposalId)!;
    expect(proposed).toMatchObject({ revision: 8, entry: { decision: null } });
    const pending = { ...snapshot, context: proposed.context };
    expect(currentExistingVisitWorkExtension(pending, 8)).toEqual({
      proposalId, approvalRevision: 2, previousWorkCapMinutes: 20, nextWorkCapMinutes: 30,
      extraMaximumCents: 1000, revision: 8,
    });
    expect(planExistingVisitWorkExtension(pending, { ...assent, revision: 7 }, customer, proposalId)).toBeNull();
    expect(planExistingVisitWorkExtension(pending, assent, owner, proposalId)).toBeNull();
    expect(planExistingVisitWorkExtension(pending, assent, { ...customer, userId: uuid(9) }, proposalId)).toBeNull();
    const accepted = planExistingVisitWorkExtension(pending, assent, customer, proposalId)!;
    expect(accepted).toMatchObject({ revision: 9, entry: { decision: { decision: 'accept', userId } } });
    expect(accepted.context.meteredBillingOffer).toEqual(context.meteredBillingOffer);
    expect(accepted.context.meteredVisitClock).toEqual(context.meteredVisitClock);
    expect(planExistingVisitWorkExtension({ ...snapshot, context: accepted.context },
      { ...proposal, revision: 9 }, owner, uuid(7))).toBeNull();
  });

  it('permits replacement after a decline but not while an active proposal exists', () => {
    const proposed = planExistingVisitWorkExtension(snapshot, proposal, owner, proposalId)!;
    const pending = { ...snapshot, context: proposed.context };
    expect(planExistingVisitWorkExtension(pending, { ...proposal, revision: 8 }, owner, uuid(7))).toBeNull();
    const declined = planExistingVisitWorkExtension(pending, { ...assent, decision: 'decline' }, customer, proposalId)!;
    expect(declined).toMatchObject({ revision: 9, entry: { decision: { decision: 'decline' } } });
    expect(planExistingVisitWorkExtension({ ...snapshot, context: declined.context },
      { ...proposal, revision: 9 }, owner, uuid(7))).toMatchObject({ revision: 10, entry: { decision: null } });
  });
});
