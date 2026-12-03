import { describe, expect, it } from 'vitest';
import { advanceTestVisit, initialVisitWorkflow, calculateVisitSettlement } from '@/lib/visit-workflow';
const at = '2026-12-02T12:00:00Z';
describe('test visit lifecycle and settlement', () => {
  it('rejects arrival before card readiness and duplicate arrival', () => {
    let w = initialVisitWorkflow(at);
    expect(advanceTestVisit(w, 'arrive_test', at, 'owner')).toBeNull();
    for (const action of ['review', 'accept_test', 'card_ready_test', 'arrive_test'] as const) w = advanceTestVisit(w, action, at, 'owner')!;
    expect(w.startedAt).toBe(at);
    expect(w.simulatedArrivalCents).toBe(10000);
    expect(advanceTestVisit(w, 'arrive_test', at, 'owner')).toBeNull();
    const completed = advanceTestVisit(w, 'checkout_test', '2026-12-02T14:37:59Z', 'owner')!;
    expect(completed).toMatchObject({ state: 'completed', simulatedFinalCents: 9700, revision: 5 });
    expect(advanceTestVisit(completed, 'checkout_test', at, 'owner')).toBeNull();
  });
  it('credits first hour and rejects invalid time', () => {
    expect(calculateVisitSettlement(at, '2026-12-02T12:30:00Z')?.finalCents).toBe(0);
    expect(calculateVisitSettlement(at, '2026-12-02T13:00:59Z')?.finalCents).toBe(0);
    expect(calculateVisitSettlement(at, '2026-12-02T13:01:00Z')?.finalCents).toBe(100);
    expect(calculateVisitSettlement(at, '2026-12-02T20:01:00Z')).toBeNull();
    expect(calculateVisitSettlement(at, 'bad')).toBeNull();
  });
});
