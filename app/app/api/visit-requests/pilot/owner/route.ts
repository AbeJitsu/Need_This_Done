import { NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyAdmin } from '@/lib/api-auth';
import { withTimeout, TIMEOUT_LIMITS } from '@/lib/api-timeout';
import { readBoundedVisitJson } from '@/lib/read-small-visit-json';
import { getSupabaseAdmin } from '@/lib/supabase';
import { readManualVisitFollowUp, requestOnlyPilotMode } from '@/lib/visit-request';
import { matchesVisitRequestPilotOrigin, pilotServiceAreaDecision, visitRequestPilotSettings } from '@/lib/visit-request-pilot';

export const dynamic = 'force-dynamic';
const respond = (body: object, status = 200) => NextResponse.json(body, { status, headers: {
  'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow',
} });
const unavailable = () => respond({ error: 'Request queue unavailable.' }, 404);
const saveFailed = () => respond({ error: 'Could not verify the reply note. Refresh before trying again.' }, 503);
const followUpInput = z.object({ reference: z.uuid() }).strict();
const pageSize = 100;
const cursorInput = z.object({
  before: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/).refine(value => Number.isFinite(Date.parse(value))),
  id: z.uuid(),
}).strict();

async function authorizePilotOwner(request: Request, write = false) {
  const settings = visitRequestPilotSettings();
  const url = new URL(request.url);
  if (!settings || url.origin !== settings.origin || (write && url.search)) return unavailable();
  if (write && !matchesVisitRequestPilotOrigin(request, settings.origin, 'PATCH')) return unavailable();
  const auth = await verifyAdmin();
  if (auth.error) return respond({ error: 'Sign in as the request owner.' }, auth.error.status);
  return auth.user.id === settings.ownerId ? null : unavailable();
}

// Closing the public form does not hide requests already received.
export async function GET(request: Request) {
  try {
    const error = await authorizePilotOwner(request);
    if (error) return error;
    const params = new URL(request.url).searchParams;
    const cursor = params.size ? cursorInput.safeParse(Object.fromEntries(params)) : null;
    if (cursor && (!cursor.success || params.size !== 2)) return respond({ error: 'Invalid request page.' }, 400);
    let query = getSupabaseAdmin().from('projects')
      .select('id,created_at,name,email,message,estimated_minutes:intake_context->estimatedMinutes,preferred_date:intake_context->>preferredDate,preferred_block:intake_context->>preferredBlock,service_zip:intake_context->>serviceZip,manual_follow_up_at:intake_context->>manualFollowUpAt')
      .eq('service', 'visit-request').eq('intake_context->>requestMode', requestOnlyPilotMode).eq('status', 'submitted')
      .is('user_id', null);
    if (cursor?.success) {
      const { before, id } = cursor.data;
      query = query.or(`created_at.lt.${before},and(created_at.eq.${before},id.lt.${id})`);
    }
    const rows = await withTimeout(Promise.resolve(query.order('created_at', { ascending: false })
      .order('id', { ascending: false }).limit(pageSize + 1)),
    TIMEOUT_LIMITS.DATABASE, 'Read the private request-only pilot queue');
    if (rows.error) return respond({ error: 'Could not load requests.' }, 503);
    const page = (rows.data ?? []).slice(0, pageSize);
    const last = page.at(-1);
    const nextCursor = (rows.data?.length ?? 0) > pageSize && last
      ? { before: last.created_at, id: last.id } : null;
    return respond({ nextCursor, visits: page.map(row => ({
      reference: row.id, name: row.name, replyEmail: row.email, goals: row.message, estimatedMinutes: row.estimated_minutes,
      preferredDate: row.preferred_date, preferredBlock: row.preferred_block, serviceZip: row.service_zip,
      serviceArea: pilotServiceAreaDecision(row.service_zip ?? ''),
      manualFollowUpAt: readManualVisitFollowUp(row.manual_follow_up_at),
    })) });
  } catch {
    return respond({ error: 'Could not load requests.' }, 503);
  }
}

export async function PATCH(request: Request) {
  try {
    const error = await authorizePilotOwner(request, true);
    if (error) return error;
    if (request.headers.get('content-type')?.split(';')[0]?.trim() !== 'application/json') return respond({ error: 'JSON is required.' }, 415);
    const body = await readBoundedVisitJson(request, 96);
    if (!body.ok) return respond({ error: body.error }, body.status);
    const input = followUpInput.safeParse(body.data);
    if (!input.success) return respond({ error: 'Choose an existing request.' }, 400);
    const db = getSupabaseAdmin();
    const reference = input.data.reference;
    const read = () => db.from('projects').select('intake_context,updated_at').eq('id', reference)
      .eq('service', 'visit-request').eq('status', 'submitted').eq('intake_context->>requestMode', requestOnlyPilotMode)
      .eq('intake_context->workflow->>state', 'received').is('user_id', null).maybeSingle();
    const found = await withTimeout(Promise.resolve(read()), TIMEOUT_LIMITS.DATABASE, 'Read one private reply note');
    if (found.error) return saveFailed();
    if (!found.data || !found.data.updated_at || !found.data.intake_context) return unavailable();
    const savedAt = readManualVisitFollowUp(found.data.intake_context.manualFollowUpAt);
    if (savedAt) return respond({ reference, manualFollowUpAt: savedAt });
    const at = new Date().toISOString();
    // Record only the operator's manual acknowledgment, not a message,
    // booking or workflow transition. Never replace a concurrent edit.
    const saved = await withTimeout(Promise.resolve(db.from('projects')
      .update({ intake_context: { ...found.data.intake_context, manualFollowUpAt: at } })
      .eq('id', reference).eq('service', 'visit-request').eq('status', 'submitted')
      .eq('intake_context->>requestMode', requestOnlyPilotMode).eq('intake_context->workflow->>state', 'received')
      .eq('updated_at', found.data.updated_at).is('user_id', null)
      .is('intake_context->>manualFollowUpAt', null).select('id').maybeSingle()),
    TIMEOUT_LIMITS.DATABASE, 'Record one private manual reply note');
    if (saved.error) return saveFailed();
    if (saved.data) return respond({ reference, manualFollowUpAt: at });
    const latest = await withTimeout(Promise.resolve(read()), TIMEOUT_LIMITS.DATABASE, 'Reconcile private reply note');
    if (latest.error) return saveFailed();
    const concurrentAt = readManualVisitFollowUp(latest.data?.intake_context?.manualFollowUpAt);
    return concurrentAt ? respond({ reference, manualFollowUpAt: concurrentAt })
      : respond({ error: 'The request changed. Refresh before trying again.' }, 409);
  } catch {
    return saveFailed();
  }
}
