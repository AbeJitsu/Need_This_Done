import { visitClaimPrefix } from '@/lib/visit-link';
import { NextRequest, NextResponse } from 'next/server';
import { visitRequestSchema, meteredVisitRequestSchema, requestOnlyVisitRequestSchema, buildVisitRequestContext, requestOnlyRehearsalMode } from '@/lib/visit-request';
import { isSameLocalVisitOrigin, visitMeteredConsentTestEnabled, visitRequestTestEnabled, visitRequestOnlyRehearsalEnabled, visitRequestOnlyRehearsalRequested } from '@/lib/visit-request-test-mode';
import { checkRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { withTimeout, TIMEOUT_LIMITS } from '@/lib/api-timeout';
import { issueTestTracking, issueTestVisitClaim } from '@/lib/visit-tracking';
import { saveVisitRequest } from '@/lib/visit-request-persistence';
import { sendVisitTestNotifications, visitTestCanSimulateEmail } from '@/lib/visit-notifications';

export const dynamic = 'force-dynamic';
const response = (body: object, status: number) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

export async function POST(request: NextRequest) {
  if (!visitRequestTestEnabled()) return response({ error: 'Booking is not open yet.' }, 503);
  const requestOnly = visitRequestOnlyRehearsalEnabled();
  if (visitRequestOnlyRehearsalRequested() && !requestOnly) return response({ error: 'Booking is not open yet.' }, 503);
  if (requestOnly && !isSameLocalVisitOrigin(request)) return response({ error: 'Invalid request origin.' }, 403);
  try {
    const limit = await checkRateLimit('local-visit-request-test', RATE_LIMITS.API_GENERAL, 'local visit request',
      requestOnly ? { denyWhenUnavailable: true } : undefined);
    if (limit.unavailable) return response({ error: 'Request not saved. Please try the same draft again shortly.' }, 503);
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
    const metered = requestOnly || visitMeteredConsentTestEnabled();
    const schema = requestOnly ? requestOnlyVisitRequestSchema : metered ? meteredVisitRequestSchema : visitRequestSchema;
    const parsed = schema.safeParse(input);
    if (!parsed.success) return response({ error: 'Check your visit details and try again.' }, 400);
    const value = parsed.data;
    // Synthetic local fixtures only, not real customer email.
    if (!value.email.endsWith('.invalid')) return response({ error: 'Use a fictional email ending in .invalid for local testing.' }, 400);
    const context = { ...buildVisitRequestContext(value, metered),
      ...(requestOnly ? { requestMode: requestOnlyRehearsalMode } : {}),
    };
    const pricing = { estimatedLaborCents: context.estimatedLaborCents, ...(metered ? { rateVersion: context.rateVersion } : {}) };
    const mode = requestOnly ? { requestOnly: true } : {};
    const tracking = requestOnly ? null : issueTestTracking();
    const invite = !requestOnly && visitTestCanSimulateEmail(value.email) ? issueTestVisitClaim() : null;
    const saved = await saveVisitRequest(value, context, tracking?.record, invite);
    if ('error' in saved) return response({ error: saved.error }, saved.status);
    if (saved.status === 200) return response({ reference: saved.id, status: 'received', ...pricing, ...mode, testMode: true }, 200);
    if (!tracking) return response({ reference: saved.id, status: 'received', ...pricing, ...mode, testMode: true }, 201);
    const trackingPath = '/visit#' + saved.id + '.' + tracking.token;
    const claimPath = invite ? visitClaimPrefix + saved.id + '.' + invite.token : undefined;
    const [notificationTest, claimNotice] = await Promise.all([
      sendVisitTestNotifications({ reference: saved.id, email: value.email, event: 'request_received', trackingPath }),
      claimPath ? sendVisitTestNotifications({ reference: saved.id, email: value.email, event: 'account_invite', claimPath }) : null,
    ]);
    // The fake provider never stores message bodies. The fictional local preview
    // opens this copy of its link only after the durable fake email succeeds.
    return response({ reference: saved.id, status: 'received', ...pricing, testMode: true, trackingPath, notificationTest, ...(claimNotice === 'simulated' ? { simulatedClaimPath: claimPath } : {}) }, 201);
  } catch {
    return response({ error: 'Could not verify request. Retry the same draft.' }, 503);
  }
}
