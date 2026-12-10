import 'server-only';
import { z } from 'zod';
import { withTimeout, TIMEOUT_LIMITS } from '@/lib/api-timeout';
import { getSupabaseAdmin } from '@/lib/supabase';
import { readOperationalBookingAlternate } from '@/lib/operational-visit-booking';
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

const queueRows = z.array(z.object({
  id: z.uuid(), created_at: z.string().optional(), name: z.string().nullish(), email: z.string().nullish(),
  message: z.string().nullish(), estimated_minutes: z.number().nullish(), preferred_date: z.string().nullish(),
  preferred_block: z.string().nullish(), service_zip: z.string().nullish(), manual_follow_up_at: z.string().nullish(),
  user_id: z.string().nullish(), visit_claim_expires_at: z.string().nullish(), workflow_state: z.string().nullish(),
  workflow_revision: z.unknown().optional(), booking_offer: z.unknown().optional(),
  booking_alternate: z.unknown().optional(), booking_suggestion: z.unknown().optional(),
}));

export async function readOwnerVisitRequestQueue(
  request: Request, mode: typeof operationalVisitMode | typeof requestOnlyPilotMode,
  respond: (body: object, status?: number) => Response,
) {
  const params = new URL(request.url).searchParams;
  const cursor = params.size ? cursorInput.safeParse(Object.fromEntries(params)) : null;
  if (cursor && (!cursor.success || params.size !== 2)) return respond({ error: 'Invalid request page.' }, 400);
  const operational = mode === operationalVisitMode;
  const fields = 'id,created_at,name,email,message,estimated_minutes:intake_context->estimatedMinutes,preferred_date:intake_context->>preferredDate,preferred_block:intake_context->>preferredBlock,service_zip:intake_context->>serviceZip,manual_follow_up_at:intake_context->>manualFollowUpAt';
  const operationalFields = `${fields},user_id,visit_claim_expires_at,workflow_state:intake_context->workflow->>state,workflow_revision:intake_context->workflow->revision,booking_offer:intake_context->operationalBookingOffer,booking_alternate:intake_context->operationalBookingAlternate,booking_suggestion:intake_context->timeSuggestion` as const;
  let query = getSupabaseAdmin().from('projects')
    .select(operational ? operationalFields : fields)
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
  const parsed = queueRows.safeParse(rows.data);
  if (rows.error || !parsed.success) return respond({ error: 'Could not load requests.' }, 503);
  const page = parsed.data.slice(0, pageSize);
  const last = page.at(-1);
  const nextCursor = parsed.data.length > pageSize && last?.created_at
    ? { before: last.created_at, id: last.id } : null;
  return respond({ nextCursor, visits: page.map(row => {
    const area = pilotServiceAreaDecision(row.service_zip ?? '');
    const accountLink = row.user_id ? 'linked' : row.visit_claim_expires_at ? 'review'
      : row.user_id === null && row.visit_claim_expires_at === null && row.workflow_state === 'received' ? 'ready' : 'unavailable';
    const alternateTimeRequested = operational && z.uuid().safeParse(row.user_id).success && readOperationalBookingAlternate({
      workflow: { state: row.workflow_state, revision: row.workflow_revision },
      operationalBookingOffer: row.booking_offer,
      operationalBookingAlternate: row.booking_alternate,
      timeSuggestion: row.booking_suggestion,
    });
    return {
      reference: row.id, name: row.name, replyEmail: row.email, goals: row.message, estimatedMinutes: row.estimated_minutes,
      preferredDate: row.preferred_date, preferredBlock: row.preferred_block, serviceZip: row.service_zip,
      serviceArea: mode === operationalVisitMode && area === 'outside' ? 'manual_review' : area,
      ...(operational ? { accountLink } : {}),
      ...(alternateTimeRequested ? { alternateTimeRequested: true } : {}),
      manualFollowUpAt: mode === requestOnlyPilotMode ? readManualVisitFollowUp(row.manual_follow_up_at) : null,
    };
  }) });
}
