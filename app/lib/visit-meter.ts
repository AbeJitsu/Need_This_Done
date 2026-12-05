// Version 2 offline clock. Only trusted server event times should reach this
// reducer when the existing owner workflow and revision guard are wired.
export const VISIT_CONTACT_WAIT_MINUTES = 20;
const contactWaitMs = VISIT_CONTACT_WAIT_MINUTES * 60_000;

export const visitMeterActions = ['depart', 'arrive', 'with_customer', 'pause', 'resume', 'checkout', 'no_answer'] as const;
type MeterEvent = { action: typeof visitMeterActions[number]; atMs: number };
type MeterStage = 'ready' | 'travel' | 'waiting' | 'with_customer' | 'checked_out' | 'no_answer';

const isTime = (value: number) => Number.isSafeInteger(value) && value >= 0
  && value <= Number.MAX_SAFE_INTEGER - contactWaitMs;

// Replay after refresh; read calls and timeouts do not write events or charge.
export function readVisitMeter(events: readonly MeterEvent[], nowMs: number) {
  if (!isTime(nowMs)) return null;
  let stage: MeterStage = 'ready';
  let lastAtMs = 0;
  let paused = false;
  let contactByMs: number | null = null;
  let endedAtMs: number | null = null;
  let travelMs = 0;
  let onSiteMs = 0;

  function accrue(untilMs: number) {
    if (paused) return;
    const ms = Math.max(0, (contactByMs === null ? untilMs : Math.min(untilMs, contactByMs)) - lastAtMs);
    if (stage === 'travel') travelMs += ms;
    if (stage === 'waiting' || stage === 'with_customer') onSiteMs += ms;
  }

  for (const { action, atMs } of events) {
    if (!isTime(atMs) || atMs < lastAtMs || atMs > nowMs
      || stage === 'checked_out' || stage === 'no_answer') return null;
    accrue(atMs);
    if (contactByMs !== null && atMs >= contactByMs && action !== 'no_answer') return null;

    switch (action) {
      case 'depart':
        if (stage !== 'ready') return null;
        stage = 'travel';
        break;
      case 'arrive':
        if (stage !== 'travel') return null;
        stage = 'waiting';
        contactByMs = atMs + contactWaitMs;
        break;
      case 'with_customer':
        if (stage !== 'waiting') return null;
        stage = 'with_customer';
        contactByMs = null;
        break;
      case 'pause':
        if (stage === 'ready' || paused) return null;
        paused = true;
        break;
      case 'resume':
        if (!paused) return null;
        paused = false;
        break;
      case 'checkout':
        if (stage !== 'with_customer') return null;
        stage = 'checked_out';
        endedAtMs = atMs;
        paused = false;
        break;
      case 'no_answer':
        if (stage !== 'waiting' || contactByMs === null || atMs < contactByMs) return null;
        stage = 'no_answer';
        endedAtMs = contactByMs;
        contactByMs = null;
        paused = false;
        break;
      default:
        return null;
    }
    lastAtMs = atMs;
  }

  accrue(nowMs);
  return {
    stage, paused, contactByMs, endedAtMs,
    contactExpired: contactByMs !== null && nowMs >= contactByMs,
    travelSeconds: Math.floor(travelMs / 1000),
    onSiteSeconds: Math.floor(onSiteMs / 1000),
    elapsedSeconds: Math.floor((travelMs + onSiteMs) / 1000),
  };
}
