import { NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyAdmin } from '@/lib/api-auth';
import { withTimeout, TIMEOUT_LIMITS } from '@/lib/api-timeout';
import { getSupabaseAdmin } from '@/lib/supabase';
import {
  existingVisitRehearsalEmail,
  existingVisitRehearsalMode,
  matchesExistingVisitRehearsalOrigin,
} from '@/lib/existing-visit-rehearsal-guard.mjs';
import { existingVisitRehearsalConfigIssues } from '@/lib/existing-visit-rehearsal-profile.mjs';
import { planExistingRehearsalReview } from '@/lib/existing-visit-rehearsal-review';
import { readBoundedVisitJson } from '@/lib/read-small-visit-json';

export const dynamic = 'force-dynamic';

const privateResponse = (body: object, status: number) => NextResponse.json(body, { status, headers: {
  'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow',
} });
const unavailable = () => privateResponse({ error: 'Rehearsal unavailable.' }, 404);
const conflict = () => privateResponse({ error: 'The fictional visit changed. Reopen the rehearsal before continuing.' }, 409);
const failed = () => privateResponse({ error: 'Rehearsal could not be verified.' }, 503);
const reviewInput = z.object({ action: z.literal('review'), revision: z.number().int().nonnegative() }).strict();

// A separate opt-in, only for the immutable protected preview after backup
// and migration approval. Merely deploying this adapter does not enable it.
export async function POST(request: Request) {
  const env = process.env;
  if (env.CALMER_EXISTING_REHEARSAL_WRITE_ENABLED !== 'true'
    || existingVisitRehearsalConfigIssues(env).length
    || !matchesExistingVisitRehearsalOrigin(env, request, 'POST')
    || new URL(request.url).search) return unavailable();
  if (request.headers.get('content-type')?.split(';')[0]?.trim() !== 'application/json') {
    return privateResponse({ error: 'JSON is required.' }, 415);
  }
  try {
    const body = await readBoundedVisitJson(request, 256);
    if (!body.ok) return privateResponse({ error: body.error }, body.status);
    const input = reviewInput.safeParse(body.data);
    if (!input.success) return privateResponse({ error: 'Invalid rehearsal review.' }, 400);
    const auth = await verifyAdmin();
    if (auth.error || auth.user.id !== env.CALMER_EXISTING_REHEARSAL_OWNER_ID) return unavailable();
    const visitId = env.CALMER_EXISTING_REHEARSAL_VISIT_ID ?? '';
    const customerId = env.CALMER_EXISTING_REHEARSAL_CUSTOMER_ID ?? '';
    const db = getSupabaseAdmin();
    const loaded = await withTimeout(Promise.resolve(db.from('projects')
      .select('id,service,email,user_id,updated_at,intake_context')
      .eq('id', visitId).eq('service', 'visit-request').eq('email', existingVisitRehearsalEmail)
      .eq('user_id', customerId).eq('intake_context->>requestMode', existingVisitRehearsalMode)
      .is('visit_scheduled_start', null).is('visit_scheduled_end', null).maybeSingle()),
    TIMEOUT_LIMITS.DATABASE, 'Read fixture for private review');
    if (loaded.error) return failed();
    const row = loaded.data;
    if (!row || typeof row.updated_at !== 'string' || !Number.isFinite(Date.parse(row.updated_at))) return unavailable();
    const plan = planExistingRehearsalReview(env, { request, fixture: row,
      session: { userId: auth.user.id, isAdmin: true }, expectedRevision: input.data.revision,
      reviewedAt: new Date().toISOString() });
    if (!plan.ok) return plan.status === 404 ? unavailable() : conflict();
    // Match both revision and the observed updated_at to avoid replacing an
    // unrelated concurrent change to the fictional record's JSON.
    const saved = await withTimeout(Promise.resolve(db.from('projects')
      .update({ intake_context: { ...row.intake_context, workflow: plan.workflow } })
      .eq('id', plan.match.id).eq('service', plan.match.service).eq('email', plan.match.email)
      .eq('user_id', plan.match.userId).eq('intake_context->>requestMode', existingVisitRehearsalMode)
      .eq('intake_context->>kind', 'visit_request').eq('updated_at', row.updated_at)
      .eq('intake_context->workflow->>revision', String(plan.match.revision))
      .eq('intake_context->workflow->>state', plan.match.state)
      .is('visit_scheduled_start', null).is('visit_scheduled_end', null)
      .select('id').maybeSingle()), TIMEOUT_LIMITS.DATABASE, 'Save one fictional review');
    if (saved.error) return failed();
    if (!saved.data) return conflict();
    return privateResponse({ state: plan.workflow.state, revision: plan.workflow.revision, testMode: true }, 200);
  } catch {
    return failed();
  }
}
