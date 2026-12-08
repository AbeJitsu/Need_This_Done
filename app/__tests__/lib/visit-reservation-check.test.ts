import { describe, expect, it, vi } from 'vitest';
import { checkVisitReservationNeighbors } from '@/lib/visit-reservation-check';

vi.mock('server-only', () => ({}));

const neighbor = { id: 'existing-visit', visit_scheduled_start: '2027-01-04T15:00:00Z', visit_scheduled_end: '2027-01-04T16:00:00Z' };
const slot = (start: string, end: string) => ({ start: '2027-01-04T' + start + ':00Z', end: '2027-01-04T' + end + ':00Z' });

describe('shared visit reservation checks', () => {
  it('leaves drive time plus a separate unpaid half-hour and captures the exact neighbor', () => {
    expect(checkVisitReservationNeighbors(slot('16:44', '17:44'), [neighbor], 15))
      .toMatchObject({ ok: false, status: 409, error: expect.stringContaining('separate 30-minute break') });
    expect(checkVisitReservationNeighbors(slot('16:45', '17:45'), [neighbor], 15))
      .toEqual({ ok: true, routeCheck: { neighborId: neighbor.id, start: neighbor.visit_scheduled_start, end: neighbor.visit_scheduled_end, driveMinutes: 15 } });
    expect(checkVisitReservationNeighbors(slot('16:29', '17:29'), [neighbor], 0))
      .toMatchObject({ ok: false, status: 409 });
  });
  it('fails closed for missing drive, an overlap, a full day, or invalid neighbor times', () => {
    const late = slot('17:00', '18:00');
    expect(checkVisitReservationNeighbors(late, [], undefined)).toEqual({ ok: true, routeCheck: null });
    expect(checkVisitReservationNeighbors(late, [neighbor], undefined)).toMatchObject({ ok: false, status: 409 });
    expect(checkVisitReservationNeighbors(slot('15:30', '16:30'), [neighbor], 15)).toMatchObject({ ok: false, status: 409 });
    expect(checkVisitReservationNeighbors(late, [neighbor, { ...neighbor, id: 'other' }], 15)).toMatchObject({ ok: false, status: 409 });
    expect(checkVisitReservationNeighbors(late, [{ ...neighbor, visit_scheduled_end: 'invalid' }], 15)).toMatchObject({ ok: false, status: 503 });
  });

  it('rejects malformed windows and checks the eight-hour cap even on an otherwise empty day', () => {
    expect(checkVisitReservationNeighbors({ start: 'invalid', end: slot('17:00', '18:00').end }, [], undefined))
      .toMatchObject({ ok: false, status: 503 });
    expect(checkVisitReservationNeighbors(slot('18:00', '17:00'), [], undefined))
      .toMatchObject({ ok: false, status: 503 });
    expect(checkVisitReservationNeighbors(slot('12:00', '20:01'), [], undefined))
      .toMatchObject({ ok: false, status: 409, error: expect.stringContaining('eight booked hours') });
    expect(checkVisitReservationNeighbors(slot('12:00', '20:00'), [], undefined))
      .toEqual({ ok: true, routeCheck: null });
  });

  it('accepts only the remaining booked hours after accounting for an existing visit', () => {
    expect(checkVisitReservationNeighbors(slot('16:45', '23:46'), [neighbor], 15))
      .toMatchObject({ ok: false, status: 409, error: expect.stringContaining('eight booked hours') });
    expect(checkVisitReservationNeighbors(slot('16:45', '23:45'), [neighbor], 15))
      .toMatchObject({ ok: true, routeCheck: { neighborId: neighbor.id, driveMinutes: 15 } });
  });
});
