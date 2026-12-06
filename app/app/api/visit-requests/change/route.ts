import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyAuth } from '@/lib/api-auth';
import { checkRateLimit } from '@/lib/rate-limit';
import { withTimeout, TIMEOUT_LIMITS } from '@/lib/api-timeout';
import { getSupabaseAdmin } from '@/lib/supabase';
import { readSmallVisitJson } from '@/lib/read-small-visit-json';
import { isSameLocalVisitOrigin, visitChangeRequestTestEnabled } from '@/lib/visit-request-test-mode';
import { verifiedVisitTrackingEmail } from '@/lib/visit-tracking';
import { advanceTestVisit, workflowSchema } from '@/lib/visit-workflow';
import { readTimeSuggestion, timeSuggestionReply } from '@/lib/visit-time-suggestion';
import { buildVisitWindow } from '@/lib/visit-scheduling';
import { checkVisitReservation } from '@/lib/visit-reservation-check';
import { canRequestVisitChange, readPendingVisitChange, visitChangeKinds } from '@/lib/visit-change-request';

export const dynamic = 'force-dynamic';
const inputSchema = z.union([
  z.object({ reference: z.uuid(), scheduledStart: z.iso.datetime({ offset: true }), kind: z.enum(visitChangeKinds) }).strict(),
  z.object({ reference: z.uuid(), suggestionId: z.uuid(), reply: z.union([timeSuggestionReply, z.literal('book')]) }).strict(),
]);
const response = (body: object, status: number) => NextResponse.json(body, {
  status, headers: { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow' },
});
const unavailable = () => response({ error: 'This test appointment is unavailable.' }, 404);
const conflict = () => response({ error: 'A change is already pending or the appointment changed. Refresh to check.' }, 409);
const slotUnavailable = () => response({ reason: 'slot_unavailable', error: 'That time is no longer available. Ask Abe for another time.' }, 409);
const failed = () => response({ error: 'Could not save your test change request.' }, 503);

export async function POST(request: Request) {
  if (!visitChangeRequestTestEnabled()) return unavailable();
  if (!isSameLocalVisitOrigin(request)) return response({ error: 'Invalid request origin.' }, 403);
  if (request.headers.get('content-type')?.split(';')[0]?.trim() !== 'application/json') return response({ error: 'Invalid request.' }, 415);
  try {
    const auth = await verifyAuth();
    if (auth.error) return response({ error: 'Sign in to request a change.' }, 401);
    const email = verifiedVisitTrackingEmail(auth.user);
    if (!email) return unavailable();
    const limit = await checkRateLimit('visit-change-request:' + auth.user.id, { maxAttempts: 6, windowSeconds: 60 }, 'local visit change request');
    if (!limit.allowed) return response({ error: 'Try again shortly.' }, 429);
    const input = inputSchema.safeParse(await readSmallVisitJson(request));
    if (!input.success) return response({ error: 'Invalid request.' }, 400);
    const { reference } = input.data;
    const db = getSupabaseAdmin();
    const row = await withTimeout(Promise.resolve(db.from('projects')
      .select('email,intake_context,visit_scheduled_start,visit_change_request')
      .eq('id', reference).eq('service', 'visit-request').eq('user_id', auth.user.id).maybeSingle()),
    TIMEOUT_LIMITS.DATABASE, 'Read linked visit for change');
    if (row.error) return failed();
    const visit = row.data;
    const context = visit?.intake_context;
    const workflow = workflowSchema.safeParse(context?.workflow);
    if (visit?.email !== email || context?.kind !== 'visit_request' || !workflow.success) return unavailable();
    if ('suggestionId' in input.data) {
      const suggestion = readTimeSuggestion(context.timeSuggestion);
      const { suggestionId, reply } = input.data;
      if (reply === 'book') {
        // This path books a fictional appointment only. It does not create
        // payment consent, a payment operation, or an outbound notification.
        if (!email.endsWith('.invalid') || reference === process.env.VISIT_STRIPE_SANDBOX_VISIT_ID
          || context.billingSandboxAgreement !== undefined) return unavailable();
        if (suggestion?.id !== suggestionId || !suggestion.priceEstimate) return conflict();
        if (workflow.data.state === 'accepted' && suggestion.reply === 'works'
          && context.customerBookedSuggestionId === suggestionId
          && typeof visit.visit_scheduled_start === 'string' && Date.parse(visit.visit_scheduled_start) === Date.parse(suggestion.start)) {
          return response({ reply: 'works', booked: true }, 200);
        }
        if (workflow.data.state !== 'under_review' || visit.visit_scheduled_start !== null
          || suggestion.reply || context.billingArrivalClaim !== undefined || visit.visit_change_request !== null) return conflict();
        const now = Date.now();
        const minutes = (Date.parse(suggestion.end) - Date.parse(suggestion.start)) / 60_000;
        const window = buildVisitWindow(suggestion.date, suggestion.time, minutes, now);
        if (!window || window.start !== suggestion.start || window.end !== suggestion.end) return slotUnavailable();
        const next = advanceTestVisit(workflow.data, 'accept_test', new Date(now).toISOString(), auth.user.id);
        if (!next) return conflict();
        const check = await withTimeout(checkVisitReservation(db, {
          reference, date: suggestion.date, window, now, driveMinutes: suggestion.driveMinutes,
        }), TIMEOUT_LIMITS.DATABASE, 'Recheck proposed test visit availability');
        if (!check.ok) return check.status === 503 ? failed() : slotUnavailable();
        const updated = await withTimeout(Promise.resolve(db.from('projects').update({
          intake_context: { ...context, workflow: next, timeSuggestion: { ...suggestion, reply: 'works' },
            customerBookedSuggestionId: suggestionId },
          visit_scheduled_start: window.start, visit_scheduled_end: window.end, visit_route_check: check.routeCheck,
        }).eq('id', reference).eq('service', 'visit-request').eq('user_id', auth.user.id).eq('email', email)
          .is('visit_scheduled_start', null).is('visit_change_request', null).is('intake_context->>billingArrivalClaim', null)
          .eq('intake_context->workflow->>revision', String(workflow.data.revision))
          .eq('intake_context->timeSuggestion->>id', suggestionId).select('id').maybeSingle()),
        TIMEOUT_LIMITS.DATABASE, 'Book linked fictional visit');
        if (updated.error?.code === '23P01' || (updated.error?.code === 'P0001'
          && ['visit_daily_capacity_exceeded', 'visit_route_check_stale', 'visit_travel_gap_too_short'].includes(updated.error.message))) {
          return slotUnavailable();
        }
        if (updated.error) return failed();
        return updated.data ? response({ reply: 'works', booked: true }, 200) : conflict();
      }
      if (suggestion?.priceEstimate && reply === 'works') return conflict();
      if (workflow.data.state !== 'under_review' || visit.visit_scheduled_start !== null
        || suggestion?.id !== suggestionId || Date.parse(suggestion.start) <= Date.now()) return conflict();
      if (suggestion.reply) return suggestion.reply === reply ? response({ reply }, 200) : conflict();
      const updated = await withTimeout(Promise.resolve(db.from('projects').update({
        intake_context: { ...context, workflow: { ...workflow.data, revision: workflow.data.revision + 1 },
          timeSuggestion: { ...suggestion, reply } },
      }).eq('id', reference).eq('service', 'visit-request').eq('user_id', auth.user.id).eq('email', email)
        .is('visit_scheduled_start', null).eq('intake_context->workflow->>revision', String(workflow.data.revision))
        .eq('intake_context->timeSuggestion->>id', suggestionId).select('id').maybeSingle()),
      TIMEOUT_LIMITS.DATABASE, 'Save linked test time reply');
      if (updated.error) return failed();
      return updated.data ? response({ reply }, 200) : conflict();
    }
    const { scheduledStart, kind } = input.data;
    if (visit.visit_scheduled_start !== scheduledStart || !canRequestVisitChange(workflow.data.state, visit.visit_scheduled_start)
      || context.billingArrivalClaim !== undefined) return conflict();
    if (visit.visit_change_request != null) {
      return readPendingVisitChange(visit.visit_change_request)?.kind === kind
        ? response({ pending: kind }, 200) : conflict();
    }
    // Write only this independent column. Recheck the owner-approved slot and
    // revision so an older page cannot submit against a replaced appointment.
    const now = new Date().toISOString();
    const updated = await withTimeout(Promise.resolve(db.from('projects').update({
      visit_change_request: { id: randomUUID(), kind, requestedAt: now },
    }).eq('id', reference).eq('service', 'visit-request').eq('user_id', auth.user.id).eq('email', email)
      .eq('visit_scheduled_start', visit.visit_scheduled_start).gt('visit_scheduled_start', now)
      .eq('intake_context->workflow->>revision', String(workflow.data.revision))
      .is('intake_context->>billingArrivalClaim', null).is('visit_change_request', null).select('id').maybeSingle()),
    TIMEOUT_LIMITS.DATABASE, 'Save local visit change request');
    if (updated.error) return failed();
    return updated.data ? response({ pending: kind }, 201) : conflict();
  } catch { return failed(); }
}
