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

export type VisitMeterAction = typeof visitMeterActions[number];
export const visitMeterActionLabels: Record<VisitMeterAction, string> = {
  depart: 'On my way', arrive: 'Arrived', with_customer: 'With customer',
  pause: 'Pause', resume: 'Resume', checkout: 'Check out', no_answer: 'No answer',
};

export type VisitMeterSample = NonNullable<ReturnType<typeof readVisitMeter>> & { sampledAtMs: number };

// UI time is an estimate between server samples. It shows available controls
// but the server independently authorizes and timestamps every transition.
export function visitMeterDisplay(sample: VisitMeterSample, sinceSampleMs: number) {
  const delta = Math.max(0, sinceSampleMs);
  const untilContact = sample.contactByMs === null ? null : Math.max(0, sample.contactByMs - sample.sampledAtMs);
  const contactRemainingSeconds = untilContact === null ? null : Math.ceil(Math.max(0, untilContact - delta) / 1000);
  const actions: VisitMeterAction[] = [];
  const running = ['travel', 'waiting', 'with_customer'].includes(sample.stage);
  if (sample.stage === 'ready') actions.push('depart');
  else if (contactRemainingSeconds === 0 && sample.stage === 'waiting') actions.push('no_answer');
  else if (running) {
    if (sample.stage === 'travel') actions.push('arrive');
    if (sample.stage === 'waiting') actions.push('with_customer');
    if (sample.stage === 'with_customer') actions.push('checkout');
    actions.push(sample.paused ? 'resume' : 'pause');
  }
  const advance = running && !sample.paused ? Math.floor(Math.min(delta, untilContact ?? delta) / 1000) : 0;
  return { elapsedSeconds: sample.elapsedSeconds + advance, contactRemainingSeconds, actions };
}

export const visitCustomerMeterLabels = {
  on_my_way: 'On the way',
  arrived: 'Arrived',
  with_customer: 'Visit in progress',
  paused: 'Visit paused',
  visit_ended: 'Visit time ended',
  no_answer: 'Visit ended. We couldn’t connect.',
} as const;

export function visitCustomerMeterStatus(meter: ReturnType<typeof readVisitMeter>): keyof typeof visitCustomerMeterLabels | null {
  if (!meter || meter.stage === 'ready') return null;
  if (meter.stage === 'checked_out') return 'visit_ended';
  if (meter.stage === 'no_answer') return 'no_answer';
  if (meter.paused) return 'paused';
  if (meter.stage === 'travel') return 'on_my_way';
  return meter.stage === 'waiting' ? 'arrived' : 'with_customer';
}
