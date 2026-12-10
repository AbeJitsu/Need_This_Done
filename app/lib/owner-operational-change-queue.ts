import 'server-only';

import { z } from 'zod';
import { withTimeout, TIMEOUT_LIMITS } from '@/lib/api-timeout';
import { operationalVisitMode } from '@/lib/operational-visit-access';
import { operationalVisitChangeSettings } from '@/lib/operational-visit-change';
import { getSupabaseAdmin } from '@/lib/supabase';
import { readPendingVisitChange } from '@/lib/visit-change-request';

const maxItems = 10;
const rowsSchema = z.array(z.object({
  id: z.uuid(),
  user_id: z.uuid(),
  visit_scheduled_start: z.iso.datetime({ offset: true }),
  visit_change_request: z.unknown(),
  request_mode: z.literal(operationalVisitMode),
  workflow_state: z.literal('accepted'),
  payment_mode: z.literal('no_charge'),
  operational_clock: z.null(),
})).max(maxItems + 1);

/** Bounded owner-only scan across dates. Return no identity or preferred time. */
export async function readOwnerOperationalChangeQueue(ownerId: string, now: number) {
  const settings = operationalVisitChangeSettings();
  if (!settings || settings.ownerId !== ownerId || !z.uuid().safeParse(ownerId).success || !Number.isSafeInteger(now)) return null;
  try {
    const saved = await withTimeout(Promise.resolve(getSupabaseAdmin().from('projects')
      .select('id,user_id,visit_scheduled_start,visit_change_request,request_mode:intake_context->>requestMode,workflow_state:intake_context->workflow->>state,payment_mode:intake_context->>operationalBookingPaymentMode,operational_clock:intake_context->operationalVisitClock')
      .eq('service', 'visit-request').eq('status', 'submitted')
      .eq('intake_context->>requestMode', operationalVisitMode).eq('intake_context->workflow->>state', 'accepted')
      .eq('intake_context->>operationalBookingPaymentMode', 'no_charge')
      .not('user_id', 'is', null).neq('user_id', ownerId)
      .is('intake_context->>operationalVisitClock', null).not('visit_change_request', 'is', null)
      .gt('visit_scheduled_start', new Date(now).toISOString())
      .order('visit_scheduled_start').order('id').limit(maxItems + 1)),
    TIMEOUT_LIMITS.DATABASE, 'Read upcoming private appointment changes');
    const rows = rowsSchema.safeParse(saved.data);
    if (saved.error || !rows.success) return null;
    const items = [];
    for (const row of rows.data) {
      const pending = readPendingVisitChange(row.visit_change_request);
      if (row.user_id === ownerId || Date.parse(row.visit_scheduled_start) <= now || !pending
        || Date.parse(pending.requestedAt) > now) return null;
      items.push({ reference: row.id, startsAt: row.visit_scheduled_start, kind: pending.kind });
    }
    return { items: items.slice(0, maxItems), hasMore: items.length > maxItems };
  } catch {
    return null;
  }
}
