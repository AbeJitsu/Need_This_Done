import { NextResponse } from 'next/server';
import { verifyAuth } from '@/lib/api-auth';
import { withTimeout, TIMEOUT_LIMITS } from '@/lib/api-timeout';
import { checkRateLimit } from '@/lib/rate-limit';
import { getSupabaseAdmin } from '@/lib/supabase';
import { fictionalSandboxEmail, isVisitSandboxOrigin, matchVisitSandboxConsent, readVisitSandboxFixture } from '@/lib/visit-sandbox-scope';
import { startRecordedVisitSandboxSetup, verifyRecordedVisitSandboxSetup } from '@/lib/visit-stripe-sandbox';

export const dynamic = 'force-dynamic';
const response = (body: object, status: number) => NextResponse.json(body, {
  status, headers: { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' },
});
const unavailable = () => response({ error: 'Sandbox setup is unavailable.' }, 404);
export async function POST(request: Request) {
  // No app network effects when the sandbox is off. Rate limits use only
  // process memory, not Redis, and the environment pins one fictional fixture.
  const fixture = readVisitSandboxFixture();
  if (!fixture) return unavailable();
  if (!isVisitSandboxOrigin(request)) return response({ error: 'Invalid sandbox origin.' }, 403);
  const params = new URL(request.url).searchParams;
  const action = params.get('action');
  if (params.size !== 1 || !['start', 'verify'].includes(action ?? '') || request.body !== null) {
    return response({ error: 'Only a sandbox setup action is accepted.' }, 400);
  }
  try {
    const auth = await verifyAuth();
    if (auth.error) return response({ error: 'Sign in to check this test visit.' }, 401);
    const user = auth.user;
    const email = fictionalSandboxEmail(user);
    if (!email) return unavailable();
    const { visitId, agreementId, customerId } = fixture;
    const limit = await checkRateLimit('visit-sandbox-setup:' + user.id, { maxAttempts: 6, windowSeconds: 60 }, 'sandbox card setup');
    if (!limit.allowed) return response({ error: 'Try again shortly.' }, 429);

    const loadVisit = () => withTimeout(Promise.resolve(getSupabaseAdmin().from('projects')
      .select('id,email,intake_context,visit_scheduled_start,visit_scheduled_end')
      .eq('id', visitId).eq('service', 'visit-request').eq('user_id', user.id).maybeSingle()),
    TIMEOUT_LIMITS.DATABASE, 'Read linked sandbox visit');

    const row = await loadVisit();
    if (row.error) return response({ error: 'Could not check sandbox setup.' }, 503);
    if (!row.data || row.data.email !== email) return unavailable();
    const current = matchVisitSandboxConsent(fixture, user, row.data);
    const changed = () => response({ error: 'The approved test visit or agreement changed.' }, 409);
    if (!current) return changed();

    const agreement = {
      visitId, agreementId, customerId, termsVersion: current.consent.termsVersion,
      consentedAt: current.consent.consentedAt, authorization: current.consent.authorization,
      maximumLaborCents: current.consent.maximumLaborCents,
    };
    const result = action === 'start'
      ? await startRecordedVisitSandboxSetup(agreement)
      : await verifyRecordedVisitSandboxSetup(agreement);
    const latest = await loadVisit();
    if (latest.error) return response({ error: 'Could not check sandbox setup.' }, 503);
    const currentAgain = latest.data && matchVisitSandboxConsent(fixture, user, latest.data);
    if (!currentAgain || currentAgain.revision !== current.revision
      || currentAgain.consent.consentedAt !== current.consent.consentedAt
      || currentAgain.consent.maximumLaborCents !== current.consent.maximumLaborCents) return changed();

    if (action === 'start' && typeof result === 'string') return response({ checkoutUrl: result }, 200);
    if (action === 'verify' && result === true) return response({ setup: 'verified' }, 200);
    return response({ error: 'No sandbox setup is ready to continue.' }, 409);
  } catch {
    return response({ error: 'Could not complete sandbox setup.' }, 503);
  }
}
