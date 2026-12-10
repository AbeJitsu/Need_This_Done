const zone = 'America/New_York';
const visitHorizonMs = 365 * 86_400_000;
const easternClock = new Intl.DateTimeFormat('en-US', {
  timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const easternDisplay = new Intl.DateTimeFormat('en-US', {
  timeZone: zone, month: 'short', day: 'numeric', year: 'numeric',
  hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
});

function localParts(stamp: number) {
  const parts = Object.fromEntries(easternClock.formatToParts(stamp).map(part => [part.type, part.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}

export function easternVisitDate(stamp: string): string | null {
  const timestamp = Date.parse(stamp);
  return Number.isFinite(timestamp) ? localParts(timestamp).date : null;
}

export function formatVisitStart(stamp: string): string {
  return easternDisplay.format(new Date(stamp));
}

// The browser sends the owner's intended Eastern wall time, not its
// own time zone. Accept only a unique round trip; DST gaps/folds fail.
export function buildVisitWindow(date: string, time: string, minutes: unknown, now: number) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return null;
  if (typeof minutes !== 'number' || !Number.isInteger(minutes) || minutes < MIN_VISIT_RESERVATION_MINUTES || minutes > MAX_BOOKED_MINUTES_PER_DAY) return null;
  const provisional = Date.parse(`${date}T${time}:00.000Z`);
  if (!Number.isFinite(provisional) || !Number.isFinite(now)) return null;
  const candidates = [4, 5].map(offset => provisional + offset * 3_600_000).filter(stamp => {
    const local = localParts(stamp);
    return local.date === date && local.time === time;
  });
  if (candidates.length !== 1) return null;
  const start = candidates[0];
  const end = start + minutes * 60_000;
  if (start <= now || start > now + visitHorizonMs || localParts(end - 1).date !== date) return null;
  return { start: new Date(start).toISOString(), end: new Date(end).toISOString() };
}

export const MIN_VISIT_RESERVATION_MINUTES = 60;
// Keep in sync with the authoritative database guard in migration 119.
export const MAX_VISITS_PER_DAY = 2;
export const MAX_BOOKED_MINUTES_PER_DAY = 8 * 60;
export const VISIT_NOTICE_HOURS = 24;
export const VISIT_BREAK_MINUTES = 30;
export const MAX_DRIVE_MINUTES = 180;

export function minutesBetweenVisits(driveMinutes: number): number | null {
  return Number.isInteger(driveMinutes) && driveMinutes >= 0 && driveMinutes <= MAX_DRIVE_MINUTES
    ? driveMinutes + VISIT_BREAK_MINUTES : null;
}

// This is only the spacing around one adjacent appointment. The schedule
// still has to pass daylight, notice, capacity, and a fresh database check.
export function visitTravelWindow(neighbor: { start: string; end: string }, driveMinutes: number) {
  const start = Date.parse(neighbor.start);
  const end = Date.parse(neighbor.end);
  const totalMinutes = minutesBetweenVisits(driveMinutes);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || totalMinutes === null) return null;
  const gap = totalMinutes * 60_000;
  return {
    totalMinutes,
    latestFinishBefore: new Date(start - gap).toISOString(),
    earliestStartAfter: new Date(end + gap).toISOString(),
  };
}

// NOAA's fractional-year equations, at a fixed central Citrus County
// reference point. Conservative edge rounding; this is not a weather forecast.
// https://gml.noaa.gov/grad/solcalc/solareqns.PDF
export function citrusDaylightWindow(date: string) {
  const midnight = Date.parse(`${date}T00:00:00.000Z`);
  if (!Number.isFinite(midnight) || new Date(midnight).toISOString().slice(0, 10) !== date) return null;
  const year = new Date(midnight).getUTCFullYear();
  const yearStart = Date.UTC(year, 0, 1);
  const days = (Date.UTC(year + 1, 0, 1) - yearStart) / 86_400_000;
  const gamma = 2 * Math.PI * ((midnight - yearStart) / 86_400_000) / days;
  const eqTime = 229.18 * (0.000075 + 0.001868 * Math.cos(gamma) - 0.032077 * Math.sin(gamma)
    - 0.014615 * Math.cos(2 * gamma) - 0.040849 * Math.sin(2 * gamma));
  const declination = 0.006918 - 0.399912 * Math.cos(gamma) + 0.070257 * Math.sin(gamma)
    - 0.006758 * Math.cos(2 * gamma) + 0.000907 * Math.sin(2 * gamma)
    - 0.002697 * Math.cos(3 * gamma) + 0.001480 * Math.sin(3 * gamma);
  const rad = Math.PI / 180;
  const lat = 28.85 * rad;
  const longitude = -82.45;
  const cosAngle = (Math.cos(90.833 * rad) - Math.sin(lat) * Math.sin(declination))
    / (Math.cos(lat) * Math.cos(declination));
  if (cosAngle < -1 || cosAngle > 1) return null;
  const halfDayMinutes = 4 * Math.acos(cosAngle) / rad;
  const noon = 720 - 4 * longitude - eqTime;
  return {
    start: new Date(midnight + Math.ceil(noon - halfDayMinutes + 5) * 60_000).toISOString(),
    end: new Date(midnight + Math.floor(noon + halfDayMinutes - 5) * 60_000).toISOString(),
  };
}

export function easternDayBounds(date: string) {
  const midnight = Date.parse(`${date}T00:00:00.000Z`);
  if (!Number.isFinite(midnight) || new Date(midnight).toISOString().slice(0, 10) !== date) return null;
  const localMidnight = (utc: number) => [4, 5]
    .map(hours => utc + hours * 3_600_000)
    .find(stamp => localParts(stamp).time === '00:00');
  const start = localMidnight(midnight);
  const end = localMidnight(midnight + 86_400_000);
  return start === undefined || end === undefined ? null : {
    start: new Date(start).toISOString(), end: new Date(end).toISOString(),
  };
}

// A date preference is not an appointment. Apply the same outer planning
// horizon while accepting the current Eastern calendar date without a slot.
export function visitPreferenceDateAllowed(date: string, now: number) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(now) || !Number.isFinite(new Date(now + visitHorizonMs).getTime())) return false;
  const day = easternDayBounds(date);
  return day !== null && Date.parse(day.end) > now && date <= localParts(now + visitHorizonMs).date;
}

export function bookingTimeIssue(date: string, slot: { start: string; end: string }, now: number) {
  const start = Date.parse(slot.start);
  const end = Date.parse(slot.end);
  if (![start, end, now].every(Number.isFinite) || end <= start) {
    return 'Choose a valid visit start and end.';
  }
  if (start < now + VISIT_NOTICE_HOURS * 3_600_000) {
    return 'Choose a start at least 24 hours from now.';
  }
  const daylight = citrusDaylightWindow(date);
  if (!daylight || start < Date.parse(daylight.start) || end > Date.parse(daylight.end)) {
    return daylight
      ? `Choose a time entirely within the daylight window: ${formatVisitStart(daylight.start)} to ${formatVisitStart(daylight.end)}.`
      : 'Daylight could not be verified. Choose another day.';
  }
  return null;
}
