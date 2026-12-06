import { describe, expect, it } from 'vitest';
import { buildSuggestedVisitEstimate, readTimeSuggestion } from '@/lib/visit-time-suggestion';

describe('fictional time proposal estimate', () => {
  const slot = {
    id: '00000000-0000-4000-8000-000000000001', date: '2027-01-04', time: '10:00',
    start: '2027-01-04T15:00:00Z', end: '2027-01-04T15:30:00Z', driveMinutes: 45,
  };
  it('uses quoted travel, not appointment spacing, and keeps the old format readable', () => {
    const quote = buildSuggestedVisitEstimate(15, 30);
    expect(quote).toMatchObject({ travelMinutes: 15, workMinutes: 30, travelCents: 1500, workCents: 3000 });
    expect(readTimeSuggestion({ ...slot, priceEstimate: quote })).toMatchObject({ driveMinutes: 45, priceEstimate: quote });
    expect(readTimeSuggestion(slot)).toEqual(slot);
  });
  it('preserves zero travel and rejects invalid estimates', () => {
    expect(buildSuggestedVisitEstimate(0, 20)?.travelCents).toBe(0);
    expect(buildSuggestedVisitEstimate(-1, 20)).toBeNull();
    expect(buildSuggestedVisitEstimate(181, 20)).toBeNull();
    expect(buildSuggestedVisitEstimate(5.5, 20)).toBeNull();
    expect(buildSuggestedVisitEstimate(5, 0)).toBeNull();
  });
});
