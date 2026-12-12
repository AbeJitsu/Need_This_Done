import 'server-only';

import { operationalVisitMode } from '@/lib/operational-visit-access';
import { operationalClockRow, projectOperationalOwnerClock } from '@/lib/operational-visit-clock';
import { readFrozenOperationalVisitCheckout } from '@/lib/operational-visit-receipt';
import { projectProtectedVisitHistory } from '@/lib/protected-visit-history';
import { customerApprovedCheckoutMode } from '@/lib/visit-payment-review';
import { workflowSchema } from '@/lib/visit-workflow';
import { z } from 'zod';

const identity = z.object({ user_id: z.uuid().nullable(), intake_context: z.record(z.string(), z.unknown()) });

/** Owner-only allowlist. Reuse the bounded history view; do not expose raw
 * context, actors, or imply a clock or payment result from a workflow state. */
export function projectOwnerOperationalVisitHistory(raw: unknown, ownerId: string, now: number) {
  const parsed = identity.safeParse(raw);
  if (!parsed.success || parsed.data.user_id === ownerId) return [];
  const { user_id: userId, intake_context: context } = parsed.data;
  if (context.kind !== 'visit_request' || context.requestMode !== operationalVisitMode
    || context.operationalHostedCardTestFixture === true || context.operationalOrdinaryCardTestEligible === true) return [];
  const workflow = workflowSchema.safeParse(context.workflow);
  if (!workflow.success) return [];
  let booked = false;
  const events = workflow.data.events.slice(-128).flatMap<{ state: string; at: string; action?: string }>(event => {
    const { state, actor, at } = event;
    if (!z.iso.datetime().safeParse(at).success || Date.parse(at) > now) return [];
    if (state === 'received' && actor === 'intake') return [{ state, at }];
    if (state === 'under_review' && actor === ownerId) return [{ state, at, action: 'review' }];
    if (state === 'declined' && actor === ownerId && event.action === 'decline') return [{ state, at, action: 'decline' }];
    if (state === 'accepted' && userId !== null && actor === userId) {
      const action = booked ? 'reschedule_test' : 'accept_test';
      booked = true;
      return [{ state, at, action }];
    }
    if (state === 'canceled' && (actor === userId || actor === ownerId)) return [{ state, at, action: 'cancel_test' }];
    return [];
  });
  const clockRow = operationalClockRow.safeParse(raw);
  const verifiedClock = clockRow.success && (workflow.data.state === 'in_progress'
    ? projectOperationalOwnerClock(clockRow.data, ownerId, now)
    : workflow.data.state === 'completed' &&
      (readFrozenOperationalVisitCheckout(clockRow.data, ownerId, now, 'no_charge') ??
        readFrozenOperationalVisitCheckout(clockRow.data, ownerId, now, customerApprovedCheckoutMode)));
  return projectProtectedVisitHistory(events, verifiedClock ? context.operationalVisitClock : null, now);
}
