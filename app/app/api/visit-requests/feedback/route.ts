import { isMeteredVisitRecord } from '@/lib/visit-pricing';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyAuth } from '@/lib/api-auth';
import { withTimeout, TIMEOUT_LIMITS } from '@/lib/api-timeout';
import { checkRateLimit } from '@/lib/rate-limit';
import { readSmallVisitJson } from '@/lib/read-small-visit-json';
import { getSupabaseAdmin } from '@/lib/supabase';
import { readVisitRating, visitRating } from '@/lib/visit-feedback';
import { isSameLocalVisitOrigin, visitBillingConsentTestEnabled, visitMeteredConsentTestEnabled } from '@/lib/visit-request-test-mode';
import { matchingTestMeteredConsent, readTestMeteredOffer, readTestVisitCustomerMeter } from '@/lib/visit-billing-consent';
import { readTestMeteredCheckout, readTestVisitReceipt } from '@/lib/visit-test-receipt';
import { verifiedVisitTrackingEmail } from '@/lib/visit-tracking';
import { workflowSchema } from '@/lib/visit-workflow';

export const dynamic = 'force-dynamic';
const inputSchema = z.object({ reference: z.uuid(), rating: visitRating }).strict();
const response = (body: object, status: number) => NextResponse.json(body, {
  status, headers: { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow' },
});
const unavailable = () => response({ error: 'Test feedback is unavailable.' }, 404);
const conflict = () => response({ error: 'Feedback changed. Refresh to see your saved rating.' }, 409);
const failed = () => response({ error: 'Could not save your test feedback.' }, 503);

export async function POST(request: Request) {
  if (!visitBillingConsentTestEnabled()) return unavailable();
  if (!isSameLocalVisitOrigin(request)) return response({ error: 'Invalid request origin.' }, 403);
  if (request.headers.get('content-type')?.split(';')[0]?.trim() !== 'application/json') return response({ error: 'Invalid request.' }, 415);
  try {
    const auth = await verifyAuth();
    if (auth.error) return response({ error: 'Sign in to leave test feedback.' }, 401);
    const email = verifiedVisitTrackingEmail(auth.user);
    if (!email) return unavailable();
    const limit = await checkRateLimit('visit-feedback:' + auth.user.id, { maxAttempts: 8, windowSeconds: 60 }, 'local visit feedback');
    if (!limit.allowed) return response({ error: 'Try again shortly.' }, 429);
    const input = inputSchema.safeParse(await readSmallVisitJson(request));
    if (!input.success) return response({ error: 'Invalid request.' }, 400);
    const { reference, rating } = input.data;
    const db = getSupabaseAdmin();
    const ownedVisit = () => db.from('projects').select('intake_context,visit_scheduled_start,visit_scheduled_end')
      .eq('id', reference).eq('service', 'visit-request').eq('user_id', auth.user.id).eq('email', email).maybeSingle();
    const selected = await withTimeout(Promise.resolve(ownedVisit()), TIMEOUT_LIMITS.DATABASE, 'Read completed test visit for feedback');
    if (selected.error) return failed();
    const context = selected.data?.intake_context;
    const workflow = workflowSchema.safeParse(context?.workflow);
    if (context?.kind !== 'visit_request' || !workflow.success) return unavailable();
    const isMetered = isMeteredVisitRecord(context);
    if (isMetered) {
      if (!visitMeteredConsentTestEnabled() || !email.endsWith('.invalid') || workflow.data.state !== 'accepted') return unavailable();
      const offer = readTestMeteredOffer(context, selected.data?.visit_scheduled_start, selected.data?.visit_scheduled_end);
      const agreement = offer && matchingTestMeteredConsent(context.meteredBillingConsentHistory, auth.user.id, offer);
      const meter = readTestVisitCustomerMeter(context, auth.user.id, offer, Date.now());
      if (!agreement || meter?.stage !== 'checked_out' || !readTestMeteredCheckout(context.meteredCheckoutPreview, agreement, meter)) return unavailable();
    } else if (!readTestVisitReceipt(context.testReceipt, workflow.data)) return unavailable();
    if (context.visitFeedback != null) return readVisitRating(context.visitFeedback) === rating ? response({ rating }, 200) : conflict();
    // Version the private visit JSON to avoid overwriting a concurrent operator write.
    // Never change the settled receipt, authorize a charge, or notify a provider.
    const updated = await withTimeout(Promise.resolve(db.from('projects').update({
      intake_context: { ...context, workflow: { ...workflow.data, revision: workflow.data.revision + 1 },
        visitFeedback: { rating, submittedAt: new Date().toISOString() } },
    }).eq('id', reference).eq('service', 'visit-request').eq('user_id', auth.user.id).eq('email', email)
      .eq('intake_context->workflow->>revision', String(workflow.data.revision))
      .is('intake_context->>visitFeedback', null).select('id').maybeSingle()),
    TIMEOUT_LIMITS.DATABASE, 'Save completed test visit feedback');
    if (updated.error) return failed();
    if (updated.data) return response({ rating }, 201);
    const current = await withTimeout(Promise.resolve(ownedVisit()), TIMEOUT_LIMITS.DATABASE, 'Check duplicate test feedback');
    if (current.error) return failed();
    return readVisitRating(current.data?.intake_context?.visitFeedback) === rating ? response({ rating }, 200) : conflict();
  } catch { return failed(); }
}
