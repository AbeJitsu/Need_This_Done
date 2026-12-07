import { NextResponse } from 'next/server';
import { verifyAdmin } from '@/lib/api-auth';
import { withTimeout, TIMEOUT_LIMITS } from '@/lib/api-timeout';
import { checkRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { readBoundedVisitJson } from '@/lib/read-small-visit-json';
import { getSupabaseAdmin } from '@/lib/supabase';
import { requestOnlyPilotMode, requestOnlyVisitRequestSchema } from '@/lib/visit-request';
import { savePilotVisitRequest } from '@/lib/visit-request-persistence';
import { matchesVisitRequestPilotOrigin, visitRequestPilotOpen, visitRequestPilotSettings } from '@/lib/visit-request-pilot';

export const dynamic = 'force-dynamic';
const respond = (body: object, status = 200) => NextResponse.json(body, { status, headers: {
  'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow',
} });

export async function POST(request: Request) {
  const settings = visitRequestPilotSettings();
  if (!settings || !visitRequestPilotOpen()) return respond({ error: 'Online requests are not open yet.' }, 503);
  if (!matchesVisitRequestPilotOrigin(request, settings.origin)) return respond({ error: 'Invalid request origin.' }, 403);
  if (request.headers.get('content-type')?.split(';')[0]?.trim() !== 'application/json') {
    return respond({ error: 'Invalid request format.' }, 415);
  }
  try {
    // A shared ceiling avoids trusting caller-controlled identifiers. No
    // in-memory fallbacks on the deployed intake; close if its quota fails.
    const quota = await checkRateLimit('calmer-request-pilot', RATE_LIMITS.API_GENERAL, 'CALMER request pilot', { denyWhenUnavailable: true });
    if (quota.unavailable) return respond({ error: 'Requests are temporarily unavailable. Retry the same draft shortly.' }, 503);
    if (!quota.allowed) return respond({ error: 'Too many requests. Try again shortly.' }, 429);
    const body = await readBoundedVisitJson(request, 8192);
    if (!body.ok) return respond({ error: body.error }, body.status);
    const parsed = requestOnlyVisitRequestSchema.safeParse(body.data);
    if (!parsed.success) return respond({ error: 'Check your request details and try again.' }, 400);
    const saved = await savePilotVisitRequest(parsed.data);
    if ('error' in saved) return respond({ error: saved.error }, saved.status);
    return respond({ reference: saved.id, status: 'received', requestOnly: true }, saved.status);
  } catch {
    return respond({ error: 'Could not verify request. Retry the same draft.' }, 503);
  }
}

// A closed intake does not hide requests the owner already received.
export async function GET(request: Request) {
  const settings = visitRequestPilotSettings();
  const url = new URL(request.url);
  if (!settings || url.origin !== settings.origin || url.search) return respond({ error: 'Request queue unavailable.' }, 404);
  try {
    const auth = await verifyAdmin();
    if (auth.error) return auth.error;
    if (auth.user.id !== settings.ownerId) return respond({ error: 'Request queue unavailable.' }, 404);
    const rows = await withTimeout(Promise.resolve(getSupabaseAdmin().from('projects')
      .select('id,name,email,message,estimated_minutes:intake_context->estimatedMinutes,preferred_date:intake_context->>preferredDate,preferred_block:intake_context->>preferredBlock,service_zip:intake_context->>serviceZip')
      .eq('service', 'visit-request').eq('intake_context->>requestMode', requestOnlyPilotMode).eq('status', 'submitted')
      .is('user_id', null).order('created_at', { ascending: false }).limit(100)),
    TIMEOUT_LIMITS.DATABASE, 'Read the private request-only pilot queue');
    if (rows.error) return respond({ error: 'Could not load requests.' }, 503);
    return respond({ visits: (rows.data ?? []).map(row => ({
      reference: row.id, name: row.name, replyEmail: row.email, goals: row.message, estimatedMinutes: row.estimated_minutes,
      preferredDate: row.preferred_date, preferredBlock: row.preferred_block, serviceZip: row.service_zip,
    })) });
  } catch {
    return respond({ error: 'Could not load requests.' }, 503);
  }
}
