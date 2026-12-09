import { createHash } from 'node:crypto';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyAdmin } from '@/lib/api-auth';
import { TIMEOUT_LIMITS, withTimeout } from '@/lib/api-timeout';
import { operationalVisitMode } from '@/lib/operational-visit-access';
import { operationalInvitationFields, prepareSimulatedOperationalClaim } from '@/lib/operational-visit-invitation';
import { getSupabaseAdmin } from '@/lib/supabase';
import { sendDurableTransactionalEmail } from '@/lib/transactional-email-service';
import { renderVisitEmail } from '@/lib/visit-email-content';
import { visitTestCanSimulateEmail } from '@/lib/visit-notifications';
import { matchesVisitRequestPilotOrigin } from '@/lib/visit-request-pilot';

export const dynamic = 'force-dynamic';
const reply = (body: object, status: number) => NextResponse.json(body, { status, headers: {
  'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow',
} });
const unavailable = () => reply({ error: 'Local invitation rehearsal unavailable.' }, 404);
const review = () => reply({ outcome: 'needs_review', delivery: 'simulated_only' }, 409);
const loopback = new Set(['127.0.0.1', 'localhost', '[::1]']);

export async function POST(request: Request, { params }: { params: Promise<{ reference: string }> }) {
  if (process.env.CALMER_OPERATIONAL_VISIT_LIFECYCLE_SIMULATION_ENABLED !== 'true'
    || !visitTestCanSimulateEmail('fixture@example.invalid') || process.env.SKIP_EMAILS !== 'true'
    || process.env.STRIPE_INVOICE_PROVIDER !== 'disabled' || request.body !== null) return unavailable();
  try {
    const site = new URL(process.env.NEXT_PUBLIC_SITE_URL ?? '');
    if (!loopback.has(site.hostname) || !['http:', 'https:'].includes(site.protocol)
      || site.href !== site.origin + '/' || !matchesVisitRequestPilotOrigin(request, site.origin)) return unavailable();
    const owner = z.uuid().safeParse(process.env.CALMER_REQUEST_PILOT_OWNER_ID);
    const id = z.uuid().safeParse((await params).reference);
    if (!owner.success || !id.success) return unavailable();
    const auth = await verifyAdmin();
    if (auth.error || auth.user.id !== owner.data) return unavailable();
    const reference = id.data;
    const db = getSupabaseAdmin();
    const scope = { id: reference, service: 'visit-request', status: 'submitted',
      'intake_context->>requestMode': operationalVisitMode };
    const saved = await withTimeout(Promise.resolve(db.from('projects').select(operationalInvitationFields)
      .match(scope).is('user_id', null).maybeSingle()), TIMEOUT_LIMITS.DATABASE, 'Read local invitation record');
    if (saved.error) return review();
    const row = saved.data;
    if (typeof row?.email !== 'string' || !visitTestCanSimulateEmail(row.email)) return unavailable();
    const key = 'visit-v2-ordinary-offline:' + reference + ':account_invite:customer';
    const readDelivery = () => withTimeout(Promise.resolve(db.from('provider_operations')
      .select('status,provider_reference,request_metadata').eq('provider', 'resend_transactional')
      .eq('operation_type', 'send_email').eq('idempotency_key', key).limit(2)), TIMEOUT_LIMITS.DATABASE, 'Read simulated invitation delivery');
    const prior = await readDelivery();
    if (prior.error || !prior.data || prior.data.length !== 0) return review();
    const prepared = await prepareSimulatedOperationalClaim({ reference, siteUrl: site.href, saved: row }, async patch => {
      const committed = await withTimeout(Promise.resolve(db.from('projects')
        .update({ ...patch, updated_at: new Date().toISOString() }).match(scope)
        .is('user_id', null).is('visit_claim_digest', null).is('visit_claim_expires_at', null)
        .eq('email', row.email).eq('updated_at', row.updated_at).eq('intake_context', JSON.stringify(row.intake_context))
        .select(operationalInvitationFields).maybeSingle()), TIMEOUT_LIMITS.DATABASE, 'Save simulated invitation digest');
      return committed.error ? null : committed.data;
    });
    if (!prepared) return review();
    const content = await renderVisitEmail('customer_account_invite', prepared.links, true);
    if (!visitTestCanSimulateEmail(prepared.to)) return review();
    const accepted = await sendDurableTransactionalEmail({ ...content, to: prepared.to, projectId: reference,
      operationKey: key, domainReference: key });
    if (accepted !== 'fake-resend-' + key) return review();
    const recorded = await readDelivery();
    if (recorded.error || recorded.data?.length !== 1) return review();
    const [entry] = recorded.data;
    if (!['succeeded', 'reconciled'].includes(entry.status) || entry.provider_reference !== accepted
      || entry.request_metadata?.domain_reference !== key || entry.request_metadata?.subject !== content.subject
      || entry.request_metadata?.recipient_hash !== createHash('sha256').update(prepared.to).digest('hex')) return review();
    return reply({ outcome: 'simulated', delivery: 'simulated_only' }, 200);
  } catch {
    return review();
  }
}
