import { buildTestMeteredCheckout, readTestMeteredCheckout } from '@/lib/visit-test-receipt';
import { readVisitMeter } from '@/lib/visit-meter';
import { visitMeteredRates } from '@/lib/visit-pricing';
import { describe, expect, it } from 'vitest';
import { buildTestVisitReceipt, readTestVisitReceipt } from '@/lib/visit-test-receipt';
import type { VisitWorkflow } from '@/lib/visit-workflow';

const visit: VisitWorkflow = {
  state: 'completed', revision: 8, events: [],
  startedAt: '2026-12-04T13:00:00.000Z', endedAt: '2026-12-04T14:15:00.000Z',
  simulatedArrivalCents: 10000, simulatedFinalCents: 1500,
};

describe('test visit receipt', () => {
  it('itemizes the arrival credit and final labor payment', () => {
    const receipt = buildTestVisitReceipt(visit, 1500);
    expect(receipt).toEqual({
      kind: 'simulated_visit_receipt', currency: 'usd', billableMinutes: 75,
      laborCents: 11500, arrivalCents: 10000, finalCents: 1500, endedAt: visit.endedAt,
    });
    expect(readTestVisitReceipt(receipt, visit)).toEqual(receipt);
  });

  it('cannot issue before checkout or project changed payment evidence', () => {
    const receipt = buildTestVisitReceipt(visit, 1500)!;
    expect(buildTestVisitReceipt({ ...visit, state: 'in_progress' }, 1500)).toBeNull();
    expect(buildTestVisitReceipt(visit, 1499)).toBeNull();
    for (const bad of [{ ...receipt, finalCents: 1499 }, { ...receipt, laborCents: 15000 },
      { ...receipt, billableMinutes: 80 }, { ...receipt, endedAt: '2026-12-04T14:16:00.000Z' },
      { ...receipt, providerReference: 'pi_Unrelated' }]) expect(readTestVisitReceipt(bad, visit)).toBeNull();
  });

  it('includes a $0 checkout line without claiming another payment occurred', () => {
    const shortVisit = { ...visit, endedAt: '2026-12-04T13:45:00.000Z', simulatedFinalCents: 0 };
    expect(buildTestVisitReceipt(shortVisit, 0)).toMatchObject({ laborCents: 10000, arrivalCents: 10000, finalCents: 0 });
  });
});


describe('fictional metered checkout', () => {
  const agreement = {
    agreementId: '00000000-0000-4000-8000-000000000001',
    userId: '00000000-0000-4000-8000-000000000002',
    approvalRevision: 2, scope: 'Fictional closet', startsAt: '2026-12-06T15:00:00.000Z', endsAt: '2026-12-06T16:00:00.000Z',
    consentedAt: '2026-12-04T18:00:00.000Z', rates: { ...visitMeteredRates, workRateCentsPerMinute: 125 },
    estimateMinutes: { travel: 4, work: 25 }, capMinutes: { travel: 5, work: 25 },
  };
  const minute = 60_000;
  const meter = readVisitMeter([
    { action: 'depart', atMs: 30 * minute }, { action: 'arrive', atMs: 38 * minute },
    { action: 'with_customer', atMs: 40 * minute }, { action: 'pause', atMs: 50 * minute },
    { action: 'resume', atMs: 55 * minute }, { action: 'checkout', atMs: 62 * minute },
  ], 70 * minute);

  it('uses frozen rates, caps travel, and excludes pauses from the itemization', () => {
    const checkout = buildTestMeteredCheckout(agreement, meter);
    expect(checkout).toMatchObject({ travelMinutes: 5, onSiteMinutes: 19, travelCents: 500, onSiteCents: 2375, totalCents: 2875 });
    expect(readTestMeteredCheckout(checkout, agreement, meter)).toEqual(checkout);
    expect(readTestMeteredCheckout({ ...checkout, totalCents: 1 }, agreement, meter)).toBeNull();
    expect(readTestMeteredCheckout(checkout, { ...agreement, agreementId: agreement.userId }, meter)).toBeNull();
  });

  it('previews only accrued travel and unpaused waiting on a no-answer visit', () => {
    const noAnswer = readVisitMeter([
      { action: 'depart', atMs: 30 * minute }, { action: 'arrive', atMs: 38 * minute },
      { action: 'pause', atMs: 42 * minute }, { action: 'resume', atMs: 47 * minute },
      { action: 'no_answer', atMs: 62 * minute },
    ], 70 * minute);
    const preview = buildTestMeteredCheckout(agreement, noAnswer);
    expect(preview).toMatchObject({ outcome: 'no_answer', endedAtMs: 58 * minute, travelMinutes: 5,
      onSiteMinutes: 15, travelCents: 500, onSiteCents: 1875, totalCents: 2375 });
    expect(readTestMeteredCheckout(preview, agreement, noAnswer)).toEqual(preview);
    expect(readTestMeteredCheckout({ ...preview, outcome: undefined }, agreement, noAnswer)).toBeNull();
    expect(readTestMeteredCheckout({ ...buildTestMeteredCheckout(agreement, meter), outcome: 'no_answer' }, agreement, meter)).toBeNull();
  });

  it('does not price an open visit', () => {
    expect(buildTestMeteredCheckout(agreement, null)).toBeNull();
    expect(buildTestMeteredCheckout(agreement, { ...meter!, stage: 'with_customer', endedAtMs: null })).toBeNull();
  });
});
