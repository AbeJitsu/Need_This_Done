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
  it('only moves or cancels pre-arrival visits without changing card readiness or billing', () => {
    let w = initialVisitWorkflow(at);
    expect(advanceTestVisit(w, 'cancel_test', at, 'owner')).toBeNull();
    for (const action of ['review', 'accept_test', 'card_ready_test', 'reschedule_test'] as const) w = advanceTestVisit(w, action, at, 'owner')!;
    expect(w).toMatchObject({ state: 'card_ready', revision: 4 });
    expect(w.simulatedArrivalCents).toBeUndefined();
    const canceled = advanceTestVisit(w, 'cancel_test', at, 'owner')!;
    expect(canceled).toMatchObject({ state: 'canceled', revision: 5 });
    expect(advanceTestVisit(canceled, 'arrive_test', at, 'owner')).toBeNull();
    expect(advanceTestVisit(canceled, 'reschedule_test', at, 'owner')).toBeNull();
    const arrived = advanceTestVisit(w, 'arrive_test', at, 'owner')!;
    expect(advanceTestVisit(arrived, 'cancel_test', at, 'owner')).toBeNull();
    expect(advanceTestVisit(arrived, 'reschedule_test', at, 'owner')).toBeNull();
  });
  it('credits first hour and rejects invalid time', () => {
    expect(calculateVisitSettlement(at, '2026-12-02T12:30:00Z')?.finalCents).toBe(0);
    expect(calculateVisitSettlement(at, '2026-12-02T13:00:59Z')?.finalCents).toBe(0);
    expect(calculateVisitSettlement(at, '2026-12-02T13:01:00Z')?.finalCents).toBe(100);
    expect(calculateVisitSettlement(at, '2026-12-02T20:01:00Z')).toBeNull();
    expect(calculateVisitSettlement(at, 'bad')).toBeNull();
  });
});
