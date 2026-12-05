import { isMeteredVisitRecord } from '@/lib/visit-pricing';
import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { verifyAuth } from '@/lib/api-auth';
import { getSupabaseAdmin } from '@/lib/supabase';
import { readSmallVisitJson } from '@/lib/read-small-visit-json';
import { checkRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { isSameLocalVisitOrigin, visitBillingConsentTestEnabled, visitMeteredConsentTestEnabled } from '@/lib/visit-request-test-mode';
import { maxTestConsentRecords, matchingTestVisitConsent, testVisitBillingOffer, testVisitConsentHistory, testVisitConsentInput, visitBillingAuthorization } from '@/lib/visit-billing-consent';
import { matchingTestMeteredConsent, snapshotTestMeteredConsent, testMeteredConsentHistory, testMeteredConsentInput, readTestMeteredOffer } from '@/lib/visit-billing-consent';
import { visitMeteredRateVersion } from '@/lib/visit-pricing';
import { z } from 'zod';
import { workflowSchema } from '@/lib/visit-workflow';
import { sendVisitTestNotifications } from '@/lib/visit-notifications';

export const dynamic = 'force-dynamic';
const response = (body: object, status: number) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });

const consentChoice = z.union([testVisitConsentInput, testMeteredConsentInput]);

export async function POST(request: Request) {
  if (!visitBillingConsentTestEnabled()) return response({ error: 'Test payment terms are unavailable.' }, 404);
  if (!isSameLocalVisitOrigin(request)) return response({ error: 'Invalid request origin.' }, 403);
  if (request.headers.get('content-type')?.split(';')[0]?.trim() !== 'application/json') return response({ error: 'Invalid request.' }, 415);
  try {
    const auth = await verifyAuth();
    if (auth.error) return response({ error: 'Sign in to review this visit.' }, 401);
    if (!auth.user.email_confirmed_at || auth.user.is_anonymous || !auth.user.email?.toLowerCase().endsWith('.invalid')) return response({ error: 'Test visit not found.' }, 404);
    const limit = await checkRateLimit('visit-consent-test:' + auth.user.id, RATE_LIMITS.API_GENERAL, 'local visit consent');
    if (!limit.allowed) return response({ error: 'Try again shortly.' }, 429);
    const choice = consentChoice.safeParse(await readSmallVisitJson(request));
    if (!choice.success) return response({ error: 'Review the terms and choose whether to agree.' }, 400);
    const metered = choice.data.termsVersion === visitMeteredRateVersion;
    if (metered && !visitMeteredConsentTestEnabled()) return response({ error: 'Test payment terms are unavailable.' }, 404);
    const db = getSupabaseAdmin();
    const row = await db.from('projects').select('email,intake_context,visit_scheduled_start,visit_scheduled_end')
      .eq('id', choice.data.reference).eq('service', 'visit-request').eq('user_id', auth.user.id).maybeSingle();
    if (row.error) return response({ error: 'Could not check the test visit.' }, 503);
    if (!row.data || row.data.email !== auth.user.email.toLowerCase()) return response({ error: 'Test visit not found.' }, 404);
    const context = row.data.intake_context;
    const workflow = workflowSchema.safeParse(context?.workflow);
    const changed = () => response({ error: 'The visit changed. Refresh to review the current terms.' }, 409);
    if (!workflow.success) return changed();
    let consentUpdate;
    if (metered) {
      const offer = readTestMeteredOffer(context, row.data.visit_scheduled_start, row.data.visit_scheduled_end);
      if (workflow.data.state !== 'accepted' || !offer || offer.approvalRevision !== choice.data.approvalRevision) return changed();
      const existing = testMeteredConsentHistory.safeParse(context.meteredBillingConsentHistory ?? []);
      if (!existing.success) return response({ error: 'Could not verify earlier test consent.' }, 503);
      if (matchingTestMeteredConsent(existing.data, auth.user.id, offer)) return response({ recorded: true }, 200);
      if (existing.data.some(entry => entry.approvalRevision === offer.approvalRevision)
        || existing.data.length >= maxTestConsentRecords) return changed();
      const record = snapshotTestMeteredConsent(offer, { agreementId: randomUUID(), userId: auth.user.id, consentedAt: new Date().toISOString() });
      if (!record) return changed();
      consentUpdate = { meteredBillingConsentHistory: [...existing.data, record] };
    } else {
      // Never use the old arrival-payment agreement for a metered test visit.
      if (isMeteredVisitRecord(context)) return changed();
      const offer = testVisitBillingOffer(context, row.data.visit_scheduled_start, row.data.visit_scheduled_end);
      if (!offer || !['accepted', 'card_ready'].includes(workflow.data.state) || offer.approvalRevision !== choice.data.approvalRevision) return changed();
      const existing = testVisitConsentHistory.safeParse(context.billingConsentHistory ?? []);
      if (!existing.success) return response({ error: 'Could not verify earlier test consent.' }, 503);
      if (matchingTestVisitConsent(existing.data, auth.user.id, offer)) return response({ recorded: true }, 200);
      if (existing.data.length >= maxTestConsentRecords) return response({ error: 'This test visit cannot accept another agreement.' }, 409);
      consentUpdate = { billingConsentHistory: [...existing.data, {
        ...offer, agreementId: randomUUID(), userId: auth.user.id, termsVersion: choice.data.termsVersion,
        authorization: visitBillingAuthorization, consentedAt: new Date().toISOString(),
      }] };
    }
    const result = await db.from('projects').update({ intake_context: {
      ...context, ...consentUpdate, workflow: { ...workflow.data, revision: workflow.data.revision + 1 },
    } }).eq('id', choice.data.reference).eq('service', 'visit-request').eq('user_id', auth.user.id)
      .eq('intake_context->workflow->>revision', String(workflow.data.revision)).select('id').maybeSingle();
    if (result.error) return response({ error: 'Could not record test consent.' }, 503);
    if (!result.data) return changed();
    // The winning write, not a proposed slot or a replay, authorizes the
    // simulated confirmation. The notification helper can never send live.
    if (metered) await sendVisitTestNotifications({
      reference: choice.data.reference, email: row.data.email,
      event: 'metered_confirmed', revision: choice.data.approvalRevision,
    });
    return response({ recorded: true }, 200);
  } catch { return response({ error: 'Could not record test consent.' }, 503); }
}
