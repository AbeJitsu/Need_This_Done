import { NextResponse } from 'next/server';
import { z } from 'zod';
import { readSmallVisitJson } from '@/lib/read-small-visit-json';
import { verifyAuth } from '@/lib/api-auth';
import { withTimeout, TIMEOUT_LIMITS } from '@/lib/api-timeout';
import { checkRateLimit } from '@/lib/rate-limit';
import { getSupabaseAdmin } from '@/lib/supabase';
import { visitStatusRenewalTestEnabled, isSameLocalVisitOrigin } from '@/lib/visit-request-test-mode';
import { operationalVisitAccessSettings, operationalVisitMode, verifiedOperationalVisitEmail } from '@/lib/operational-visit-access';
import { matchesVisitRequestPilotOrigin } from '@/lib/visit-request-pilot';
import { verifiedVisitTrackingEmail } from '@/lib/visit-tracking';
import { renewLinkedVisitStatus } from '@/lib/visit-status-renewal';

export const dynamic = 'force-dynamic';
const inputSchema = z.object({ reference: z.uuid() }).strict();
const response = (body: object, status: number) => NextResponse.json(body, {
  status, headers: { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow' },
});
const unavailable = () => response({ error: 'This appointment is unavailable.' }, 404);

export async function POST(request: Request) {
  const local = visitStatusRenewalTestEnabled();
  const operational = local ? null : operationalVisitAccessSettings();
  if (!local && !operational) return unavailable();
  if (!(operational ? matchesVisitRequestPilotOrigin(request, operational.origin) : isSameLocalVisitOrigin(request))) return response({ error: 'Invalid request origin.' }, 403);
  if (request.headers.get('content-type')?.split(';')[0]?.trim() !== 'application/json') return response({ error: 'Invalid request.' }, 415);
  try {
    const auth = await verifyAuth();
    if (auth.error) return response({ error: 'Sign in to renew a status link.' }, 401);
    const user = auth.user;
    const email = operational ? verifiedOperationalVisitEmail(user) : verifiedVisitTrackingEmail(user);
    if (!email) return unavailable();
    const limit = await checkRateLimit((operational ? 'operational' : 'local') + '-visit-status-renewal:' + user.id, { maxAttempts: 6, windowSeconds: 60 }, 'status renewal', { denyWhenUnavailable: Boolean(operational) });
    if (limit.unavailable) return unavailable();
    if (!limit.allowed) return response({ error: 'Try again shortly.' }, 429);
    const input = inputSchema.safeParse(await readSmallVisitJson(request));
    if (!input.success) return response({ error: 'Invalid request.' }, 400);
    const { reference } = input.data;
    const db = getSupabaseAdmin();
    const projection = 'id,user_id,email,updated_at,intake_context';
    const scoped = () => db.from('projects');
    const query = scoped().select(projection)
      .eq('id', reference).eq('service', 'visit-request').eq('user_id', user.id).eq('email', email);
    if (operational) query.eq('intake_context->>requestMode', operationalVisitMode);
    const row = await withTimeout(Promise.resolve(query.maybeSingle()),
    TIMEOUT_LIMITS.DATABASE, 'Read linked visit');
    if (row.error) return response({ error: 'Could not check the visit.' }, 503);
    if (!row.data || (operational && row.data.intake_context?.requestMode !== operationalVisitMode)) return unavailable();
    const expectedContext = row.data.intake_context;
    const snapshot = (data: NonNullable<typeof row.data>) => ({
      reference: data.id, ownerId: data.user_id, email: data.email,
      rowVersion: data.updated_at, context: data.intake_context,
    });
    const renewed = await renewLinkedVisitStatus({
      reference, verifiedAccount: { id: user.id, email }, saved: snapshot(row.data), preserveVisitRevision: Boolean(operational),
    }, async (before, nextContext) => {
      const updated = await withTimeout(Promise.resolve(scoped().update({
        intake_context: nextContext, updated_at: new Date().toISOString(),
      }).eq('id', reference).eq('service', 'visit-request').eq('user_id', user.id).eq('email', email)
        .eq('updated_at', before.rowVersion).eq('intake_context', JSON.stringify(expectedContext))
        .select(projection).maybeSingle()), TIMEOUT_LIMITS.DATABASE, 'Rotate status link');
      if (updated.error) throw updated.error;
      if (operational && updated.data && updated.data.intake_context?.requestMode !== operationalVisitMode) return undefined;
      return updated.data && snapshot(updated.data);
    });
    switch (renewed.state) {
      case 'unavailable': return unavailable();
      case 'still_active': return response({ error: 'The current status link is still active.' }, 409);
      case 'busy': return response({ error: 'Arrival is being checked. Try again shortly.' }, 409);
      case 'conflict': return response({ error: 'The visit changed. Refresh before retrying.' }, 409);
      case 'uncertain': return response({ error: 'Could not renew the status link.' }, 503);
      case 'renewed': return response({ trackingPath: renewed.trackingPath, expiresAt: renewed.expiresAt }, 200);
    }
  } catch {
    return response({ error: 'Could not renew the status link.' }, 503);
  }
}
