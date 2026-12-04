import { NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyAuth } from '@/lib/api-auth';
import { withTimeout, TIMEOUT_LIMITS } from '@/lib/api-timeout';
import { checkRateLimit } from '@/lib/rate-limit';
import { getSupabaseAdmin } from '@/lib/supabase';
import { matchingTestVisitConsent, testVisitBillingOffer } from '@/lib/visit-billing-consent';
import { isSameLocalVisitOrigin } from '@/lib/visit-request-test-mode';
import { startRecordedVisitSandboxSetup, verifyRecordedVisitSandboxSetup, visitStripeSandboxEnabled } from '@/lib/visit-stripe-sandbox';
import { workflowSchema } from '@/lib/visit-workflow';

export const dynamic = 'force-dynamic';
const response = (body: object, status: number) => NextResponse.json(body, {
  status, headers: { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' },
});
const unavailable = () => response({ error: 'Sandbox setup is unavailable.' }, 404);
const fixtureSchema = z.object({
  visitId: z.uuid(),
  agreementId: z.uuid(),
  customerId: z.string().regex(/^cus_[A-Za-z0-9]+$/),
});
const loopback = new Set(['127.0.0.1', 'localhost', '[::1]']);

function isCanaryOrigin(request: Request) {
  try {
    const served = new URL(request.url);
    const configured = new URL(process.env.NEXT_PUBLIC_SITE_URL ?? '');
    return loopback.has(served.hostname) && loopback.has(configured.hostname)
      && served.port === configured.port && served.protocol === configured.protocol
      && !configured.username && !configured.password
      && request.headers.get('origin') === configured.origin && isSameLocalVisitOrigin(request);
  } catch { return false; }
}

export async function POST(request: Request) {
  // No app network effects when the sandbox is off. Rate limits use only
  // process memory, not Redis, and the environment pins one fictional fixture.
  if (!visitStripeSandboxEnabled() || process.env.SKIP_CACHE !== 'true') return unavailable();
  const fixture = fixtureSchema.safeParse({
    visitId: process.env.VISIT_STRIPE_SANDBOX_VISIT_ID,
    agreementId: process.env.VISIT_STRIPE_SANDBOX_AGREEMENT_ID,
    customerId: process.env.VISIT_STRIPE_SANDBOX_CUSTOMER_ID,
  });
  if (!fixture.success) return unavailable();
  if (!isCanaryOrigin(request)) return response({ error: 'Invalid sandbox origin.' }, 403);
  const params = new URL(request.url).searchParams;
  const action = params.get('action');
  if (params.size !== 1 || !['start', 'verify'].includes(action ?? '') || request.body !== null) {
    return response({ error: 'Only a sandbox setup action is accepted.' }, 400);
  }
  try {
    const auth = await verifyAuth();
    if (auth.error) return response({ error: 'Sign in to check this test visit.' }, 401);
    const user = auth.user;
    const email = user.email?.toLowerCase();
    if (!email?.endsWith('.invalid') || !user.email_confirmed_at || user.is_anonymous) return unavailable();
    const { visitId, agreementId, customerId } = fixture.data;
    const limit = await checkRateLimit('visit-sandbox-setup:' + user.id, { maxAttempts: 6, windowSeconds: 60 }, 'sandbox card setup');
    if (!limit.allowed) return response({ error: 'Try again shortly.' }, 429);

    const loadVisit = () => withTimeout(Promise.resolve(getSupabaseAdmin().from('projects')
      .select('email,intake_context,visit_scheduled_start,visit_scheduled_end')
      .eq('id', visitId).eq('service', 'visit-request').eq('user_id', user.id).maybeSingle()),
    TIMEOUT_LIMITS.DATABASE, 'Read linked sandbox visit');

    function matchVisit(row: NonNullable<Awaited<ReturnType<typeof loadVisit>>['data']>) {
      if (row.email !== email) return null;
      const context = row.intake_context;
      const current = workflowSchema.safeParse(context?.workflow);
      const offer = testVisitBillingOffer(context, row.visit_scheduled_start, row.visit_scheduled_end);
      if (!current.success || current.data.state !== 'accepted' || !offer) return null;
      const consent = matchingTestVisitConsent(context?.billingConsentHistory, user.id, offer);
      if (!consent || consent.agreementId !== agreementId) return null;
      return { revision: current.data.revision, consent };
    }

    const row = await loadVisit();
    if (row.error) return response({ error: 'Could not check sandbox setup.' }, 503);
    if (!row.data || row.data.email !== email) return unavailable();
    const current = matchVisit(row.data);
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
    const currentAgain = latest.data && matchVisit(latest.data);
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
