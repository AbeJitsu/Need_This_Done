import { NextResponse } from 'next/server';
import { z } from 'zod';
import { protectedVisitNoticePatch } from '@/lib/protected-visit-notice-intents';
import { verifyAdmin } from '@/lib/api-auth';
import { withTimeout, TIMEOUT_LIMITS } from '@/lib/api-timeout';
import { getSupabaseAdmin } from '@/lib/supabase';
import {
  existingVisitRehearsalEmail, existingVisitRehearsalMode, matchesExistingVisitRehearsalOrigin,
} from '@/lib/existing-visit-rehearsal-guard.mjs';
import { existingVisitRehearsalConfigIssues } from '@/lib/existing-visit-rehearsal-profile.mjs';
import { planExistingRehearsalMeter } from '@/lib/existing-visit-rehearsal-review';
import { visitMeterActions } from '@/lib/visit-meter';
import { readBoundedVisitJson } from '@/lib/read-small-visit-json';

export const dynamic = 'force-dynamic';
const inputSchema = z.object({ revision: z.number().int().nonnegative(),
  step: z.enum(visitMeterActions), confirmCheckout: z.literal(true).optional() }).strict();
const privateResponse = (body: object, status: number) => NextResponse.json(body, { status, headers: {
  'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow',
} });
const unavailable = () => privateResponse({ error: 'Rehearsal unavailable.' }, 404);
const conflict = () => privateResponse({ error: 'The test timer changed or that action is unavailable. Refresh to check.' }, 409);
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
    if (!input.success) return privateResponse({ error: 'Invalid test timer action.' }, 400);
    if ((input.data.step === 'checkout') !== (input.data.confirmCheckout === true)) {
      return privateResponse({ error: 'Confirm the test checkout before ending the timer.' }, 400);
    }
    const auth = await verifyAdmin();
    if (auth.error || auth.user.id !== env.CALMER_EXISTING_REHEARSAL_OWNER_ID) return unavailable();
    const db = getSupabaseAdmin();
    const visitId = env.CALMER_EXISTING_REHEARSAL_VISIT_ID ?? '';
    const customerId = env.CALMER_EXISTING_REHEARSAL_CUSTOMER_ID ?? '';
    const loaded = await withTimeout(Promise.resolve(db.from('projects')
      .select('id,service,email,user_id,updated_at,intake_context,visit_scheduled_start,visit_scheduled_end,visit_change_request')
      .eq('id', visitId).eq('service', 'visit-request').eq('email', existingVisitRehearsalEmail).eq('user_id', customerId)
      .eq('intake_context->>requestMode', existingVisitRehearsalMode).maybeSingle()),
    TIMEOUT_LIMITS.DATABASE, 'Read the protected test timer');
    if (loaded.error) return failed();
    const row = loaded.data;
    if (!row || typeof row.updated_at !== 'string' || !Number.isFinite(Date.parse(row.updated_at))) return unavailable();
    const plan = planExistingRehearsalMeter(env, { ...input.data, expectedRevision: input.data.revision, request,
      now: Date.now(), fixture: row, session: { userId: auth.user.id, isAdmin: true } });
    if (!plan.ok) return plan.status === 404 ? unavailable() : 'reason' in plan
      ? privateResponse({ error: plan.reason === 'test_card_required' ? 'The customer must mark the test card ready first.'
        : 'The customer must agree to the current test limits first.' }, 409) : conflict();

    const saved = await withTimeout(Promise.resolve(db.from('projects').update({
      intake_context: { ...row.intake_context, workflow: plan.workflow, meteredVisitClock: plan.clock,
        ...(plan.checkout ? { meteredCheckoutPreview: plan.checkout } : {}),
        ...(plan.checkoutHandoff ? { protectedCheckoutHandoff: plan.checkoutHandoff } : {}),
        ...protectedVisitNoticePatch(row.intake_context, input.data.step, plan.workflow.revision) },
    }).eq('id', plan.match.id).eq('service', plan.match.service).eq('email', plan.match.email).eq('user_id', plan.match.userId)
      .eq('intake_context->>requestMode', existingVisitRehearsalMode).eq('intake_context->>kind', 'visit_request')
      .eq('updated_at', row.updated_at).eq('intake_context->workflow->>revision', String(plan.match.revision))
      .eq('intake_context->workflow->>state', plan.match.state)
      .eq('intake_context->>billingApprovalRevision', String(plan.match.approvalRevision))
      .eq('intake_context->>customerBookedSuggestionId', plan.match.suggestionId)
      .eq('visit_scheduled_start', plan.match.scheduledStart).eq('visit_scheduled_end', plan.match.scheduledEnd)
      .is('visit_change_request', null).select('id').maybeSingle()),
    TIMEOUT_LIMITS.DATABASE, 'Record one fictional meter event');
    if (saved.error) return failed();
    return saved.data ? privateResponse({ stage: plan.meter.stage, revision: plan.workflow.revision, testMode: true }, 200) : conflict();
  } catch {
    return failed();
  }
}
