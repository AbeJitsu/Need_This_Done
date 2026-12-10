import { describe, expect, it } from 'vitest';
import { bookingTimeIssue, buildVisitWindow, citrusDaylightWindow, easternDayBounds, easternVisitDate, visitPreferenceDateAllowed, visitTravelWindow } from '@/lib/visit-scheduling';

describe('owner visit windows', () => {
  const now = Date.parse('2026-01-01T00:00:00Z');

  it('groups visits by Eastern calendar date across UTC midnight', () => {
    expect(easternVisitDate('2026-01-02T04:59:00.000Z')).toBe('2026-01-01');
    expect(easternVisitDate('2026-01-02T05:00:00.000Z')).toBe('2026-01-02');
    expect(easternVisitDate('2026-07-02T04:00:00.000Z')).toBe('2026-07-02');
    expect(easternVisitDate('not a timestamp')).toBeNull();
  });

  it('accepts date preferences only within the Eastern planning horizon', () => {
    const justBeforeEasternMidnight = Date.parse('2026-12-10T04:59:00Z');
    const easternMidnight = Date.parse('2026-12-10T05:00:00Z');
    expect(visitPreferenceDateAllowed('2026-12-09', justBeforeEasternMidnight)).toBe(true);
    expect(visitPreferenceDateAllowed('2026-12-09', easternMidnight)).toBe(false);
    expect(visitPreferenceDateAllowed('2027-12-10', easternMidnight)).toBe(true);
    expect(visitPreferenceDateAllowed('2027-12-11', easternMidnight)).toBe(false);
    expect(visitPreferenceDateAllowed('2027-02-29', easternMidnight)).toBe(false);
    expect(visitPreferenceDateAllowed('2026-12-10', NaN)).toBe(false);
  });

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

describe('booking guardrails', () => {
  it('blocks a within-day request even in daylight until 24 real hours have passed', () => {
    const now = Date.parse('2026-07-02T14:15:00Z');
    const sameHour = { start: '2026-07-03T14:00:00.000Z', end: '2026-07-03T15:00:00.000Z' };
    expect(bookingTimeIssue('2026-07-03', sameHour, now)).toContain('24 hours');
    expect(bookingTimeIssue('2026-07-03', sameHour, now - 15 * 60_000)).toBeNull();
  });

  it('rejects invalid timestamps, reversed or empty windows, and an invalid reference clock', () => {
    const date = '2026-07-03';
    const now = Date.parse('2026-07-01T12:00:00Z');
    const valid = { start: '2026-07-03T14:00:00Z', end: '2026-07-03T15:00:00Z' };
    for (const invalid of [
      { ...valid, start: 'not a date' },
      { ...valid, end: 'not a date' },
      { start: valid.end, end: valid.start },
      { ...valid, end: valid.start },
    ]) {
      expect(bookingTimeIssue(date, invalid, now)).toContain('valid visit start and end');
    }
    expect(bookingTimeIssue(date, valid, NaN)).toContain('valid visit start and end');
  });

  it('uses seasonally different daylight and rejects a visit that ends after sunset', () => {
    const winter = citrusDaylightWindow('2026-12-20')!;
    const summer = citrusDaylightWindow('2026-06-20')!;
    expect(winter.start.slice(11, 13)).toBe('12');
    expect(summer.start.slice(11, 13)).toBe('10');
    expect(Date.parse(summer.end) - Date.parse(summer.start))
      .toBeGreaterThan(Date.parse(winter.end) - Date.parse(winter.start));
    expect(bookingTimeIssue('2026-12-20', { start: '2026-12-20T21:00:00Z', end: '2026-12-20T23:00:00Z' }, Date.parse('2026-12-01'))).toContain('daylight window');
  });

  it('uses the actual 23-hour and 25-hour Eastern days on DST transitions', () => {
    for (const [date, hours] of [['2026-03-08', 23], ['2026-11-01', 25]] as const) {
      const bounds = easternDayBounds(date)!;
      expect(Date.parse(bounds.end) - Date.parse(bounds.start)).toBe(hours * 3_600_000);
    }
  });
});

describe('manual drive-and-break spacing', () => {
  const existing = { start: '2026-07-02T14:00:00Z', end: '2026-07-02T15:00:00Z' };
  it('shows both sides of a booked visit with the estimated drive plus the separate break', () => {
    expect(visitTravelWindow(existing, 25)).toEqual({
      totalMinutes: 55,
      latestFinishBefore: '2026-07-02T13:05:00.000Z',
      earliestStartAfter: '2026-07-02T15:55:00.000Z',
    });
    expect(visitTravelWindow(existing, 0)).toMatchObject({
      totalMinutes: 30, earliestStartAfter: '2026-07-02T15:30:00.000Z',
    });
    expect(visitTravelWindow(existing, 15)).toMatchObject({
      totalMinutes: 45, earliestStartAfter: '2026-07-02T15:45:00.000Z',
    });
  });
  it('does not show a window for missing, out-of-range, fractional, or invalid estimates', () => {
    for (const minutes of [NaN, -1, 7.25, 181]) expect(visitTravelWindow(existing, minutes)).toBeNull();
    expect(visitTravelWindow({ start: existing.end, end: existing.start }, 20)).toBeNull();
    expect(visitTravelWindow({ start: 'invalid', end: existing.end }, 20)).toBeNull();
  });
});
