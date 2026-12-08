import { NextResponse } from 'next/server';
import { z } from 'zod';
import { readSmallVisitJson } from '@/lib/read-small-visit-json';
import { verifyAuth } from '@/lib/api-auth';
import { withTimeout, TIMEOUT_LIMITS } from '@/lib/api-timeout';
import { checkRateLimit } from '@/lib/rate-limit';
import { getSupabaseAdmin } from '@/lib/supabase';
import { visitStatusRenewalTestEnabled, isSameLocalVisitOrigin } from '@/lib/visit-request-test-mode';
import { verifiedVisitTrackingEmail } from '@/lib/visit-tracking';
import { renewLinkedVisitStatus } from '@/lib/visit-status-renewal';

export const dynamic = 'force-dynamic';
const inputSchema = z.object({ reference: z.uuid() }).strict();
const response = (body: object, status: number) => NextResponse.json(body, {
  status, headers: { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow' },
});
const unavailable = () => response({ error: 'This test appointment is unavailable.' }, 404);

export async function POST(request: Request) {
  if (!visitStatusRenewalTestEnabled()) return unavailable();
  if (!isSameLocalVisitOrigin(request)) return response({ error: 'Invalid request origin.' }, 403);
  if (request.headers.get('content-type')?.split(';')[0]?.trim() !== 'application/json') return response({ error: 'Invalid request.' }, 415);
  try {
    const auth = await verifyAuth();
    if (auth.error) return response({ error: 'Sign in to renew a test status link.' }, 401);
    const user = auth.user;
    const email = verifiedVisitTrackingEmail(user);
    if (!email) return unavailable();
    const limit = await checkRateLimit('visit-status-renewal:' + user.id, { maxAttempts: 6, windowSeconds: 60 }, 'local status renewal');
    if (!limit.allowed) return response({ error: 'Try again shortly.' }, 429);
    const input = inputSchema.safeParse(await readSmallVisitJson(request));
    if (!input.success) return response({ error: 'Invalid request.' }, 400);
    const { reference } = input.data;
    const db = getSupabaseAdmin();
    const projection = 'id,user_id,email,updated_at,intake_context';
    const scoped = () => db.from('projects');
    const row = await withTimeout(Promise.resolve(scoped().select(projection)
      .eq('id', reference).eq('service', 'visit-request').eq('user_id', user.id).eq('email', email).maybeSingle()),
    TIMEOUT_LIMITS.DATABASE, 'Read linked test visit');
    if (row.error) return response({ error: 'Could not check the test visit.' }, 503);
    if (!row.data) return unavailable();
    const expectedContext = row.data.intake_context;
    const snapshot = (data: NonNullable<typeof row.data>) => ({
      reference: data.id, ownerId: data.user_id, email: data.email,
      rowVersion: data.updated_at, context: data.intake_context,
    });
    const renewed = await renewLinkedVisitStatus({
      reference, verifiedAccount: { id: user.id, email }, saved: snapshot(row.data),
    }, async (before, nextContext) => {
      const updated = await withTimeout(Promise.resolve(scoped().update({
        intake_context: nextContext, updated_at: new Date().toISOString(),
      }).eq('id', reference).eq('service', 'visit-request').eq('user_id', user.id).eq('email', email)
        .eq('updated_at', before.rowVersion).eq('intake_context', JSON.stringify(expectedContext))
        .select(projection).maybeSingle()), TIMEOUT_LIMITS.DATABASE, 'Rotate test status link');
      if (updated.error) throw updated.error;
      return updated.data && snapshot(updated.data);
    });
    switch (renewed.state) {
      case 'unavailable': return unavailable();
      case 'still_active': return response({ error: 'The current status link is still active.' }, 409);
      case 'busy': return response({ error: 'Arrival is being checked. Try again shortly.' }, 409);
      case 'conflict': return response({ error: 'The visit changed. Refresh before retrying.' }, 409);
      case 'uncertain': return response({ error: 'Could not renew the test status link.' }, 503);
      case 'renewed': return response({ trackingPath: renewed.trackingPath, expiresAt: renewed.expiresAt }, 200);
    }
  } catch {
    return response({ error: 'Could not renew the test status link.' }, 503);
  }
}
