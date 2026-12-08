import { z } from 'zod';
import { visitMeterActions } from '@/lib/visit-meter';

const meterLabels = {
  depart: 'On my way',
  arrive: 'Arrived',
  with_customer: 'With customer',
  pause: 'Paused',
  resume: 'Resumed',
  checkout: 'Checked out',
  no_answer: 'No answer recorded',
} as const;

const workflowLabels = {
  review: 'Request reviewed',
  decline: 'Unbooked request closed',
  accept_test: 'Time booked',
  reschedule_test: 'Booking moved',
  cancel_test: 'Booking canceled',
} as const;

const workflowKinds = ['review', 'decline', 'accept_test', 'reschedule_test', 'cancel_test'] as const;
const eventKinds = ['request_received', ...workflowKinds, ...visitMeterActions] as const;
export type ProtectedVisitHistoryKind = typeof eventKinds[number];
export const protectedVisitHistoryLabels: Record<ProtectedVisitHistoryKind, string> = {
  request_received: 'Request received', ...workflowLabels, ...meterLabels,
};

const historyLimit = 12;
export const protectedVisitHistory = z.array(z.object({
  kind: z.enum(eventKinds), at: z.iso.datetime(),
}).strict()).max(historyLimit);
const customerKinds = ['request_received', 'accept_test', 'reschedule_test', 'checkout', 'no_answer'] as const;
export const protectedCustomerVisitHistory = z.array(z.object({
  kind: z.enum(customerKinds), at: z.iso.datetime(),
}).strict()).max(historyLimit);
export type ProtectedCustomerVisitHistory = z.infer<typeof protectedCustomerVisitHistory>;

type History = z.infer<typeof protectedVisitHistory>;
const workflowEntry = z.object({ state: z.string(), at: z.iso.datetime(), action: z.enum(workflowKinds).optional() });

// Reuse saved events without returning actor/account IDs, notes, or raw JSON.
function savedVisitMilestones(workflow: unknown, verifiedMeter: unknown, now: number): History {
  const history: History = [];
  if (Array.isArray(workflow)) {
    for (const entry of workflow.slice(-128)) {
      const parsed = workflowEntry.safeParse(entry);
      if (!parsed.success || Date.parse(parsed.data.at) > now) continue;
      const kind = parsed.data.action ?? (parsed.data.state === 'received' ? 'request_received' : null);
      if (kind) history.push({ kind, at: parsed.data.at });
    }
  }
  const meter = z.object({ events: z.array(z.object({
    action: z.enum(visitMeterActions), atMs: z.number().int().nonnegative(),
  })).max(128) }).safeParse(verifiedMeter);
  if (meter.success) {
    for (const event of meter.data.events) {
      if (event.atMs <= now && event.atMs <= 8.64e15) {
        history.push({ kind: event.action, at: new Date(event.atMs).toISOString() });
      }
    }
  }
  return history.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

export function projectProtectedVisitHistory(workflow: unknown, verifiedMeter: unknown, now: number): History {
  return savedVisitMilestones(workflow, verifiedMeter, now).slice(-historyLimit);
}

// The customer sees saved milestones, never the owner's exact departure,
// intermediate clock events, operator notes, or account identifiers.
export function projectProtectedCustomerVisitHistory(workflow: unknown, verifiedMeter: unknown, now: number): ProtectedCustomerVisitHistory {
  const schema = protectedCustomerVisitHistory.element;
  return savedVisitMilestones(workflow, verifiedMeter, now).flatMap(milestone => {
    const parsed = schema.safeParse(milestone);
    return parsed.success ? [parsed.data] : [];
  }).slice(-historyLimit);
}
