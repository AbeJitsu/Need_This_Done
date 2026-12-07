import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { protectedVisitNoticePatch } from '@/lib/protected-visit-notice-intents';
import { verifyAuth } from '@/lib/api-auth';
import { withTimeout, TIMEOUT_LIMITS } from '@/lib/api-timeout';
import { getSupabaseAdmin } from '@/lib/supabase';
import {
  existingVisitRehearsalEmail, existingVisitRehearsalMode, matchesExistingVisitRehearsalOrigin,
} from '@/lib/existing-visit-rehearsal-guard.mjs';
import { existingVisitRehearsalConfigIssues } from '@/lib/existing-visit-rehearsal-profile.mjs';
import { planExistingRehearsalChange, planExistingRehearsalDecision, planExistingRehearsalReplacementDecision } from '@/lib/existing-visit-rehearsal-review';
import { readBoundedVisitJson } from '@/lib/read-small-visit-json';
import { checkVisitReservation } from '@/lib/visit-reservation-check';
import { visitChangeKinds } from '@/lib/visit-change-request';

export const dynamic = 'force-dynamic';
const revision = z.number().int().nonnegative();
const inputSchema = z.union([
  z.object({ action: z.enum(['book', 'decline']), revision, suggestionId: z.uuid() }).strict(),
  z.object({ action: z.literal('accept_replacement'), revision, suggestionId: z.uuid() }).strict(),
  z.object({ action: z.literal('decline_replacement'), revision, suggestionId: z.uuid() }).strict(),
  z.object({ action: z.literal('request_change'), revision, kind: z.enum(visitChangeKinds) }).strict(),
]);
const privateResponse = (body: object, status: number) => NextResponse.json(body, { status, headers: {
  'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow',
} });
const unavailable = () => privateResponse({ error: 'Rehearsal unavailable.' }, 404);
const conflict = () => privateResponse({ error: 'The fictional visit changed. Reopen the rehearsal before continuing.' }, 409);
const slotUnavailable = () => privateResponse({ reason: 'slot_unavailable',
  error: 'That time is no longer available. Ask Abe for another time.' }, 409);
const failed = () => privateResponse({ error: 'Rehearsal could not be verified.' }, 503);

