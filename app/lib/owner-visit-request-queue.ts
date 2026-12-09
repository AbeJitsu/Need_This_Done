import 'server-only';
import { z } from 'zod';
import { withTimeout, TIMEOUT_LIMITS } from '@/lib/api-timeout';
import { getSupabaseAdmin } from '@/lib/supabase';
import { operationalVisitMode } from '@/lib/operational-visit-access';
import { readManualVisitFollowUp, requestOnlyPilotMode } from '@/lib/visit-request';
import { pilotServiceAreaDecision, visitRequestPilotSettings } from '@/lib/visit-request-pilot';

export function operationalOwnerInboxSettings(env = process.env) {
  return env.CALMER_OPERATIONAL_VISIT_OWNER_INBOX_ENABLED === 'true' ? visitRequestPilotSettings(env) : null;
}

const pageSize = 100;
const cursorInput = z.object({
  before: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/).refine(value => Number.isFinite(Date.parse(value))),
  id: z.uuid(),
}).strict();

export async function readOwnerVisitRequestQueue(
  request: Request, mode: typeof operationalVisitMode | typeof requestOnlyPilotMode,
  respond: (body: object, status?: number) => Response,
) {
  const params = new URL(request.url).searchParams;
  const cursor = params.size ? cursorInput.safeParse(Object.fromEntries(params)) : null;
  if (cursor && (!cursor.success || params.size !== 2)) return respond({ error: 'Invalid request page.' }, 400);
  let query = getSupabaseAdmin().from('projects')
    .select('id,created_at,name,email,message,estimated_minutes:intake_context->estimatedMinutes,preferred_date:intake_context->>preferredDate,preferred_block:intake_context->>preferredBlock,service_zip:intake_context->>serviceZip,manual_follow_up_at:intake_context->>manualFollowUpAt')
    .eq('service', 'visit-request').eq('intake_context->>requestMode', mode).eq('status', 'submitted');
  if (mode === requestOnlyPilotMode) query = query.is('user_id', null);
  else query = query.in('intake_context->workflow->>state', ['received', 'under_review']);
  if (cursor?.success) {
    const { before, id } = cursor.data;
    query = query.or(`created_at.lt.${before},and(created_at.eq.${before},id.lt.${id})`);
  }
  const rows = await withTimeout(Promise.resolve(query.order('created_at', { ascending: false })
    .order('id', { ascending: false }).limit(pageSize + 1)),
  TIMEOUT_LIMITS.DATABASE, 'Read the private visit request queue');
  if (rows.error) return respond({ error: 'Could not load requests.' }, 503);
  const page = (rows.data ?? []).slice(0, pageSize);
  const last = page.at(-1);
  const nextCursor = (rows.data?.length ?? 0) > pageSize && last
    ? { before: last.created_at, id: last.id } : null;
  return respond({ nextCursor, visits: page.map(row => {
    const area = pilotServiceAreaDecision(row.service_zip ?? '');
    return {
      reference: row.id, name: row.name, replyEmail: row.email, goals: row.message, estimatedMinutes: row.estimated_minutes,
      preferredDate: row.preferred_date, preferredBlock: row.preferred_block, serviceZip: row.service_zip,
      serviceArea: mode === operationalVisitMode && area === 'outside' ? 'manual_review' : area,
      manualFollowUpAt: mode === requestOnlyPilotMode ? readManualVisitFollowUp(row.manual_follow_up_at) : null,
    };
  }) });
}
