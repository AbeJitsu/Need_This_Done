import 'server-only';

import { z } from 'zod';
import { TIMEOUT_LIMITS, withTimeout } from '@/lib/api-timeout';
import { operationalVisitMode } from '@/lib/operational-visit-access';
import { operationalVisitChangeSettings } from '@/lib/operational-visit-change';
import { operationalOwnerInboxSettings } from '@/lib/owner-visit-request-queue';
import { protectedVisitNoticeAtRevision } from '@/lib/protected-visit-notice-intents';
import { getSupabaseAdmin } from '@/lib/supabase';
import { workflowSchema } from '@/lib/visit-workflow';

const limit = 25;
const rowSchema = z.object({
  id: z.uuid(), name: z.string().trim().max(120).nullable(), workflow: workflowSchema,
  protectedNoticeIntents: z.unknown(),
});

export async function readOwnerCanceledVisits(ownerId: string): Promise<
  | { outcome: 'disabled' | 'unavailable' }
  | { outcome: 'ready'; visits: { reference: string; name: string | null; canceledAt: string }[] }
> {
  if (operationalOwnerInboxSettings()?.ownerId !== ownerId || operationalVisitChangeSettings()?.ownerId !== ownerId) {
    return { outcome: 'disabled' };
  }
  try {
    const rows = await withTimeout(Promise.resolve(getSupabaseAdmin().from('projects')
      .select('id,name,workflow:intake_context->workflow,protectedNoticeIntents:intake_context->protectedNoticeIntents')
      .eq('service', 'visit-request').eq('status', 'submitted').eq('intake_context->>requestMode', operationalVisitMode)
      .eq('intake_context->workflow->>state', 'canceled')
      .is('visit_scheduled_start', null).is('visit_scheduled_end', null).is('visit_change_request', null)
      .order('updated_at', { ascending: false }).order('id', { ascending: false }).limit(limit)),
    TIMEOUT_LIMITS.DATABASE, 'Read recent canceled visits');
    if (rows.error || !rows.data) return { outcome: 'unavailable' };
    const visits = rows.data.flatMap(row => {
      const result = rowSchema.safeParse(row);
      if (!result.success) return [];
      const saved = result.data;
      const event = saved.workflow.events.at(-1);
      if (saved.workflow.state !== 'canceled' || event?.state !== 'canceled' || event.actor !== ownerId
        || !Number.isFinite(Date.parse(event.at))
        || protectedVisitNoticeAtRevision(saved, saved.workflow.revision)?.event !== 'canceled') return [];
      return [{ reference: saved.id, name: saved.name, canceledAt: event.at }];
    });
    return { outcome: 'ready', visits };
  } catch {
    return { outcome: 'unavailable' };
  }
}
