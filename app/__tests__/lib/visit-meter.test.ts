import { describe, expect, it } from 'vitest';
import { readVisitMeter, visitCustomerMeterStatus, visitMeterDisplay, VISIT_CONTACT_WAIT_MINUTES } from '@/lib/visit-meter';

type Events = Parameters<typeof readVisitMeter>[0];
const minute = 60_000;
const timeline = (...entries: [Events[number]['action'], number][]): Events =>
  entries.map(([action, minutes]) => ({ action, atMs: minutes * minute }));

describe('offline visit meter', () => {
  it('starts at departure and counts waiting before contact without restarting', () => {
    const events = timeline(['depart', 30], ['arrive', 45], ['with_customer', 50]);
    expect(readVisitMeter(events, 51 * minute)).toMatchObject({
      stage: 'with_customer', contactByMs: null, travelSeconds: 900, onSiteSeconds: 360, elapsedSeconds: 1260,
    });
  });

  it('does not bill paused time across arrival and freezes at checkout', () => {
    const events = timeline(['depart', 30], ['pause', 40], ['arrive', 45], ['resume', 50], ['with_customer', 51], ['checkout', 68]);
    const expected = { stage: 'checked_out', travelSeconds: 600, onSiteSeconds: 1080, elapsedSeconds: 1680, endedAtMs: 68 * minute };
    expect(readVisitMeter(events, 68 * minute)).toMatchObject(expected);
    expect(readVisitMeter(events, 80 * minute)).toMatchObject(expected);
  });

  it('uses a separate wall-clock deadline and cannot count extra waiting after it', () => {
    const pending = timeline(['depart', 30], ['arrive', 45], ['pause', 50], ['resume', 54]);
    const deadline = 45 + VISIT_CONTACT_WAIT_MINUTES;
    expect(readVisitMeter(pending, (deadline - 1) * minute)?.contactExpired).toBe(false);
    expect(readVisitMeter(pending, 80 * minute)).toMatchObject({
      stage: 'waiting', contactExpired: true, endedAtMs: null, onSiteSeconds: 16 * 60,
    });
    expect(readVisitMeter([...pending, ...timeline(['no_answer', 80])], 90 * minute)).toMatchObject({
      stage: 'no_answer', endedAtMs: deadline * minute, onSiteSeconds: 16 * 60, travelSeconds: 15 * 60,
    });
  });

  it('rejects stale, future, duplicate, and out-of-order transitions', () => {
    const waiting = timeline(['depart', 30], ['arrive', 45]);
    const cases = [
      timeline(['arrive', 30]), timeline(['depart', 30], ['depart', 30]), timeline(['depart', 31], ['arrive', 30]),
      timeline(['depart', 90]), [...waiting, ...timeline(['no_answer', 64.99])],
      [...waiting, ...timeline(['with_customer', 65])], [...waiting, ...timeline(['checkout', 55])],
      [...waiting, ...timeline(['with_customer', 50], ['checkout', 55], ['pause', 56])],
    ];
    for (const invalid of cases) expect(readVisitMeter(invalid, 80 * minute)).toBeNull();
  });
});

describe('owner meter display', () => {
  it('does not restart finished or paused clocks between server samples', () => {
    const start = 30 * minute;
    const paused = readVisitMeter(timeline(['depart', 29], ['pause', 30]), start)!;
    expect(visitMeterDisplay({ ...paused, sampledAtMs: start }, minute)).toMatchObject({
      elapsedSeconds: 60, actions: ['arrive', 'resume'],
    });
    const finished = readVisitMeter(timeline(['depart', 20], ['arrive', 23], ['with_customer', 24], ['checkout', 28]), start)!;
    expect(visitMeterDisplay({ ...finished, sampledAtMs: start }, 5 * minute)).toMatchObject({
      elapsedSeconds: 480, actions: [],
    });
  });

  it('switches to no-answer when the independent contact window ends', () => {
    const start = 30 * minute;
    const waiting = readVisitMeter(timeline(['depart', 29], ['arrive', 30]), start)!;
    expect(visitMeterDisplay({ ...waiting, sampledAtMs: start }, minute)).toMatchObject({
      contactRemainingSeconds: 19 * 60, elapsedSeconds: 120, actions: ['with_customer', 'pause'],
    });
    expect(visitMeterDisplay({ ...waiting, sampledAtMs: start }, 25 * minute)).toMatchObject({
      contactRemainingSeconds: 0, elapsedSeconds: 21 * 60, actions: ['no_answer'],
    });
  });
});

it('projects only a customer milestone and does not treat a stopped clock as paid', () => {
  const events = timeline(['depart', 2], ['arrive', 7], ['with_customer', 8], ['pause', 10], ['checkout', 11]);
  expect(visitCustomerMeterStatus(readVisitMeter(events.slice(0, 1), 15 * minute))).toBe('on_my_way');
  expect(visitCustomerMeterStatus(readVisitMeter(events.slice(0, 4), 15 * minute))).toBe('paused');
  expect(visitCustomerMeterStatus(readVisitMeter(events, 15 * minute))).toBe('visit_ended');
  expect(visitCustomerMeterStatus(readVisitMeter([], 15 * minute))).toBeNull();
});
