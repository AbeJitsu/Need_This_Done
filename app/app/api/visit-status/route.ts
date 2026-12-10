import { isMeteredVisitRecord } from '@/lib/visit-pricing';
import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase';
import { visitMeteredConsentTestEnabled, visitRequestTestEnabled } from '@/lib/visit-request-test-mode';
import { trackingInputSchema, verifiedVisitTrackingScope } from '@/lib/visit-tracking';
import { matchingTestMeteredConsent, readTestMeteredOffer, readTestVisitCustomerMeter } from '@/lib/visit-billing-consent';
import { visitCustomerMeterStatus } from '@/lib/visit-meter';
import { workflowSchema } from '@/lib/visit-workflow';
import { operationalVisitAccessSettings, operationalVisitMode } from '@/lib/operational-visit-access';
import { projectOperationalSignedInVisitClock } from '@/lib/operational-signed-in-visit-clock';
import { localOperationalGuestArrivalSettings, matchesLocalOperationalGuestArrivalRequest } from '@/lib/operational-visit-clock';
import { projectOperationalVisitArrival } from '@/lib/operational-visit-arrival';
import { matchesVisitRequestPilotOrigin } from '@/lib/visit-request-pilot';
import { readSmallVisitJson } from '@/lib/read-small-visit-json';
import { withTimeout, TIMEOUT_LIMITS } from '@/lib/api-timeout';
import { checkRateLimit, RATE_LIMITS } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';
const response = (body: object, status: number) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow' } });
const unavailable = () => response({ error: 'This tracking link is unavailable.' }, 404);

export async function POST(request: NextRequest) {
  const local = visitRequestTestEnabled();
  const operational = local ? null : operationalVisitAccessSettings();
  if (!local && !operational) return unavailable();
  if (operational && !matchesVisitRequestPilotOrigin(request, operational.origin)) return unavailable();
  try {
    const limit = await checkRateLimit(operational ? 'operational-visit-status' : 'local-visit-status-test', RATE_LIMITS.API_GENERAL, 'visit status', { denyWhenUnavailable: Boolean(operational) });
    if (limit.unavailable) return unavailable();
    if (!limit.allowed) return response({ error: 'Try again shortly.' }, 429);
    if (!request.headers.get('content-type')?.startsWith('application/json')) return unavailable();
    const input = trackingInputSchema.safeParse(await readSmallVisitJson(request));
    if (!input.success) return unavailable();
    const rehearsal = local ? localOperationalGuestArrivalSettings() : null;
    const pinned = rehearsal && input.data.reference === rehearsal.visitId ? rehearsal : null;
    if (pinned && !matchesLocalOperationalGuestArrivalRequest(request, pinned.origin)) return unavailable();
    const projects = getSupabaseAdmin().from('projects');
    const query = (pinned
      ? projects.select('id,email,intake_context,user_id,visit_scheduled_start,visit_scheduled_end')
      : projects.select('intake_context,user_id,visit_scheduled_start,visit_scheduled_end'))
      .eq('id', input.data.reference).eq('service', 'visit-request');
    if (operational || pinned) query.eq('intake_context->>requestMode', operationalVisitMode);
    if (pinned) query.eq('user_id', pinned.userId);
    const row = await withTimeout(Promise.resolve(query.maybeSingle()), TIMEOUT_LIMITS.DATABASE, 'Read visit status');
    if (row.error || !row.data || row.data.intake_context?.kind !== 'visit_request') return unavailable();
    const context = row.data.intake_context;
    const workflow = workflowSchema.safeParse(context.workflow);
    if (!workflow.success) return unavailable();
    const now = Date.now();
    const scope = verifiedVisitTrackingScope({ tracking: context.tracking, arrivalTracking: context.arrivalTracking }, input.data.token, now);
    if (!scope) return unavailable();
    if (local && context.requestMode === operationalVisitMode) {
      // Ordinary rows never fall through to the legacy fictional timer.
      // A capability may read only its exact pinned fake row and purpose.
      if (pinned && (!('id' in row.data) || row.data.id !== pinned.visitId || row.data.user_id !== pinned.userId
        || !('email' in row.data) || typeof row.data.email !== 'string' || !row.data.email.endsWith('.invalid'))) return unavailable();
      if (scope === 'status') return response({ status: workflow.data.state, testMode: true }, 200);
      if (!pinned) return unavailable();
      const arrival = projectOperationalSignedInVisitClock(context, row.data, pinned.userId, pinned.ownerId, now, { arrivalOnly: true });
      return arrival ? response({ ...arrival, testMode: true }, 200) : unavailable();
    }
    if (pinned && context.requestMode !== operationalVisitMode) return unavailable();
    if (operational) {
      if (context.requestMode !== operationalVisitMode) return unavailable();
      // A general status invitation never gains timer access.
      if (scope === 'status') return response({ status: workflow.data.state, testMode: false }, 200);
      if (process.env.CALMER_OPERATIONAL_VISIT_ARRIVAL_STATUS_ENABLED !== 'true') return unavailable();
      const arrival = projectOperationalVisitArrival(context, row.data, workflow.data.state, now);
      return arrival ? response(arrival, 200) : unavailable();
    }
    const timerLink = scope === 'arrival';
    if (isMeteredVisitRecord(context)) {
      const offer = visitMeteredConsentTestEnabled() && workflow.data.state === 'accepted'
        ? readTestMeteredOffer(context, row.data.visit_scheduled_start, row.data.visit_scheduled_end) : null;
      const agreed = offer && matchingTestMeteredConsent(context.meteredBillingConsentHistory, row.data.user_id, offer);
      const meter = readTestVisitCustomerMeter(context, row.data.user_id, offer, now);
      const requestedStatus = workflow.data.state === 'accepted' && !agreed ? 'quote_ready' : workflow.data.state;
      const milestone = visitCustomerMeterStatus(meter);
      if (timerLink && (!meter || !milestone)) return unavailable();
      // Only the separate arrival token includes whole elapsed minutes. No
      // address, timestamps, rate, or other customer's data goes here.
      return response({ status: milestone ?? requestedStatus, testMode: true,
        ...(timerLink && meter ? { elapsedMinutes: Math.floor(meter.elapsedSeconds / 60) } : {}),
      }, 200);
    }
    // Fixed projection; a separate arrival link may also show whole elapsed
    // minutes. No exact timestamps, amounts, customer details or token.
    const { state, startedAt, endedAt } = workflow.data;
    const start = startedAt ? Date.parse(startedAt) : NaN;
    const end = endedAt && (state === 'in_progress' || state === 'completed')
      ? Date.parse(endedAt) : state === 'in_progress' ? now : NaN;
    const showElapsed = timerLink && Number.isFinite(start) && Number.isFinite(end) && end >= start;
    return response({ status: state, testMode: true, ...(showElapsed ? { elapsedMinutes: Math.floor((end - start) / 60_000) } : {}) }, 200);
  } catch { return unavailable(); }
}
