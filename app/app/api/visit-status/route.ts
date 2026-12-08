import { isMeteredVisitRecord } from '@/lib/visit-pricing';
import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase';
import { visitMeteredConsentTestEnabled, visitRequestTestEnabled } from '@/lib/visit-request-test-mode';
import { trackingInputSchema, verifiedVisitTrackingScope } from '@/lib/visit-tracking';
import { matchingTestMeteredConsent, readTestMeteredOffer, readTestVisitCustomerMeter } from '@/lib/visit-billing-consent';
import { visitCustomerMeterStatus } from '@/lib/visit-meter';
import { workflowSchema } from '@/lib/visit-workflow';
import { checkRateLimit, RATE_LIMITS } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';
const response = (body: object, status: number) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow' } });
const unavailable = () => response({ error: 'This tracking link is unavailable.' }, 404);

export async function POST(request: NextRequest) {
  if (!visitRequestTestEnabled()) return unavailable();
  try {
    const limit = await checkRateLimit('local-visit-status-test', RATE_LIMITS.API_GENERAL, 'local visit status');
    if (!limit.allowed) return response({ error: 'Try again shortly.' }, 429);
    if (!request.headers.get('content-type')?.startsWith('application/json')) return unavailable();
    const raw = await request.text();
    if (raw.length > 1024) return unavailable();
    const input = trackingInputSchema.safeParse(JSON.parse(raw));
    if (!input.success) return unavailable();
    const row = await getSupabaseAdmin().from('projects').select('intake_context,user_id,visit_scheduled_start,visit_scheduled_end').eq('id', input.data.reference).eq('service', 'visit-request').maybeSingle();
    if (row.error || !row.data || row.data.intake_context?.kind !== 'visit_request') return unavailable();
    const context = row.data.intake_context;
    const workflow = workflowSchema.safeParse(context.workflow);
    if (!workflow.success) return unavailable();
    const now = Date.now();
    const scope = verifiedVisitTrackingScope({ tracking: context.tracking, arrivalTracking: context.arrivalTracking }, input.data.token, now);
    if (!scope) return unavailable();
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
