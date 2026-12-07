import { NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyAuth } from '@/lib/api-auth';
import { withTimeout, TIMEOUT_LIMITS } from '@/lib/api-timeout';
import { getSupabaseAdmin } from '@/lib/supabase';
import {
  existingVisitRehearsalEmail, existingVisitRehearsalMode, matchesExistingVisitRehearsalOrigin, permitsExistingVisitRehearsalAction,
} from '@/lib/existing-visit-rehearsal-guard.mjs';
import { existingVisitRehearsalConfigIssues } from '@/lib/existing-visit-rehearsal-profile.mjs';
import { projectExistingRehearsalMeter } from '@/lib/existing-visit-rehearsal-meter-read';
import { previewVisitTip, readSavedTestVisitTip, readVisitRating, visitRating, visitTipPercent } from '@/lib/visit-feedback';
import { workflowSchema } from '@/lib/visit-workflow';
import { readBoundedVisitJson } from '@/lib/read-small-visit-json';

export const dynamic = 'force-dynamic';
const revision = z.number().int().nonnegative();
const inputSchema = z.union([
  z.object({ revision, rating: visitRating }).strict(),
  z.object({ revision, tipPercent: visitTipPercent }).strict(),
]);
const privateResponse = (body: object, status: number) => NextResponse.json(body, { status, headers: {
  'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow',
} });
const unavailable = () => privateResponse({ error: 'Rehearsal unavailable.' }, 404);
const conflict = () => privateResponse({ error: 'Feedback changed. Refresh to see your saved choices.' }, 409);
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
    if (!input.success) return privateResponse({ error: 'Choose a valid test rating or tip percentage.' }, 400);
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
    TIMEOUT_LIMITS.DATABASE, 'Read the protected test checkout');
    if (loaded.error) return failed();
    const row = loaded.data;
    if (!row || typeof row.updated_at !== 'string' || !Number.isFinite(Date.parse(row.updated_at))) return unavailable();
    const context = row.intake_context;
    if (!permitsExistingVisitRehearsalAction(env, { request, operation: 'feedback', visitId, row,
      session: { userId: auth.user.id, isAdmin: false } })) return unavailable();
    const workflow = workflowSchema.safeParse(context?.workflow);
    if (context?.kind !== 'visit_request' || !workflow.success || workflow.data.state !== 'accepted') return unavailable();
    const now = Date.now();
    const meter = projectExistingRehearsalMeter({ offer: context.meteredBillingOffer,
      approvalRevision: context.billingApprovalRevision, consentHistory: context.meteredBillingConsentHistory,
      user_id: auth.user.id, scheduledStart: row.visit_scheduled_start, scheduledEnd: row.visit_scheduled_end,
      clock: context.meteredVisitClock, checkout: context.meteredCheckoutPreview,
    }, now, false);
    if (!meter?.checkout || meter.status !== 'visit_ended') return unavailable();
    const { revision } = input.data;
    const timestamp = new Date(now).toISOString();
    let field: 'protectedTestTip' | 'visitFeedback';
    let record: { percent: number; cents: number; selectedAt: string } | { rating: string; submittedAt: string };
    let response: object;
    let alreadySaved: boolean;
    if ('tipPercent' in input.data) {
      field = 'protectedTestTip';
      const percent = input.data.tipPercent;
      const cents = previewVisitTip(meter.checkout.onSiteCents, percent);
      const tip = { percent, cents };
      record = { ...tip, selectedAt: timestamp };
      response = { tip, testMode: true, revision: workflow.data.revision };
      alreadySaved = readSavedTestVisitTip(context[field], meter.checkout.onSiteCents)?.percent === percent;
    } else {
      field = 'visitFeedback';
      const { rating } = input.data;
      record = { rating, submittedAt: timestamp };
      response = { rating, testMode: true };
      alreadySaved = readVisitRating(context[field]) === rating;
    }
    if (alreadySaved) return privateResponse(response, 200);
    if (context[field] != null || revision !== workflow.data.revision) return conflict();

    const saved = await withTimeout(Promise.resolve(db.from('projects').update({
      intake_context: { ...context, workflow: { ...workflow.data, revision: revision + 1 }, [field]: record },
    }).eq('id', visitId).eq('service', 'visit-request').eq('email', existingVisitRehearsalEmail).eq('user_id', auth.user.id)
      .eq('intake_context->>requestMode', existingVisitRehearsalMode).eq('intake_context->>kind', 'visit_request')
      .eq('updated_at', row.updated_at).eq('intake_context->workflow->>revision', String(revision))
      .eq('intake_context->workflow->>state', 'accepted').is(`intake_context->>${field}`, null).select('id').maybeSingle()),
    TIMEOUT_LIMITS.DATABASE, 'Record one fictional feedback choice');
    if (saved.error) return failed();
    return saved.data ? privateResponse(field === 'protectedTestTip' ? { ...response, revision: revision + 1 } : response, 201) : conflict();
  } catch {
    return failed();
  }
}
