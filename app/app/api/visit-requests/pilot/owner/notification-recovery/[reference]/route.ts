import { NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyAdmin } from '@/lib/api-auth';
import { withTimeout, TIMEOUT_LIMITS } from '@/lib/api-timeout';
import { getSupabaseAdmin } from '@/lib/supabase';
import { savedRequestNoticeKey, savedRequestNoticeRecovery } from '@/lib/visit-notifications';
import { saveDisposableRequestStatusNotice } from '@/lib/visit-request-persistence';
import { requestOnlyPilotMode } from '@/lib/visit-request';
import { visitRequestTestEnabled } from '@/lib/visit-request-test-mode';

export const dynamic = 'force-dynamic';
const respond = (body: object, status = 200) => NextResponse.json(body, { status, headers: {
  'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow',
} });
const unavailable = () => respond({ error: 'Notification recovery unavailable.' }, 404);
const unverified = () => respond({ error: 'Could not verify notification recovery.' }, 503);
const loopback = new Set(['127.0.0.1', 'localhost', '[::1]']);

type RouteContext = { params: Promise<{ reference: string }> };

async function authorize(request: Request, context: RouteContext, issue = false) {
  const url = new URL(request.url);
  const owner = z.uuid().safeParse(process.env.CALMER_REQUEST_PILOT_OWNER_ID);
  const provider = process.env.TRANSACTIONAL_RESEND_PROVIDER;
  if (!visitRequestTestEnabled() || process.env.OFFLINE_ASSEMBLY_PROOF !== 'true'
    || process.env.SKIP_EMAILS !== 'true' || process.env.STRIPE_INVOICE_PROVIDER !== 'disabled'
    || (issue ? provider !== 'disabled' : provider !== 'disabled' && provider !== 'fake')
    || !loopback.has(url.hostname) || url.search || !owner.success
    || ![null, 'same-origin', 'none'].includes(request.headers.get('sec-fetch-site'))) return null;
  if (issue) {
    // The only writable path must match the configured local app origin.
    // Do not accept caller-provided URLs, payloads, or cross-site form posts.
    let configured: URL;
    try { configured = new URL(process.env.NEXT_PUBLIC_SITE_URL ?? ''); } catch { return null; }
    if (!['http:', 'https:'].includes(configured.protocol)) return null;
    if (configured.origin !== url.origin || configured.pathname !== '/' || configured.search || configured.hash
      || configured.username || configured.password || request.headers.get('origin') !== url.origin
      || request.body !== null) return null;
  }
  const auth = await verifyAdmin();
  if (auth.error || auth.user.id !== owner.data) return null;
  const reference = z.uuid().safeParse((await context.params).reference);
  return reference.success ? { reference: reference.data, origin: url.origin } : null;
}

export async function GET(request: Request, context: RouteContext) {
  try {
    const access = await authorize(request, context);
    if (!access) return unavailable();
    const { reference } = access;
    const db = getSupabaseAdmin();
    const row = await withTimeout(Promise.resolve(db.from('projects').select('email,intake_context')
      .eq('id', reference).eq('service', 'visit-request').eq('status', 'submitted')
      .eq('intake_context->>requestMode', requestOnlyPilotMode).is('user_id', null).maybeSingle()),
    TIMEOUT_LIMITS.DATABASE, 'Read disposable request notice intent');
    if (row.error) return unverified();
    if (!row.data?.email?.endsWith('.invalid')) return unavailable();
    const operations = await withTimeout(Promise.resolve(db.from('provider_operations')
      .select('idempotency_key,status,provider_reference').eq('provider', 'resend_transactional')
      .eq('operation_type', 'send_email').in('idempotency_key', [
        savedRequestNoticeKey(reference, 'owner'), savedRequestNoticeKey(reference, 'customer'),
      ])), TIMEOUT_LIMITS.DATABASE, 'Read disposable request notice operations');
    if (operations.error || !operations.data) return unverified();
    const recovery = savedRequestNoticeRecovery({
      reference, savedContext: row.data.intake_context, operations: operations.data,
    });
    return recovery ? respond({ recovery, testMode: true }) : unavailable();
  } catch {
    return unverified();
  }
}

// Owner explicitly rehearses first issuance only. The raw capability never
// leaves the server; existing or uncertain records are not rotated or retried.
export async function POST(request: Request, context: RouteContext) {
  try {
    const access = await authorize(request, context, true);
    if (!access) return unavailable();
    const saved = await saveDisposableRequestStatusNotice(access.reference, access.origin);
    return saved ? respond({ status: 'digest_saved', delivery: 'disabled', testMode: true }, 201)
      : respond({ error: 'Could not confirm first issuance. Check notification recovery before another attempt.' }, 409);
  } catch {
    return unverified();
  }
}
