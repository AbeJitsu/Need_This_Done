import { NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyAuth } from '@/lib/api-auth';
import { withTimeout, TIMEOUT_LIMITS } from '@/lib/api-timeout';
import { getSupabaseAdmin } from '@/lib/supabase';
import {
  existingVisitRehearsalEmail, existingVisitRehearsalMode, matchesExistingVisitRehearsalOrigin,
} from '@/lib/existing-visit-rehearsal-guard.mjs';
import { existingVisitRehearsalConfigIssues } from '@/lib/existing-visit-rehearsal-profile.mjs';
import { planExistingRehearsalDecision } from '@/lib/existing-visit-rehearsal-review';
import { readBoundedVisitJson } from '@/lib/read-small-visit-json';
import { checkVisitReservation } from '@/lib/visit-reservation-check';

export const dynamic = 'force-dynamic';
const inputSchema = z.object({ action: z.enum(['book', 'decline']), revision: z.number().int().nonnegative(),
  suggestionId: z.uuid() }).strict();
const privateResponse = (body: object, status: number) => NextResponse.json(body, { status, headers: {
  'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow',
} });
const unavailable = () => privateResponse({ error: 'Rehearsal unavailable.' }, 404);
const conflict = () => privateResponse({ error: 'The fictional visit changed. Reopen the rehearsal before continuing.' }, 409);
const slotUnavailable = () => privateResponse({ reason: 'slot_unavailable',
  error: 'That time is no longer available. Ask Abe for another time.' }, 409);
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
    if (!input.success) return privateResponse({ error: 'Invalid rehearsal decision.' }, 400);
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
    TIMEOUT_LIMITS.DATABASE, 'Read the protected visit proposal');
    if (loaded.error) return failed();
    const row = loaded.data;
    if (!row || typeof row.updated_at !== 'string' || !Number.isFinite(Date.parse(row.updated_at))) return unavailable();
    const now = Date.now();
    const plan = planExistingRehearsalDecision(env, { ...input.data, expectedRevision: input.data.revision, request, now,
      fixture: row, session: { userId: auth.user.id, isAdmin: false } });
    if (!plan.ok) return plan.status === 404 ? unavailable() : 'reason' in plan ? slotUnavailable() : conflict();

    const context = { ...row.intake_context, workflow: plan.workflow, timeSuggestion: plan.timeSuggestion };
    let booking = {};
    if (plan.action === 'book') {
      // A single-visit rehearsal never assumes that a drive estimate belongs to a
      // different appointment. With no neighbor-specific estimate, fail closed.
      const check = await withTimeout(checkVisitReservation(db, {
        reference: visitId, date: plan.date, window: plan.window, now,
      }), TIMEOUT_LIMITS.DATABASE, 'Recheck private rehearsal availability');
      if (!check.ok) return check.status === 503 ? failed() : slotUnavailable();
      booking = { visit_scheduled_start: plan.window.start, visit_scheduled_end: plan.window.end,
        visit_route_check: check.routeCheck };
    }

    const saved = await withTimeout(Promise.resolve(db.from('projects').update({
      intake_context: plan.action === 'book' ? { ...context, customerBookedSuggestionId: plan.match.suggestionId } : context,
      ...booking,
    }).eq('id', plan.match.id).eq('service', plan.match.service).eq('email', plan.match.email).eq('user_id', plan.match.userId)
      .eq('intake_context->>requestMode', existingVisitRehearsalMode).eq('intake_context->>kind', 'visit_request')
      .eq('updated_at', row.updated_at).eq('intake_context->workflow->>revision', String(plan.match.revision))
      .eq('intake_context->workflow->>state', plan.match.state).eq('intake_context->timeSuggestion->>id', plan.match.suggestionId)
      .is('visit_scheduled_start', null).is('visit_scheduled_end', null).is('visit_change_request', null)
      .select('id').maybeSingle()), TIMEOUT_LIMITS.DATABASE, 'Save the fictional customer decision');
    if (saved.error?.code === '23P01' || (saved.error?.code === 'P0001'
      && ['visit_daily_capacity_exceeded', 'visit_route_check_stale', 'visit_travel_gap_too_short'].includes(saved.error.message))) {
      return slotUnavailable();
    }
    if (saved.error) return failed();
    if (!saved.data) return conflict();
    return privateResponse({ booked: plan.action === 'book', reply: plan.timeSuggestion.reply,
      revision: plan.workflow.revision, testMode: true }, 200);
  } catch {
    return failed();
  }
}
