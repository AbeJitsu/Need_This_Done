import { describe, expect, it } from 'vitest';
import { calculateCalmerLaborCents } from '@/lib/calmer-public';
import { calculateMeteredVisit, estimateMeteredVisit, visitMeteredRates } from '@/lib/visit-pricing';

describe('candidate per-minute travel and work pricing', () => {
  it.each([[20, 4000], [30, 5000], [45, 6500], [60, 8000]])('quotes 20 travel minutes and %i work minutes', (work, totalCents) => {
    expect(estimateMeteredVisit(visitMeteredRates, { travel: 20, work })).toMatchObject({ travelCents: 2000, totalCents });
  });

  it('uses only completed minutes and charges less when travel is shorter', () => {
    expect(calculateMeteredVisit(visitMeteredRates, { travel: 20, work: 30 }, { travelSeconds: 15 * 60 + 59, workSeconds: 30 * 60 + 1 }))
      .toEqual({ travelCents: 1500, workCents: 3000, totalCents: 4500, minutes: { travel: 15, work: 30 }, travelOverCap: false, workOverCap: false });
  });

  it('honors frozen rates and caps when the trip or work runs long', () => {
    const rates = { ...visitMeteredRates, travelRateCentsPerMinute: 75 };
    const capped = calculateMeteredVisit(rates, { travel: 20, work: 30 }, { travelSeconds: 27 * 60, workSeconds: 40 * 60 });
    expect(capped).toMatchObject({ travelCents: 1500, workCents: 3000, totalCents: 4500, travelOverCap: true, workOverCap: true });
  });

  it('allows zero eligible time and rejects unsupported or invalid values', () => {
    const approved = { travel: 20, work: 30 };
    expect(calculateMeteredVisit(visitMeteredRates, approved, { travelSeconds: 0, workSeconds: 59 })).toMatchObject({ totalCents: 0 });
    expect(estimateMeteredVisit({ ...visitMeteredRates, version: 'visit-labor-v1' }, approved)).toBeNull();
    expect(estimateMeteredVisit(visitMeteredRates, { ...approved, work: Number.MAX_SAFE_INTEGER })).toBeNull();
    expect(estimateMeteredVisit(visitMeteredRates, { ...approved, travel: -1 })).toBeNull();
    expect(calculateMeteredVisit(visitMeteredRates, approved, { travelSeconds: NaN, workSeconds: 30 })).toBeNull();
  });

  it('keeps the earlier preview unchanged', () => {
    expect(calculateCalmerLaborCents(45 * 60)).toBe(10000);
    expect(calculateCalmerLaborCents(61 * 60)).toBe(10100);
  });
});
