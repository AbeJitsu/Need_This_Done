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
