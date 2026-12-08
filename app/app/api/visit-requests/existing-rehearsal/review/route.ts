import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { protectedVisitNoticePatch } from '@/lib/protected-visit-notice-intents';
import { verifyAdmin } from '@/lib/api-auth';
import { withTimeout, TIMEOUT_LIMITS } from '@/lib/api-timeout';
import { getSupabaseAdmin } from '@/lib/supabase';
import {
  existingVisitRehearsalEmail,
  existingVisitRehearsalMode,
  matchesExistingVisitRehearsalOrigin,
} from '@/lib/existing-visit-rehearsal-guard.mjs';
import { existingVisitRehearsalConfigIssues } from '@/lib/existing-visit-rehearsal-profile.mjs';
import { planExistingRehearsalChangeResolution, planExistingRehearsalDecline, planExistingRehearsalProposal, planExistingRehearsalReplacementOffer, planExistingRehearsalReview, planExistingRehearsalTerms } from '@/lib/existing-visit-rehearsal-review';
import { testMeteredQuoteMinutes } from '@/lib/visit-billing-consent';
import { MAX_DRIVE_MINUTES } from '@/lib/visit-scheduling';
import { proposedTravelMinutes } from '@/lib/visit-time-suggestion';
import { readBoundedVisitJson } from '@/lib/read-small-visit-json';
import { visitChangeKinds } from '@/lib/visit-change-request';
import { checkVisitReservation, visitDayFull, visitDriveNotVerified, visitWindowOverlap } from '@/lib/visit-reservation-check';

export const dynamic = 'force-dynamic';

const privateResponse = (body: object, status: number) => NextResponse.json(body, { status, headers: {
  'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow',
} });
const unavailable = () => privateResponse({ error: 'Rehearsal unavailable.' }, 404);
const conflict = () => privateResponse({ error: 'The fictional visit changed. Reopen the rehearsal before continuing.' }, 409);
const failed = () => privateResponse({ error: 'Rehearsal could not be verified.' }, 503);
function unavailableProposal(check: Extract<Awaited<ReturnType<typeof checkVisitReservation>>, { ok: false }>) {
  if (check.status === 503) return failed();
  const slot = check.error === visitWindowOverlap ? 'overlap' : check.error === visitDayFull ? 'day_full'
    : check.error === visitDriveNotVerified ? 'drive_not_verified' : 'not_available';
  // Only a fixed code, not data about a neighbor, goes to Operations.
  return privateResponse({ reason: 'slot_unavailable', slot, error: 'Choose another day for this test quote.' }, 409);
}
const checkedProposal = (revision: number) => privateResponse({ checked: true, revision, testMode: true }, 200);
const revision = z.number().int().nonnegative();
const proposalFields = { revision, date: z.string().length(10), time: z.string().length(5),
  quotedTravelMinutes: proposedTravelMinutes, checkOnly: z.literal(true).optional(), driveMinutes: z.number().int().min(0).max(MAX_DRIVE_MINUTES).optional() };
