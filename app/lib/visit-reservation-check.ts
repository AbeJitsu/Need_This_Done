import 'server-only';

import type { getSupabaseAdmin } from '@/lib/supabase';
import { bookingTimeIssue, easternDayBounds, formatVisitStart, MAX_BOOKED_MINUTES_PER_DAY, MAX_VISITS_PER_DAY, VISIT_BREAK_MINUTES, visitTravelWindow } from '@/lib/visit-scheduling';

export const visitDayFull = 'That Eastern day is full: up to two visits and eight booked hours. Choose another day.';
export const visitWindowOverlap = 'That time overlaps another confirmed visit. Choose a different time.';
export const visitDriveNotVerified = 'Check the drive to or from the other visit and enter its minutes before confirming.';
const unverifiable = 'Could not verify the route. Retry before confirming.';

type Window = { start: string; end: string };
type Neighbor = { id: string; visit_scheduled_start: string; visit_scheduled_end: string };
type RouteCheck = Window & { neighborId: string; driveMinutes: number };
type ReservationCheck = { ok: true; routeCheck: RouteCheck | null }
  | { ok: false; error: string; status: 400 | 409 | 503 };

export function checkVisitReservationNeighbors(
  window: Window, neighbors: readonly Neighbor[], driveMinutes: number | undefined,
): ReservationCheck {
  const start = Date.parse(window.start);
  const end = Date.parse(window.end);
  if (![start, end].every(Number.isFinite) || end <= start) {
    return { ok: false, error: unverifiable, status: 503 };
  }
  const duration = end - start;
  const maxDuration = MAX_BOOKED_MINUTES_PER_DAY * 60_000;
  if (neighbors.length >= MAX_VISITS_PER_DAY || duration > maxDuration) {
    return { ok: false, error: visitDayFull, status: 409 };
  }
  const neighbor = neighbors[0];
  if (!neighbor) return { ok: true, routeCheck: null };

  const previousEnd = Date.parse(neighbor.visit_scheduled_end);
  const nextStart = Date.parse(neighbor.visit_scheduled_start);
  if (![previousEnd, nextStart].every(Number.isFinite) || previousEnd <= nextStart) {
    return { ok: false, error: unverifiable, status: 503 };
  }
  if (duration + previousEnd - nextStart > maxDuration) {
    return { ok: false, error: visitDayFull, status: 409 };
  }
  if (start < previousEnd && end > nextStart) return { ok: false, error: visitWindowOverlap, status: 409 };
  if (driveMinutes === undefined) {
    return { ok: false, error: visitDriveNotVerified, status: 409 };
  }
  const travel = visitTravelWindow({ start: neighbor.visit_scheduled_start, end: neighbor.visit_scheduled_end }, driveMinutes);
  if (!travel) return { ok: false, error: unverifiable, status: 503 };
  if (start < Date.parse(travel.earliestStartAfter) && end > Date.parse(travel.latestFinishBefore)) {
    const alternative = start >= previousEnd ? ' Earliest start: ' + formatVisitStart(travel.earliestStartAfter) + '.' : '';
    return {
      ok: false,
      error: 'Leave ' + driveMinutes + ' minutes of driving plus a separate ' + VISIT_BREAK_MINUTES + '-minute break.' + alternative,
      status: 409,
    };
  }
  return { ok: true, routeCheck: { neighborId: neighbor.id, start: neighbor.visit_scheduled_start, end: neighbor.visit_scheduled_end, driveMinutes } };
}

// The database triggers still own the atomic capacity, overlap and stale-route
// checks. This shared read never reserves a slot or changes a record.
export async function checkVisitReservation(db: ReturnType<typeof getSupabaseAdmin>, input: {
  reference: string; date: string; window: Window; now: number; driveMinutes?: number;
  // Existing callers distinguish suggestions; both paths use the same capacity check.
  suggesting?: boolean;
}): Promise<ReservationCheck> {
  const issue = bookingTimeIssue(input.date, input.window, input.now);
  if (issue) return { ok: false, error: issue, status: 400 };
  const bounds = easternDayBounds(input.date);
  if (!bounds) return { ok: false, error: 'Could not verify the Eastern service day.', status: 400 };
  const neighbors = await db.from('projects').select('id,visit_scheduled_start,visit_scheduled_end')
    .eq('service', 'visit-request').neq('id', input.reference)
    .gte('visit_scheduled_start', bounds.start).lt('visit_scheduled_start', bounds.end).limit(MAX_VISITS_PER_DAY);
  if (neighbors.error) return { ok: false, error: unverifiable, status: 503 };
  return checkVisitReservationNeighbors(input.window, neighbors.data ?? [], input.driveMinutes);
}
