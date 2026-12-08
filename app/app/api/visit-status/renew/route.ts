import { NextResponse } from 'next/server';
import { z } from 'zod';
import { readSmallVisitJson } from '@/lib/read-small-visit-json';
import { verifyAuth } from '@/lib/api-auth';
import { withTimeout, TIMEOUT_LIMITS } from '@/lib/api-timeout';
import { checkRateLimit } from '@/lib/rate-limit';
import { getSupabaseAdmin } from '@/lib/supabase';
import { visitStatusRenewalTestEnabled, isSameLocalVisitOrigin } from '@/lib/visit-request-test-mode';
import { activeVisitTracking, issueTestTracking, verifiedVisitStatusPath, verifiedVisitTrackingEmail } from '@/lib/visit-tracking';
import { workflowSchema } from '@/lib/visit-workflow';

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
    const row = await withTimeout(Promise.resolve(db.from('projects').select('email,intake_context')
      .eq('id', reference).eq('service', 'visit-request').eq('user_id', user.id).maybeSingle()),
    TIMEOUT_LIMITS.DATABASE, 'Read linked test visit');
    if (row.error) return response({ error: 'Could not check the test visit.' }, 503);
    const context = row.data?.intake_context;
    const workflow = workflowSchema.safeParse(context?.workflow);
    if (row.data?.email !== email || context?.kind !== 'visit_request' || !workflow.success) return unavailable();
    if (activeVisitTracking(context.tracking)) return response({ error: 'The current status link is still active.' }, 409);
    if (context.billingArrivalClaim !== undefined) return response({ error: 'Arrival is being checked. Try again shortly.' }, 409);
    const issued = issueTestTracking();
    const trackingPath = verifiedVisitStatusPath({ reference, tracking: issued.record, arrivalTracking: context.arrivalTracking }, issued.token);
    if (!trackingPath) return response({ error: 'Could not renew the test status link.' }, 503);
    const pending = db.from('projects').update({
      intake_context: { ...context, tracking: issued.record, workflow: { ...workflow.data, revision: workflow.data.revision + 1 } },
    }).eq('id', reference).eq('service', 'visit-request').eq('user_id', user.id).eq('email', email)
      .eq('intake_context->workflow->>revision', String(workflow.data.revision))
      .is('intake_context->>billingArrivalClaim', null);
    const updated = await withTimeout(Promise.resolve((workflow.data.endedAt
      ? pending.eq('intake_context->workflow->>endedAt', workflow.data.endedAt)
      : pending.is('intake_context->workflow->>endedAt', null)).select('id').maybeSingle()),
    TIMEOUT_LIMITS.DATABASE, 'Rotate test status link');
    if (updated.error) return response({ error: 'Could not renew the test status link.' }, 503);
    if (!updated.data) return response({ error: 'The visit changed. Refresh before retrying.' }, 409);
    return response({ trackingPath, expiresAt: issued.record.expiresAt }, 200);
  } catch {
    return response({ error: 'Could not renew the test status link.' }, 503);
  }
}
