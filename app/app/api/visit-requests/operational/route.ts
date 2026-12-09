import { NextResponse } from 'next/server';
import { checkRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { readBoundedVisitJson } from '@/lib/read-small-visit-json';
import { requestOnlyVisitRequestSchema } from '@/lib/visit-request';
import { saveOperationalVisitRequest } from '@/lib/visit-request-persistence';
import { matchesVisitRequestPilotOrigin, pilotServiceAreaDecision, visitRequestPilotSettings } from '@/lib/visit-request-pilot';

export const dynamic = 'force-dynamic';
const respond = (body: object, status = 200) => NextResponse.json(body, { status, headers: {
  'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow',
} });

export async function POST(request: Request) {
  const settings = visitRequestPilotSettings();
  if (!settings || process.env.CALMER_OPERATIONAL_VISIT_INTAKE_ENABLED !== 'true'
    || process.env.SKIP_CACHE === 'true' || !process.env.REDIS_URL) return respond({ error: 'Online requests are not open yet.' }, 503);
  if (!matchesVisitRequestPilotOrigin(request, settings.origin)) return respond({ error: 'Invalid request origin.' }, 403);
  if (request.headers.get('content-type')?.split(';')[0]?.trim() !== 'application/json') {
    return respond({ error: 'Invalid request format.' }, 415);
  }
  try {
    // A shared ceiling avoids trusting caller-controlled identifiers. No
    // in-memory fallbacks on the deployed intake; close if its quota fails.
    const quota = await checkRateLimit('calmer-operational-intake', RATE_LIMITS.API_GENERAL, 'CALMER operational intake', { denyWhenUnavailable: true });
    if (quota.unavailable) return respond({ error: 'Requests are temporarily unavailable. Retry the same draft shortly.' }, 503);
    if (!quota.allowed) return respond({ error: 'Too many requests. Try again shortly.' }, 429);
    const body = await readBoundedVisitJson(request, 8192);
    if (!body.ok) return respond({ error: body.error }, body.status);
    const parsed = requestOnlyVisitRequestSchema.safeParse(body.data);
    if (!parsed.success) return respond({ error: 'Check your request details and try again.' }, 400);
    const area = pilotServiceAreaDecision(parsed.data.zip);
    if (area === 'unavailable') return respond({ error: 'Requests are temporarily unavailable. Retry the same draft shortly.' }, 503);
    if (area === 'outside') return respond({ error: 'This ZIP code is outside our current service area.' }, 422);
    const saved = await saveOperationalVisitRequest(parsed.data);
    if ('error' in saved) return respond({ error: saved.error }, saved.status);
    return respond({ reference: saved.id, status: 'received', appointmentConfirmed: false }, saved.status);
  } catch {
    return respond({ error: 'Could not verify request. Retry the same draft.' }, 503);
  }
}
