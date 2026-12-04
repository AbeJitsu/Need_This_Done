import { calculateCalmerLaborCents } from '@/lib/calmer-public';
import { z } from 'zod';

export const visitStates = ['received', 'under_review', 'declined', 'accepted', 'card_ready', 'in_progress', 'completed', 'canceled'] as const;
export type VisitState = typeof visitStates[number];
export const visitActions = ['review', 'decline', 'accept_test', 'card_ready_test', 'arrive_test', 'checkout_test', 'reschedule_test', 'cancel_test'] as const;
export type VisitAction = typeof visitActions[number];

const transitions: Record<VisitAction, { from: readonly VisitState[]; to: VisitState | 'unchanged' }> = {
  review: { from: ['received'], to: 'under_review' },
  decline: { from: ['received', 'under_review'], to: 'declined' },
  accept_test: { from: ['under_review'], to: 'accepted' },
  card_ready_test: { from: ['accepted'], to: 'card_ready' },
  arrive_test: { from: ['card_ready'], to: 'in_progress' },
  checkout_test: { from: ['in_progress'], to: 'completed' },
  reschedule_test: { from: ['accepted', 'card_ready'], to: 'unchanged' },
  cancel_test: { from: ['accepted', 'card_ready'], to: 'canceled' },
};
export function availableVisitActions(state: VisitState): VisitAction[] {
  return visitActions.filter(action => transitions[action].from.includes(state));
}

export const workflowSchema = z.object({
  revision: z.number().int().nonnegative(),
  state: z.enum(visitStates),
  events: z.array(z.object({ state: z.enum(visitStates), at: z.string(), actor: z.string(), action: z.enum(visitActions).optional() })),
  startedAt: z.string().optional(),
  endedAt: z.string().optional(),
  simulatedArrivalCents: z.literal(10000).optional(),
  simulatedFinalCents: z.number().int().nonnegative().optional(),
});
export type VisitWorkflow = z.infer<typeof workflowSchema>;
export function initialVisitWorkflow(now: string): VisitWorkflow {
  return { revision: 0, state: 'received', events: [{ state: 'received', at: now, actor: 'intake' }] };
}

// Pure integer-cent calculation. No provider action or charge is performed.
export function calculateVisitSettlement(startedAt: string, endedAt: string) {
  const seconds = Math.floor((Date.parse(endedAt) - Date.parse(startedAt)) / 1000);
  const laborCents = calculateCalmerLaborCents(seconds);
  if (laborCents === null) return null;
  return { billableMinutes: Math.floor(seconds / 60), laborCents, arrivalCents: 10000, finalCents: laborCents - 10000 };
}

// Explicit local simulation only. Hosted confirmation needs reviewed availability and provider behavior;
// real arrival and checkout need independently verified provider outcomes.
export function advanceTestVisit(workflow: VisitWorkflow, action: VisitAction, now: string, actor: string): VisitWorkflow | null {
  const transition = transitions[action];
  if (!transition.from.includes(workflow.state) || !Number.isFinite(Date.parse(now))) return null;
  const state = transition.to === 'unchanged' ? workflow.state : transition.to;
  const next: VisitWorkflow = { ...workflow, revision: workflow.revision + 1, state, events: [...workflow.events, { state, at: now, actor, action }] };
  if (action === 'arrive_test') {
    next.startedAt = now;
    next.simulatedArrivalCents = 10000;
  }
  if (action === 'checkout_test') {
    if (!workflow.startedAt || workflow.simulatedArrivalCents !== 10000) return null;
    const settlement = calculateVisitSettlement(workflow.startedAt, now);
    if (!settlement) return null;
    next.endedAt = now;
    next.simulatedFinalCents = settlement.finalCents;
  }
  return next;
}
