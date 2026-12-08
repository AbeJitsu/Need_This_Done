import { describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
import { pilotServiceAreaDecision } from '@/lib/visit-request-pilot';

describe('pilot service area', () => {
  it('uses explicit owner coverage and does not require maps', () => {
    expect(pilotServiceAreaDecision('34442', { CALMER_SERVICE_ZIPS: '34442, 34465' })).toBe('eligible');
    expect(pilotServiceAreaDecision('32839', { CALMER_SERVICE_ZIPS: '34442,34465' })).toBe('outside');
  });
  it('leaves blank coverage to manual review and refuses invalid configuration', () => {
    expect(pilotServiceAreaDecision('34442', {})).toBe('manual_review');
    expect(pilotServiceAreaDecision('34442', { CALMER_SERVICE_ZIPS: '34442,*' })).toBe('unavailable');
    expect(pilotServiceAreaDecision('34442', { CALMER_SERVICE_ZIPS: '34442,' })).toBe('unavailable');
  });
});
