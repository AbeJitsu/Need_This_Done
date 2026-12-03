import { describe, expect, it } from 'vitest';
import { buildVisitWindow } from '@/lib/visit-scheduling';

describe('owner visit windows', () => {
  const now = Date.parse('2026-01-01T00:00:00Z');

  it('uses Eastern time and server estimated minutes in both seasons', () => {
    expect(buildVisitWindow('2026-01-02', '10:00', 157, now)).toEqual({
      start: '2026-01-02T15:00:00.000Z', end: '2026-01-02T17:37:00.000Z',
    });
    expect(buildVisitWindow('2026-07-02', '10:00', 60, now)).toEqual({
      start: '2026-07-02T14:00:00.000Z', end: '2026-07-02T15:00:00.000Z',
    });
  });

  it('rejects invalid or ambiguous times, past visits, and overnight windows', () => {
    expect(buildVisitWindow('2026-03-08', '02:30', 60, now)).toBeNull();
    expect(buildVisitWindow('2026-11-01', '01:30', 60, now)).toBeNull();
    expect(buildVisitWindow('2026-02-30', '10:00', 60, now)).toBeNull();
    expect(buildVisitWindow('2025-12-30', '10:00', 60, now)).toBeNull();
    expect(buildVisitWindow('2026-07-02', '23:30', 60, now)).toBeNull();
    expect(buildVisitWindow('2026-07-02', '10:00', 481, now)).toBeNull();
  });
});
