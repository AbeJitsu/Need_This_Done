import { NextRequest, NextResponse } from 'next/server';
import { verifyAuth } from '@/lib/api-auth';
import { getSupabaseAdmin } from '@/lib/supabase';
import { isSameLocalVisitOrigin, visitRequestTestEnabled } from '@/lib/visit-request-test-mode';
import { trackingInputSchema, visitClaimDigest } from '@/lib/visit-tracking';
import { checkRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { operationalVisitAccessSettings, verifiedOperationalVisitEmail } from '@/lib/operational-visit-access';
import { matchesVisitRequestPilotOrigin } from '@/lib/visit-request-pilot';
import { readSmallVisitJson } from '@/lib/read-small-visit-json';
import { withTimeout, TIMEOUT_LIMITS } from '@/lib/api-timeout';

export const dynamic = 'force-dynamic';
const response = (body: object, status: number) => NextResponse.json(body, {
  status,
  headers: { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow' },
});
const unavailable = () => response({ error: 'This appointment invitation is unavailable.' }, 404);

export async function POST(request: NextRequest) {
  const local = visitRequestTestEnabled();
  const operational = local ? null : operationalVisitAccessSettings();
  if (!local && !operational) return unavailable();
  if (!(operational ? matchesVisitRequestPilotOrigin(request, operational.origin) : isSameLocalVisitOrigin(request))) return response({ error: 'Invalid request origin.' }, 403);
  if (request.headers.get('content-type')?.split(';')[0]?.trim() !== 'application/json') return unavailable();
  try {
    const auth = await verifyAuth();
    if (auth.error) return response({ error: 'Sign in to link your appointment.' }, 401);
    // Use the verified Auth record, never an email or user ID from the request.
    const localEmail = auth.user.email?.trim().toLowerCase();
    const email = operational ? verifiedOperationalVisitEmail(auth.user)
      : !auth.user.is_anonymous && auth.user.email_confirmed_at && localEmail?.endsWith('.invalid') ? localEmail : null;
    if (!email) return unavailable();
    const scope = operational ? 'operational' : 'local';
    const limit = await checkRateLimit(scope + '-visit-claim:' + auth.user.id, RATE_LIMITS.API_GENERAL, 'visit claim', { denyWhenUnavailable: Boolean(operational) });
    if (limit.unavailable) return unavailable();
    if (!limit.allowed) return response({ error: 'Try again shortly.' }, 429);
    const input = trackingInputSchema.safeParse(await readSmallVisitJson(request));
    if (!input.success) return unavailable();
    const procedure = operational ? 'claim_operational_visit_request' : 'claim_visit_request';
    const result = await withTimeout(Promise.resolve(getSupabaseAdmin().rpc(procedure, {
      p_reference: input.data.reference,
      p_user: auth.user.id,
      p_verified_email: email,
      p_digest: visitClaimDigest(input.data.token),
    })), TIMEOUT_LIMITS.DATABASE, 'Link appointment');
    if (result.error) return response({ error: 'Could not verify the appointment invitation. Try again.' }, 503);
    return result.data === true ? response({ linked: true }, 200) : unavailable();
  } catch {
    return response({ error: 'Could not verify the appointment invitation. Try again.' }, 503);
  }
}
