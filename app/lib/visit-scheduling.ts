const zone = 'America/New_York';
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

export function formatVisitStart(stamp: string): string {
  return easternDisplay.format(new Date(stamp));
}

// The browser sends the owner's intended Eastern wall time, not its
// own time zone. Accept only a unique round trip; DST gaps/folds fail.
export function buildVisitWindow(date: string, time: string, minutes: unknown, now: number) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return null;
  if (typeof minutes !== 'number' || !Number.isInteger(minutes) || minutes < 60 || minutes > 480) return null;
  const provisional = Date.parse(`${date}T${time}:00.000Z`);
  if (!Number.isFinite(provisional) || !Number.isFinite(now)) return null;
  const candidates = [4, 5].map(offset => provisional + offset * 3_600_000).filter(stamp => {
    const local = localParts(stamp);
    return local.date === date && local.time === time;
  });
  if (candidates.length !== 1) return null;
  const start = candidates[0];
  const end = start + minutes * 60_000;
  if (start <= now || start > now + 365 * 86_400_000 || localParts(end - 1).date !== date) return null;
  return { start: new Date(start).toISOString(), end: new Date(end).toISOString() };
}
