import { NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyAdmin } from '@/lib/api-auth';
import { withTimeout, TIMEOUT_LIMITS } from '@/lib/api-timeout';
import { getSupabaseAdmin } from '@/lib/supabase';
import { savedRequestNoticeKey, savedRequestNoticeRecovery } from '@/lib/visit-notifications';
import { requestOnlyPilotMode } from '@/lib/visit-request';
import { visitRequestTestEnabled } from '@/lib/visit-request-test-mode';

export const dynamic = 'force-dynamic';
const respond = (body: object, status = 200) => NextResponse.json(body, { status, headers: {
  'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow',
} });
const unavailable = () => respond({ error: 'Notification recovery unavailable.' }, 404);
const unverified = () => respond({ error: 'Could not verify notification recovery.' }, 503);
const loopback = new Set(['127.0.0.1', 'localhost', '[::1]']);

export async function GET(request: Request, context: { params: Promise<{ reference: string }> }) {
  const url = new URL(request.url);
  const owner = z.uuid().safeParse(process.env.CALMER_REQUEST_PILOT_OWNER_ID);
  if (!visitRequestTestEnabled() || process.env.OFFLINE_ASSEMBLY_PROOF !== 'true'
    || process.env.SKIP_EMAILS !== 'true' || process.env.STRIPE_INVOICE_PROVIDER !== 'disabled'
    || !['disabled', 'fake'].includes(process.env.TRANSACTIONAL_RESEND_PROVIDER ?? '')
    || !loopback.has(url.hostname) || url.search || !owner.success
    || ![null, 'same-origin', 'none'].includes(request.headers.get('sec-fetch-site'))) return unavailable();

  try {
    const auth = await verifyAdmin();
    if (auth.error || auth.user.id !== owner.data) return unavailable();
    const reference = z.uuid().safeParse((await context.params).reference);
    if (!reference.success) return unavailable();
    const db = getSupabaseAdmin();
    const row = await withTimeout(Promise.resolve(db.from('projects').select('email,intake_context')
      .eq('id', reference.data).eq('service', 'visit-request').eq('status', 'submitted')
      .eq('intake_context->>requestMode', requestOnlyPilotMode).is('user_id', null).maybeSingle()),
    TIMEOUT_LIMITS.DATABASE, 'Read disposable request notice intent');
    if (row.error) return unverified();
    if (!row.data?.email?.endsWith('.invalid')) return unavailable();
    const operations = await withTimeout(Promise.resolve(db.from('provider_operations')
      .select('idempotency_key,status,provider_reference').eq('provider', 'resend_transactional')
      .eq('operation_type', 'send_email').in('idempotency_key', [
        savedRequestNoticeKey(reference.data, 'owner'), savedRequestNoticeKey(reference.data, 'customer'),
      ])), TIMEOUT_LIMITS.DATABASE, 'Read disposable request notice operations');
    if (operations.error || !operations.data) return unverified();
    const recovery = savedRequestNoticeRecovery({
      reference: reference.data, savedContext: row.data.intake_context, operations: operations.data,
    });
    return recovery ? respond({ recovery, testMode: true }) : unavailable();
  } catch {
    return unverified();
  }
}
