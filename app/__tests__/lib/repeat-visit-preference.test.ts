import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { saveRepeatVisitPreference, takeRepeatVisitPreference } from '@/lib/repeat-visit-preference';

const preference = { date: '2027-01-15', preferredTime: '10:30' };

describe('tab-local repeat visit preference', () => {
  const values = new Map();
  beforeEach(() => {
    values.clear();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2027-01-14T18:00:00Z'));
    vi.stubGlobal('window', { sessionStorage: {
      getItem: (key: string) => values.get(key),
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    } });
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

  it('hands off only the valid preference once', () => {
    saveRepeatVisitPreference(preference);
    expect(takeRepeatVisitPreference()).toEqual(preference);
    expect(takeRepeatVisitPreference()).toBeNull();
    saveRepeatVisitPreference({ date: '2027-01-15', preferredTime: '' });
    expect(takeRepeatVisitPreference()).toEqual({ date: '2027-01-15', preferredTime: '' });
  });

  it('ignores invalid, past, expired or inaccessible data', () => {
    for (const choice of [{ ...preference, preferredTime: '24:00' }, { ...preference, date: '2027-02-30' },
      { ...preference, date: '2027-01-13' }]) {
      saveRepeatVisitPreference(choice);
      expect(takeRepeatVisitPreference()).toBeNull();
    }
    saveRepeatVisitPreference(preference);
    vi.setSystemTime(new Date('2027-01-14T18:11:00Z'));
    expect(takeRepeatVisitPreference()).toBeNull();
    vi.stubGlobal('window', {});
    expect(() => saveRepeatVisitPreference(preference)).not.toThrow();
    expect(takeRepeatVisitPreference()).toBeNull();
  });
});
