import { isDeepStrictEqual } from 'node:util';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyAdmin } from '@/lib/api-auth';
import { TIMEOUT_LIMITS, withTimeout } from '@/lib/api-timeout';
import { hasUnresolvedOrdinaryLiveBookingHold } from '@/lib/ordinary-live-booking-hold-gate';
import { ordinaryBookingHoldAttemptKey } from '@/lib/ordinary-visit-booking-hold';
import { operationalVisitMode } from '@/lib/operational-visit-access';
import { operationalVisitBookingSettings, readOperationalBookingContext } from '@/lib/operational-visit-booking';
import { protectedVisitNoticeAtRevision, protectedVisitNoticePatch } from '@/lib/protected-visit-notice-intents';
import { readBoundedVisitJson } from '@/lib/read-small-visit-json';
import { getSupabaseAdmin } from '@/lib/supabase';
import { matchesVisitRequestPilotOrigin } from '@/lib/visit-request-pilot';
import { advanceTestVisit } from '@/lib/visit-workflow';

export const dynamic = 'force-dynamic';

const requestBody = z.object({
  revision: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER - 1),
  confirmDecline: z.literal(true),
}).strict();
const identity = z.object({ id: z.uuid(), user_id: z.uuid().nullable(), email: z.email(), updated_at: z.iso.datetime({ offset: true }) });
const respond = (body: object, status = 200) => NextResponse.json(body, { status, headers: {
  'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow',
} });
const unavailable = () => respond({ error: 'This request is unavailable.' }, 404);
const conflict = () => respond({ error: 'This request changed. Refresh before continuing.' }, 409);
const failed = () => respond({ error: 'Could not verify the request update.' }, 503);

export async function POST(request: Request, { params }: { params: Promise<{ reference: string }> }) {
  const settings = operationalVisitBookingSettings();
  if (!settings || /[?#]/.test(request.url) || !matchesVisitRequestPilotOrigin(request, settings.origin)) return unavailable();
  if (request.headers.get('content-type')?.split(';')[0]?.trim() !== 'application/json') return respond({ error: 'JSON is required.' }, 415);
  try {
    const reference = z.uuid().safeParse((await params).reference);
    if (!reference.success) return unavailable();
    const auth = await verifyAdmin();
    if (auth.error || auth.user.id !== settings.ownerId) return unavailable();
    const raw = await readBoundedVisitJson(request, 1024);
    if (!raw.ok) return respond({ error: raw.error }, raw.status);
    const input = requestBody.safeParse(raw.data);
    if (!input.success) return respond({ error: 'Confirm declining this unbooked request.' }, 400);

    const db = getSupabaseAdmin();
    const scoped = () => db.from('projects');
    const result = await withTimeout(Promise.resolve(scoped()
      .select('id,user_id,email,updated_at,intake_context,visit_scheduled_start,visit_scheduled_end,visit_change_request')
      .eq('id', reference.data).eq('service', 'visit-request').eq('status', 'submitted')
      .eq('intake_context->>requestMode', operationalVisitMode).maybeSingle()), TIMEOUT_LIMITS.DATABASE, 'Read request for owner decline');
    if (result.error) return failed();
    const row = result.data;
    const exact = identity.safeParse(row);
    if (!row || !exact.success || exact.data.id !== reference.data || exact.data.user_id === settings.ownerId) return unavailable();
    if (row.visit_scheduled_start !== null || row.visit_scheduled_end !== null || row.visit_change_request !== null) return conflict();
    const context = readOperationalBookingContext(row.intake_context);
    if (!context || context.workflow.revision !== input.data.revision
      || context.operationalHostedCardTestFixture === true || context.operationalOrdinaryCardTestEligible === true) return conflict();
    if (hasUnresolvedOrdinaryLiveBookingHold(context) || [ordinaryBookingHoldAttemptKey, 'operationalOrdinaryStripeTestHoldDispatch'].some(key =>
      Object.prototype.hasOwnProperty.call(context, key))) return respond({
      error: 'Review the existing card hold before declining this request.', code: 'booking_hold_needs_review',
    }, 409);

    // The shared transition records a decline and appends the actor. It never
    // reserves time, settles money, or contacts a provider for this action.
    const at = new Date().toISOString();
    const workflow = advanceTestVisit(context.workflow, 'decline', at, settings.ownerId);
    if (!workflow) return conflict();
    const updatedContext = {
      ...context, workflow, ...protectedVisitNoticePatch(context, 'declined', workflow.revision),
    };
    if (protectedVisitNoticeAtRevision(updatedContext, workflow.revision)?.event !== 'declined'
      || !isDeepStrictEqual(operationalVisitBookingSettings(), settings)) return conflict();

    const write = scoped().update({ intake_context: updatedContext, updated_at: at })
      .eq('id', reference.data).eq('service', 'visit-request').eq('status', 'submitted')
      .eq('intake_context->>requestMode', operationalVisitMode)
      .eq('email', exact.data.email).eq('updated_at', exact.data.updated_at)
      .eq('intake_context', JSON.stringify(row.intake_context))
      .is('visit_scheduled_start', null).is('visit_scheduled_end', null).is('visit_change_request', null);
    if (exact.data.user_id === null) write.is('user_id', null);
    else write.eq('user_id', exact.data.user_id);
    const committed = await withTimeout(Promise.resolve(write.select('id,intake_context').maybeSingle()),
      TIMEOUT_LIMITS.DATABASE, 'Save owner decline');
    if (committed.error) return failed();
    if (committed.data?.id !== reference.data || !isDeepStrictEqual(committed.data.intake_context, updatedContext)) return conflict();
    return respond({ outcome: 'declined', revision: workflow.revision, delivery: 'disabled', charge: 'disabled' });
  } catch { return failed(); }
}
