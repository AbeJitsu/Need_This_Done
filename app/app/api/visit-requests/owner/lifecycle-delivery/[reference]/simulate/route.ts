import { NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyAdmin } from '@/lib/api-auth';
import { withTimeout, TIMEOUT_LIMITS } from '@/lib/api-timeout';
import { getSupabaseAdmin } from '@/lib/supabase';
import { isSameLocalVisitOrigin, visitRequestTestEnabled } from '@/lib/visit-request-test-mode';
import { operationalVisitMode } from '@/lib/operational-visit-access';
import { simulateOperationalVisitLifecycleNotice } from '@/lib/operational-visit-lifecycle-simulation';
import { sendDurableTransactionalEmail } from '@/lib/transactional-email-service';
import { visitTestCanSimulateEmail } from '@/lib/visit-notifications';

export const dynamic = 'force-dynamic';

const respond = (body: object, status: number) => NextResponse.json(body, { status, headers: {
  'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow',
} });
const unavailable = () => respond({ error: 'Local delivery simulation unavailable.' }, 404);
const review = () => respond({ outcome: 'needs_review', delivery: 'simulated_only' }, 409);

export async function POST(request: Request, { params }: { params: Promise<{ reference: string }> }) {
  if (process.env.CALMER_OPERATIONAL_VISIT_LIFECYCLE_SIMULATION_ENABLED !== 'true'
    || !visitRequestTestEnabled() || !visitTestCanSimulateEmail('test@example.invalid') || process.env.SKIP_EMAILS !== 'true'
    || request.body !== null || !isSameLocalVisitOrigin(request)) return unavailable();
  try {
    const url = new URL(request.url);
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
      || url.search || ![null, 'same-origin'].includes(request.headers.get('sec-fetch-site'))) return unavailable();
    const owner = z.uuid().safeParse(process.env.CALMER_REQUEST_PILOT_OWNER_ID);
    const reference = z.uuid().safeParse((await params).reference);
    if (!owner.success || !reference.success) return unavailable();
    const auth = await verifyAdmin();
    if (auth.error || auth.user.id !== owner.data) return unavailable();
    const db = getSupabaseAdmin();
    const row = await withTimeout(Promise.resolve(db.from('projects')
      .select('user_id,email,intake_context').eq('id', reference.data).eq('service', 'visit-request')
      .eq('intake_context->>requestMode', operationalVisitMode).maybeSingle()), TIMEOUT_LIMITS.DATABASE, 'Read local ordinary visit');
    if (row.error) return review();
    if (!row.data?.user_id || !row.data.email?.endsWith('.invalid')) return unavailable();
    const account = await withTimeout(db.auth.admin.getUserById(row.data.user_id), TIMEOUT_LIMITS.DATABASE, 'Read local visit account');
    if (account.error) return review();
    const user = account.data.user;
    if (!user?.email_confirmed_at || !user.email || user.is_anonymous || user.id !== row.data.user_id) return unavailable();
    const outcome = await simulateOperationalVisitLifecycleNotice({
      reference: reference.data,
      context: row.data.intake_context,
      savedEmail: row.data.email,
      accountEmail: user.email,
      siteUrl: process.env.NEXT_PUBLIC_SITE_URL,
    }, {
      readLedger: async key => {
        const ledger = await withTimeout(Promise.resolve(db.from('provider_operations')
          .select('idempotency_key,status,provider_reference,request_metadata')
          .eq('provider', 'resend_transactional').eq('operation_type', 'send_email')
          .eq('idempotency_key', key).limit(2)), TIMEOUT_LIMITS.DATABASE, 'Read local simulated delivery ledger');
        if (ledger.error || !ledger.data) throw new Error('Local ledger unavailable');
        return ledger.data;
      },
      sendFake: sendDurableTransactionalEmail,
    });
    if (outcome === 'disabled') return unavailable();
    if (outcome === 'needs_review') return review();
    return respond({ outcome, delivery: 'simulated_only' }, 200);
  } catch {
    return review();
  }
}
