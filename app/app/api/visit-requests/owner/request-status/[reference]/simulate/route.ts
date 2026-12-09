import { NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyAdmin } from '@/lib/api-auth';
import { withTimeout, TIMEOUT_LIMITS } from '@/lib/api-timeout';
import { operationalVisitMode } from '@/lib/operational-visit-access';
import { getSupabaseAdmin } from '@/lib/supabase';
import { savedRequestNoticeKey, savedRequestNoticeRecovery, simulateOperationalRequestStatusNotice, visitTestCanSimulateEmail } from '@/lib/visit-notifications';

export const dynamic = 'force-dynamic';
const loopback = new Set(['127.0.0.1', 'localhost', '[::1]']);
const respond = (body: object, status: number) => NextResponse.json(body, { status, headers: {
  'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow',
} });
const unavailable = () => respond({ error: 'Local request status simulation unavailable.' }, 404);
const review = () => respond({ outcome: 'needs_review', delivery: 'simulated_only' }, 409);

export async function POST(request: Request, { params }: { params: Promise<{ reference: string }> }) {
  try {
    if (process.env.CALMER_OPERATIONAL_VISIT_LIFECYCLE_SIMULATION_ENABLED !== 'true'
      || !visitTestCanSimulateEmail('fixture@example.invalid') || process.env.SKIP_EMAILS !== 'true'
      || process.env.STRIPE_INVOICE_PROVIDER !== 'disabled' || request.body !== null) return unavailable();
    const url = new URL(request.url);
    const site = process.env.NEXT_PUBLIC_SITE_URL;
    if (!loopback.has(url.hostname) || url.search
      || (site !== url.origin && site !== url.origin + '/')
      || request.headers.get('origin') !== url.origin
      || ![null, 'same-origin'].includes(request.headers.get('sec-fetch-site'))) return unavailable();
    const owner = z.uuid().safeParse(process.env.CALMER_REQUEST_PILOT_OWNER_ID);
    const id = z.uuid().safeParse((await params).reference);
    if (!owner.success || !id.success) return unavailable();
    const auth = await verifyAdmin();
    if (auth.error || auth.user.id !== owner.data) return unavailable();
    const reference = id.data;
    const db = getSupabaseAdmin();
    const scope = { id: reference, service: 'visit-request', status: 'submitted',
      'intake_context->>requestMode': operationalVisitMode };
    const row = await withTimeout(Promise.resolve(db.from('projects').select('email,updated_at,intake_context')
      .match(scope).is('user_id', null).maybeSingle()), TIMEOUT_LIMITS.DATABASE, 'Read local request status');
    if (row.error) return review();
    if (!row.data?.email || !visitTestCanSimulateEmail(row.data.email)) return unavailable();
    if (!row.data.updated_at || !row.data.intake_context) return review();
    const saved = row.data;
    const key = savedRequestNoticeKey(reference, 'customer');
    const readDelivery = () => withTimeout(Promise.resolve(db.from('provider_operations')
      .select('idempotency_key,status,provider_reference')
      .eq('provider', 'resend_transactional').eq('operation_type', 'send_email')
      .eq('idempotency_key', key).limit(2)), TIMEOUT_LIMITS.DATABASE, 'Read local request status delivery');
    const prior = await readDelivery();
    if (prior.error || !prior.data) return review();
    const state = savedRequestNoticeRecovery({ reference, savedContext: saved.intake_context, operations: prior.data }, operationalVisitMode)?.customer;
    if (state === 'simulated') return respond({ outcome: 'already_simulated', delivery: 'simulated_only' }, 200);
    if (state !== 'not_started') return review();
    let committedContext: typeof saved.intake_context;
    const outcome = await simulateOperationalRequestStatusNotice({
      reference, rowVersion: saved.updated_at, savedContext: saved.intake_context, savedEmail: saved.email,
    }, async change => {
      const updated = await withTimeout(Promise.resolve(db.from('projects').update({
        intake_context: { ...saved.intake_context, ...change.patch }, updated_at: new Date().toISOString(),
      }).match(scope).is('user_id', null).eq('email', saved.email).eq('updated_at', change.expectedRowVersion)
        .eq('intake_context', JSON.stringify(change.expectedContext)).select('id,intake_context').maybeSingle()),
      TIMEOUT_LIMITS.DATABASE, 'Save local request status digest');
      if (updated.error || updated.data?.id !== reference) return null;
      committedContext = updated.data.intake_context;
      return { reference, savedContext: committedContext };
    });
    if (outcome === 'disabled') return unavailable();
    if (outcome !== 'simulated') return review();
    const confirmed = await readDelivery();
    if (confirmed.error || !confirmed.data || savedRequestNoticeRecovery({
      reference, savedContext: committedContext, operations: confirmed.data,
    }, operationalVisitMode)?.customer !== 'simulated') return review();
    return respond({ outcome, delivery: 'simulated_only' }, 200);
  } catch {
    return review();
  }
}
