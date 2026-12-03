import { createHash } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase';
import { visitRequestSchema, buildVisitRequestContext } from '@/lib/visit-request';
import { visitRequestTestEnabled } from '@/lib/visit-request-test-mode';
import { checkRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { withTimeout, TIMEOUT_LIMITS } from '@/lib/api-timeout';
import { issueTestTracking } from '@/lib/visit-tracking';
import { initialVisitWorkflow } from '@/lib/visit-workflow';
import { sendVisitTestNotifications } from '@/lib/visit-notifications';

export const dynamic = 'force-dynamic';
const response = (body: object, status: number) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

export async function POST(request: NextRequest) {
  if (!visitRequestTestEnabled()) return response({ error: 'Booking is not open yet.' }, 503);
  try {
    const limit = await checkRateLimit('local-visit-request-test', RATE_LIMITS.API_GENERAL, 'local visit request');
    if (!limit.allowed) return response({ error: 'Too many requests. Try again shortly.' }, 429);
    if (!request.headers.get('content-type')?.startsWith('application/json')) return response({ error: 'Invalid request format.' }, 415);
    // Limit actual streamed bytes rather than trusting a Content-Length header.
    const reader = request.body?.getReader();
    if (!reader) return response({ error: 'Request is required.' }, 400);
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let raw = '';
    let bytes = 0;
    try {
      while (true) {
        const chunk = await withTimeout(reader.read(), TIMEOUT_LIMITS.DATABASE, 'Read test visit request');
        if (chunk.done) break;
        bytes += chunk.value.byteLength;
        if (bytes > 8192) { void reader.cancel(); return response({ error: 'Request is too large.' }, 413); }
        raw += decoder.decode(chunk.value, { stream: true });
      }
      raw += decoder.decode();
    } catch { void reader.cancel(); return response({ error: 'Invalid request body.' }, 400); }
    let input: unknown;
    try { input = JSON.parse(raw); } catch { return response({ error: 'Invalid JSON.' }, 400); }
    const parsed = visitRequestSchema.safeParse(input);
    if (!parsed.success) return response({ error: 'Check your visit details and try again.' }, 400);
    const value = parsed.data;
    // Synthetic local fixtures only, not real customer email.
    if (!value.email.endsWith('.invalid')) return response({ error: 'Use a fictional email ending in .invalid for local testing.' }, 400);
    const context = buildVisitRequestContext(value);
    const fingerprint = createHash('sha256').update(JSON.stringify({ name: value.name, email: value.email, context })).digest('hex');
    const admin = getSupabaseAdmin();
    const tracking = issueTestTracking();
    const workflow = initialVisitWorkflow(new Date().toISOString());
    const saved = await withTimeout(Promise.resolve(admin.from('projects').insert({
      id: value.requestId, name: value.name, email: value.email, message: value.goals,
      service: 'visit-request', status: 'submitted', user_id: null, customer_id: null,
      intake_context: { ...context, submissionFingerprint: fingerprint, tracking: tracking.record, workflow },
    }).select('id').single()), TIMEOUT_LIMITS.DATABASE, 'Save test visit request');
    if (saved.error) {
      if (saved.error.code !== '23505') return response({ error: 'Could not save request. Retry the same draft.' }, 503);
      const previous = await withTimeout(Promise.resolve(admin.from('projects').select('id,intake_context').eq('id', value.requestId).eq('service', 'visit-request').maybeSingle()), TIMEOUT_LIMITS.DATABASE, 'Reconcile test visit retry');
      if (previous.error) return response({ error: 'Could not verify request. Retry the same draft.' }, 503);
      if (!previous.data || previous.data.intake_context?.submissionFingerprint !== fingerprint) return response({ error: 'This request key is already in use with different details. Review your original submission.' }, 409);
      return response({ reference: previous.data.id, status: 'received', estimatedLaborCents: context.estimatedLaborCents, testMode: true }, 200);
    }
    if (!saved.data?.id) return response({ error: 'Could not verify request. Retry the same draft.' }, 503);
    const trackingPath = '/visit#' + saved.data.id + '.' + tracking.token;
    const notificationTest = await sendVisitTestNotifications({ reference: saved.data.id, email: value.email, event: 'request_received', trackingPath });
    return response({ reference: saved.data.id, status: 'received', estimatedLaborCents: context.estimatedLaborCents, testMode: true, trackingPath, notificationTest }, 201);
  } catch {
    return response({ error: 'Could not verify request. Retry the same draft.' }, 503);
  }
}