function isSlotConflict(error: { code: string; message: string } | null) {
  return error?.code === '23P01' || (error?.code === 'P0001'
    && ['visit_daily_capacity_exceeded', 'visit_route_check_stale', 'visit_travel_gap_too_short'].includes(error.message));
}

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
    const base = { expectedRevision: input.data.revision, request, now, fixture: row,
      session: { userId: auth.user.id, isAdmin: false } };
    if (input.data.action === 'request_change') {
      const change = planExistingRehearsalChange(env, { ...base, kind: input.data.kind, requestId: randomUUID() });
      if (!change.ok) return change.status === 404 ? unavailable() : conflict();
      if (change.alreadyPending) return privateResponse({ pending: change.kind, testMode: true }, 200);
      const saved = await withTimeout(Promise.resolve(db.from('projects').update({ visit_change_request: change.pending })
        .eq('id', change.match.id).eq('service', change.match.service).eq('email', change.match.email)
        .eq('user_id', change.match.userId).eq('intake_context->>requestMode', existingVisitRehearsalMode)
        .eq('updated_at', row.updated_at).eq('intake_context->workflow->>revision', String(change.match.revision))
        .eq('intake_context->workflow->>state', change.match.state)
        .eq('intake_context->>customerBookedSuggestionId', change.match.suggestionId)
        .eq('visit_scheduled_start', change.match.scheduledStart).eq('visit_scheduled_end', change.match.scheduledEnd)
        .gt('visit_scheduled_start', new Date(now).toISOString()).is('visit_change_request', null)
        .is('intake_context->>meteredBillingOffer', null).select('id').maybeSingle()),
      TIMEOUT_LIMITS.DATABASE, 'Save one pending fictional change request');
      if (saved.error) return failed();
      return saved.data ? privateResponse({ pending: change.pending.kind, testMode: true }, 201) : conflict();
    }
    if (input.data.action === 'accept_replacement' || input.data.action === 'decline_replacement') {
      const plan = planExistingRehearsalReplacementDecision(env, { ...base, ...input.data });
      if (!plan.ok) return plan.status === 404 ? unavailable() : 'reason' in plan ? slotUnavailable() : conflict();
      let booking = {};
      let acceptedQuote = {};
      if (plan.action === 'accept_replacement') {
        const check = await withTimeout(checkVisitReservation(db, {
          reference: visitId, date: plan.date, window: plan.window, now,
        }), TIMEOUT_LIMITS.DATABASE, 'Recheck protected replacement availability');
        if (!check.ok) return check.status === 503 ? failed() : slotUnavailable();
        booking = { visit_scheduled_start: plan.window.start, visit_scheduled_end: plan.window.end, visit_route_check: check.routeCheck };
        acceptedQuote = { timeSuggestion: plan.suggestion, customerBookedSuggestionId: plan.match.replacementId };
      }
      // Switch both the priced quote and the slot in one compare-and-write.
      // A failed availability check, stale revision, or DB constraint leaves the old slot intact.
      const saved = await withTimeout(Promise.resolve(db.from('projects').update({
        intake_context: { ...row.intake_context, ...acceptedQuote, workflow: plan.workflow, protectedReplacement: null,
          ...(plan.action === 'accept_replacement' ? protectedVisitNoticePatch(row.intake_context, 'rescheduled', plan.workflow.revision) : {}) },
        visit_change_request: null, ...booking,
      }).eq('id', plan.match.id).eq('service', plan.match.service).eq('email', plan.match.email).eq('user_id', plan.match.userId)
        .eq('intake_context->>requestMode', existingVisitRehearsalMode).eq('intake_context->>kind', 'visit_request')
        .eq('updated_at', row.updated_at).eq('intake_context->workflow->>revision', String(plan.match.revision))
        .eq('intake_context->workflow->>state', plan.match.state).eq('intake_context->>customerBookedSuggestionId', plan.match.suggestionId)
        .eq('visit_scheduled_start', plan.match.scheduledStart).eq('visit_scheduled_end', plan.match.scheduledEnd)
        .gt('visit_scheduled_start', new Date(now).toISOString())
        .eq('visit_change_request->>id', plan.match.pendingId).eq('visit_change_request->>kind', 'reschedule')
        .eq('intake_context->protectedReplacement->>changeId', plan.match.pendingId)
        .eq('intake_context->protectedReplacement->suggestion->>id', plan.match.replacementId)
        .is('intake_context->>meteredBillingOffer', null).select('id').maybeSingle()),
      TIMEOUT_LIMITS.DATABASE, 'Save protected replacement decision');
      if (isSlotConflict(saved.error)) return slotUnavailable();
      if (saved.error) return failed();
      return saved.data ? privateResponse({ replacement: plan.action === 'accept_replacement' ? 'accepted' : 'declined',
        revision: plan.workflow.revision, testMode: true }, 200) : conflict();
    }
    const plan = planExistingRehearsalDecision(env, { ...base, ...input.data });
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
      intake_context: plan.action === 'book' ? { ...context, customerBookedSuggestionId: plan.match.suggestionId,
        ...protectedVisitNoticePatch(row.intake_context, 'booked', plan.workflow.revision) } : context,
      ...booking,
    }).eq('id', plan.match.id).eq('service', plan.match.service).eq('email', plan.match.email).eq('user_id', plan.match.userId)
      .eq('intake_context->>requestMode', existingVisitRehearsalMode).eq('intake_context->>kind', 'visit_request')
      .eq('updated_at', row.updated_at).eq('intake_context->workflow->>revision', String(plan.match.revision))
      .eq('intake_context->workflow->>state', plan.match.state).eq('intake_context->timeSuggestion->>id', plan.match.suggestionId)
      .is('visit_scheduled_start', null).is('visit_scheduled_end', null).is('visit_change_request', null)
      .select('id').maybeSingle()), TIMEOUT_LIMITS.DATABASE, 'Save the fictional customer decision');
    if (isSlotConflict(saved.error)) return slotUnavailable();
    if (saved.error) return failed();
    if (!saved.data) return conflict();
    return privateResponse({ booked: plan.action === 'book', reply: plan.timeSuggestion.reply,
      revision: plan.workflow.revision, testMode: true }, 200);
  } catch {
    return failed();
  }
}