const operatorInput = z.discriminatedUnion('action', [
  z.object({ action: z.literal('review'), revision }).strict(),
  z.object({ action: z.literal('decline_request'), revision }).strict(),
  z.object({ action: z.literal('resolve_change'), revision, kind: z.enum(visitChangeKinds),
    resolution: z.enum(['keep_booking', 'cancel_booking']) }).strict(),
  z.object({ action: z.literal('offer_terms'), revision, caps: testMeteredQuoteMinutes.shape.capMinutes }).strict(),
  z.object({ action: z.literal('propose'), ...proposalFields }).strict(),
  z.object({ action: z.literal('offer_replacement'), ...proposalFields }).strict(),
]);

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
    const input = operatorInput.safeParse(body.data);
    if (!input.success) return privateResponse({ error: 'Invalid rehearsal review.' }, 400);
    const auth = await verifyAdmin();
    if (auth.error || auth.user.id !== env.CALMER_EXISTING_REHEARSAL_OWNER_ID) return unavailable();
    const visitId = env.CALMER_EXISTING_REHEARSAL_VISIT_ID ?? '';
    const customerId = env.CALMER_EXISTING_REHEARSAL_CUSTOMER_ID ?? '';
    const db = getSupabaseAdmin();
    const loaded = await withTimeout(Promise.resolve(db.from('projects')
      .select('id,service,email,user_id,updated_at,intake_context,visit_scheduled_start,visit_scheduled_end,visit_change_request')
      .eq('id', visitId).eq('service', 'visit-request').eq('email', existingVisitRehearsalEmail)
      .eq('user_id', customerId).eq('intake_context->>requestMode', existingVisitRehearsalMode)
      .maybeSingle()),
    TIMEOUT_LIMITS.DATABASE, 'Read fixture for private owner action');
    if (loaded.error) return failed();
    const row = loaded.data;
    if (!row || typeof row.updated_at !== 'string' || !Number.isFinite(Date.parse(row.updated_at))) return unavailable();
    const base = { request, fixture: row, session: { userId: auth.user.id, isAdmin: true },
      expectedRevision: input.data.revision };
    const now = Date.now();
    if (input.data.action === 'offer_replacement') {
      const plan = planExistingRehearsalReplacementOffer(env, { ...base, ...input.data, suggestionId: randomUUID(), now });
      if (!plan.ok) return plan.status === 404 ? unavailable() : plan.status === 409 ? conflict()
        : privateResponse({ error: 'Choose a different future Eastern time and travel estimate.' }, 400);
      const suggestion = plan.replacement.suggestion;
      const available = await withTimeout(checkVisitReservation(db, {
        reference: visitId, date: suggestion.date, window: { start: suggestion.start, end: suggestion.end }, now, suggesting: true,
      }), TIMEOUT_LIMITS.DATABASE, 'Check protected replacement availability');
      if (!available.ok) return unavailableProposal(available);
      if (input.data.checkOnly) return checkedProposal(input.data.revision);
      // This write never changes the original reservation.
      const saved = await withTimeout(Promise.resolve(db.from('projects').update({
        intake_context: { ...row.intake_context, workflow: plan.workflow, protectedReplacement: plan.replacement,
          ...protectedVisitNoticePatch(row.intake_context, 'replacement_offered', plan.workflow.revision) },
      }).eq('id', plan.match.id).eq('service', plan.match.service).eq('email', plan.match.email)
        .eq('user_id', plan.match.userId).eq('intake_context->>requestMode', existingVisitRehearsalMode)
        .eq('intake_context->>kind', 'visit_request').eq('updated_at', row.updated_at)
        .eq('intake_context->workflow->>revision', String(plan.match.revision)).eq('intake_context->workflow->>state', plan.match.state)
        .eq('intake_context->>customerBookedSuggestionId', plan.match.suggestionId)
        .eq('visit_scheduled_start', plan.match.scheduledStart).eq('visit_scheduled_end', plan.match.scheduledEnd)
        .gt('visit_scheduled_start', new Date(now).toISOString())
        .eq('visit_change_request->>id', plan.match.pendingId).eq('visit_change_request->>kind', 'reschedule')
        .is('intake_context->>meteredBillingOffer', null).select('id').maybeSingle()),
      TIMEOUT_LIMITS.DATABASE, 'Save protected replacement quote without changing the reservation');
      if (saved.error) return failed();
      return saved.data ? privateResponse({ state: plan.workflow.state, revision: plan.workflow.revision,
        replacementOffered: true, testMode: true }, 200) : conflict();
    }
    if (input.data.action === 'resolve_change') {
      const resolution = planExistingRehearsalChangeResolution(env, { ...base, ...input.data, now });
      if (!resolution.ok) return resolution.status === 404 ? unavailable() : conflict();
      const saved = await withTimeout(Promise.resolve(db.from('projects').update({
        intake_context: { ...row.intake_context, workflow: resolution.workflow, protectedReplacement: null,
          ...(resolution.cancel ? protectedVisitNoticePatch(row.intake_context, 'canceled', resolution.workflow.revision) : {}) },
        visit_change_request: null,
        ...(resolution.cancel ? { visit_scheduled_start: null, visit_scheduled_end: null, visit_route_check: null } : {}),
      }).eq('id', resolution.match.id).eq('service', resolution.match.service).eq('email', resolution.match.email)
        .eq('user_id', resolution.match.userId).eq('intake_context->>requestMode', existingVisitRehearsalMode)
        .eq('updated_at', row.updated_at).eq('intake_context->workflow->>revision', String(resolution.match.revision))
        .eq('intake_context->workflow->>state', resolution.match.state)
        .eq('intake_context->>customerBookedSuggestionId', resolution.match.suggestionId)
        .eq('visit_scheduled_start', resolution.match.scheduledStart).eq('visit_scheduled_end', resolution.match.scheduledEnd)
        .gt('visit_scheduled_start', new Date(now).toISOString())
        .eq('visit_change_request->>id', resolution.match.pendingId).eq('visit_change_request->>kind', resolution.match.pendingKind)
        .is('intake_context->>meteredBillingOffer', null).select('id').maybeSingle()),
      TIMEOUT_LIMITS.DATABASE, 'Resolve one fictional change without payment or notification');
      if (saved.error) return failed();
      if (!saved.data) return conflict();
      return privateResponse({ state: resolution.workflow.state, revision: resolution.workflow.revision,
        resolved: resolution.cancel ? 'canceled' : 'kept', testMode: true }, 200);
    }
    if (input.data.action !== 'offer_terms' && (row.visit_scheduled_start !== null || row.visit_scheduled_end !== null)) {
      return conflict();
    }
    const plan = input.data.action === 'review'
      ? planExistingRehearsalReview(env, { ...base, reviewedAt: new Date(now).toISOString() })
      : input.data.action === 'decline_request' ? planExistingRehearsalDecline(env, { ...base, closedAt: new Date(now).toISOString() })
      : input.data.action === 'offer_terms' ? planExistingRehearsalTerms(env, { ...base, fixture: row, caps: input.data.caps, now })
      : planExistingRehearsalProposal(env, { ...base, ...input.data, suggestionId: randomUUID(), now });
    if (!plan.ok) return plan.status === 404 ? unavailable() : plan.status === 409 ? conflict()
      : privateResponse({ error: input.data.action === 'offer_terms' ? 'Each test limit must cover the matching estimate.'
        : 'Choose a valid future Eastern time and travel estimate.' }, 400);
    const terms = plan.action === 'offer_terms' ? plan : null;
    const timeSuggestion = plan.action === 'propose' ? plan.timeSuggestion : null;
    if (timeSuggestion) {
      // Same one-visit rule as customer acceptance: do not treat a quote's
      // trip estimate as proof of the drive from a different appointment.
      const check = await withTimeout(checkVisitReservation(db, {
        reference: visitId, date: timeSuggestion.date,
        window: { start: timeSuggestion.start, end: timeSuggestion.end }, now, suggesting: true,
      }), TIMEOUT_LIMITS.DATABASE, 'Check protected proposal availability');
      if (!check.ok) return unavailableProposal(check);
      if (input.data.action === 'propose' && input.data.checkOnly) return checkedProposal(input.data.revision);
    }
    // Match both revision and the observed updated_at to avoid replacing an
    // unrelated concurrent change to the fictional record's JSON.
    const write = db.from('projects')
      .update({ intake_context: { ...row.intake_context, workflow: plan.workflow,
        ...(timeSuggestion ? { timeSuggestion, ...protectedVisitNoticePatch(row.intake_context, 'quote_ready', plan.workflow.revision) } : {}),
        ...(plan.action === 'decline_request' ? protectedVisitNoticePatch(row.intake_context, 'declined', plan.workflow.revision) : {}),
        ...(terms ? { billingApprovalRevision: terms.offer.approvalRevision, meteredBillingOffer: terms.offer } : {}) } })
      .eq('id', plan.match.id).eq('service', plan.match.service).eq('email', plan.match.email)
      .eq('user_id', plan.match.userId).eq('intake_context->>requestMode', existingVisitRehearsalMode)
      .eq('intake_context->>kind', 'visit_request').eq('updated_at', row.updated_at)
      .eq('intake_context->workflow->>revision', String(plan.match.revision))
      .eq('intake_context->workflow->>state', plan.match.state);
    const scoped = terms ? write.eq('visit_scheduled_start', terms.match.scheduledStart)
      .eq('visit_scheduled_end', terms.match.scheduledEnd).eq('intake_context->>customerBookedSuggestionId', terms.match.suggestionId)
      .is('visit_change_request', null).is('intake_context->>meteredBillingOffer', null)
      : write.is('visit_scheduled_start', null).is('visit_scheduled_end', null);
    const guarded = plan.action === 'decline_request' ? scoped.is('visit_change_request', null)
      .is('intake_context->>customerBookedSuggestionId', null).is('intake_context->>meteredBillingOffer', null) : scoped;
    const saved = await withTimeout(Promise.resolve(guarded.select('id').maybeSingle()),
      TIMEOUT_LIMITS.DATABASE, 'Save one fictional owner action');
    if (saved.error) return failed();
    if (!saved.data) return conflict();
    return privateResponse({ state: plan.workflow.state, revision: plan.workflow.revision, ...(timeSuggestion ? { proposed: true } : {}), ...(terms ? { offered: true } : {}), testMode: true }, 200);
  } catch {
    return failed();
  }
}
