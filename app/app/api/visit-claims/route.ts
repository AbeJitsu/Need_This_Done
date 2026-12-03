import { NextRequest, NextResponse } from 'next/server';
import { verifyAuth } from '@/lib/api-auth';
import { getSupabaseAdmin } from '@/lib/supabase';
import { isSameLocalVisitOrigin, visitRequestTestEnabled } from '@/lib/visit-request-test-mode';
import { trackingInputSchema, visitClaimDigest } from '@/lib/visit-tracking';
import { checkRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { withTimeout, TIMEOUT_LIMITS } from '@/lib/api-timeout';

export const dynamic = 'force-dynamic';
const response = (body: object, status: number) => NextResponse.json(body, {
  status,
  headers: { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow' },
});
const unavailable = () => response({ error: 'This appointment invitation is unavailable.' }, 404);

export async function POST(request: NextRequest) {
  if (!visitRequestTestEnabled()) return unavailable();
  if (!isSameLocalVisitOrigin(request)) return response({ error: 'Invalid request origin.' }, 403);
  if (request.headers.get('content-type')?.split(';')[0]?.trim() !== 'application/json') return unavailable();
  try {
    const auth = await verifyAuth();
    if (auth.error) return response({ error: 'Sign in to link your appointment.' }, 401);
    // Use the verified Auth record, never an email or user ID from the request.
    const email = auth.user.email?.trim().toLowerCase();
    if (auth.user.is_anonymous || !auth.user.email_confirmed_at || !email?.endsWith('.invalid')) return unavailable();
    const limit = await checkRateLimit('local-visit-claim:' + auth.user.id, RATE_LIMITS.API_GENERAL, 'local visit claim');
    if (!limit.allowed) return response({ error: 'Try again shortly.' }, 429);

    const reader = request.body?.getReader();
    if (!reader) return unavailable();
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let bytes = 0;
    let raw = '';
    try {
      while (true) {
        const chunk = await withTimeout(reader.read(), TIMEOUT_LIMITS.DATABASE, 'Read test appointment invitation');
        if (chunk.done) break;
        bytes += chunk.value.byteLength;
        if (bytes > 1024) return unavailable();
        raw += decoder.decode(chunk.value, { stream: true });
      }
      raw += decoder.decode();
    } catch { return unavailable(); }
    finally { void reader.cancel().catch(() => {}); }

    let payload: unknown;
    try { payload = JSON.parse(raw); } catch { return unavailable(); }
    const input = trackingInputSchema.safeParse(payload);
    if (!input.success) return unavailable();
    const result = await withTimeout(Promise.resolve(getSupabaseAdmin().rpc('claim_visit_request', {
      p_reference: input.data.reference,
      p_user: auth.user.id,
      p_verified_email: email,
      p_digest: visitClaimDigest(input.data.token),
    })), TIMEOUT_LIMITS.DATABASE, 'Link test appointment');
    if (result.error) return response({ error: 'Could not verify the appointment invitation. Try again.' }, 503);
    return result.data === true ? response({ linked: true }, 200) : unavailable();
  } catch {
    return response({ error: 'Could not verify the appointment invitation. Try again.' }, 503);
  }
}
