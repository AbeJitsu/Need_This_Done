import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyAuth } from '@/lib/api-auth';
import { withTimeout, TIMEOUT_LIMITS } from '@/lib/api-timeout';
import { getSupabaseAdmin } from '@/lib/supabase';
import {
  existingVisitRehearsalEmail, existingVisitRehearsalMode, matchesExistingVisitRehearsalOrigin,
} from '@/lib/existing-visit-rehearsal-guard.mjs';
import { existingVisitRehearsalConfigIssues } from '@/lib/existing-visit-rehearsal-profile.mjs';
import { planExistingRehearsalConsent } from '@/lib/existing-visit-rehearsal-review';
import { readBoundedVisitJson } from '@/lib/read-small-visit-json';

export const dynamic = 'force-dynamic';
const revisionFields = { revision: z.number().int().nonnegative(), approvalRevision: z.number().int().positive() };
const inputSchema = z.union([
  z.object({ ...revisionFields, agreed: z.literal(true) }).strict(),
  z.object({ ...revisionFields, setupTestCard: z.literal(true) }).strict(),
]);
const privateResponse = (body: object, status: number) => NextResponse.json(body, { status, headers: {
  'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow',
} });
const unavailable = () => privateResponse({ error: 'Rehearsal unavailable.' }, 404);
const conflict = () => privateResponse({ error: 'The fictional terms changed. Refresh to review the current limits.' }, 409);
const failed = () => privateResponse({ error: 'Rehearsal could not be verified.' }, 503);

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
    const input = inputSchema.safeParse(body.data);
    if (!input.success) return privateResponse({ error: 'Review the test limits before agreeing.' }, 400);
    const auth = await verifyAuth();
    if (auth.error || auth.user.id !== env.CALMER_EXISTING_REHEARSAL_CUSTOMER_ID) return unavailable();
    const db = getSupabaseAdmin();
    const role = await withTimeout(Promise.resolve(db.from('user_roles')
      .select('role').eq('user_id', auth.user.id).eq('role', 'admin').maybeSingle()),
    TIMEOUT_LIMITS.DATABASE, 'Check rehearsal customer role');
    if (role.error) return failed();
    if (role.data) return unavailable();

    const visitId = env.CALMER_EXISTING_REHEARSAL_VISIT_ID ?? '';
    const loaded = await withTimeout(Promise.resolve(db.from('projects')
      .select('id,service,email,user_id,updated_at,intake_context,visit_scheduled_start,visit_scheduled_end,visit_change_request')
      .eq('id', visitId).eq('service', 'visit-request').eq('email', existingVisitRehearsalEmail).eq('user_id', auth.user.id)
      .eq('intake_context->>requestMode', existingVisitRehearsalMode).maybeSingle()),
    TIMEOUT_LIMITS.DATABASE, 'Read the protected test terms');
    if (loaded.error) return failed();
    const row = loaded.data;
    if (!row || typeof row.updated_at !== 'string' || !Number.isFinite(Date.parse(row.updated_at))) return unavailable();
    const plan = planExistingRehearsalConsent(env, { ...input.data, expectedRevision: input.data.revision, request,
      now: Date.now(), agreementId: randomUUID(), fixture: row, session: { userId: auth.user.id, isAdmin: false } });
    if (!plan.ok) return plan.status === 404 ? unavailable() : conflict();
    const response = 'setupTestCard' in input.data ? { cardReady: true, testMode: true } : { recorded: true, testMode: true };
    if (plan.recorded) return privateResponse(response, 200);

    const saved = await withTimeout(Promise.resolve(db.from('projects').update({
      intake_context: { ...row.intake_context, workflow: plan.workflow,
        ...('cardMarker' in plan ? { protectedTestCard: plan.cardMarker } : { meteredBillingConsentHistory: plan.history }) },
    }).eq('id', plan.match.id).eq('service', plan.match.service).eq('email', plan.match.email).eq('user_id', plan.match.userId)
      .eq('intake_context->>requestMode', existingVisitRehearsalMode).eq('intake_context->>kind', 'visit_request')
      .eq('updated_at', row.updated_at).eq('intake_context->workflow->>revision', String(plan.match.revision))
      .eq('intake_context->workflow->>state', plan.match.state)
      .eq('intake_context->>billingApprovalRevision', String(plan.match.approvalRevision))
      .eq('intake_context->>customerBookedSuggestionId', plan.match.suggestionId)
      .eq('visit_scheduled_start', plan.match.scheduledStart).eq('visit_scheduled_end', plan.match.scheduledEnd)
      .is('visit_change_request', null).select('id').maybeSingle()),
    TIMEOUT_LIMITS.DATABASE, 'Record fictional assent or test card readiness');
    if (saved.error) return failed();
    return saved.data ? privateResponse(response, 200) : conflict();
  } catch {
    return failed();
  }
}
