import { NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyAdmin } from '@/lib/api-auth';
import { withTimeout, TIMEOUT_LIMITS } from '@/lib/api-timeout';
import { getSupabaseAdmin } from '@/lib/supabase';
import { prepareVisitLifecycleDelivery } from '@/lib/visit-lifecycle-delivery';

export const dynamic = 'force-dynamic';
const respond = (body: object, status = 200) => NextResponse.json(body, { status, headers: {
  'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow',
} });
const unavailable = () => respond({ error: 'Lifecycle delivery readiness unavailable.' }, 404);
const unverified = () => respond({ error: 'Could not verify lifecycle delivery readiness.' }, 503);
const workflow = z.object({ workflow: z.object({ revision: z.number().int().nonnegative() }) });

// An opt-in owner readiness read, not a dispatch endpoint. Never return the
// rendered payload, account address, ledger metadata or a guest capability.
export async function GET(request: Request, { params }: { params: Promise<{ reference: string }> }) {
  if (process.env.CALMER_LIFECYCLE_DELIVERY_READINESS_ENABLED !== 'true'
    || process.env.SKIP_EMAILS !== 'true'
    || process.env.TRANSACTIONAL_RESEND_PROVIDER !== 'disabled') return unavailable();
  try {
    const url = new URL(request.url);
    const site = new URL(process.env.NEXT_PUBLIC_SITE_URL ?? '');
    const owner = z.uuid().safeParse(process.env.CALMER_REQUEST_PILOT_OWNER_ID);
    const reference = z.uuid().safeParse((await params).reference);
    if (site.protocol !== 'https:' || site.origin !== url.origin || url.search
      || site.pathname !== '/' || site.search || site.hash || site.username || site.password
      || ![null, 'same-origin', 'none'].includes(request.headers.get('sec-fetch-site'))
      || !owner.success || !reference.success) return unavailable();

    const auth = await verifyAdmin();
    if (auth.error || auth.user.id !== owner.data) return unavailable();
    const db = getSupabaseAdmin();
    const row = await withTimeout(Promise.resolve(db.from('projects')
      .select('user_id,email,intake_context').eq('id', reference.data)
      .eq('service', 'visit-request').maybeSingle()), TIMEOUT_LIMITS.DATABASE, 'Read lifecycle notice snapshot');
    if (row.error) return unverified();
    if (!row.data?.user_id || !row.data.email) return unavailable();
    const parsed = workflow.safeParse(row.data.intake_context);
    if (!parsed.success) return unverified();
    const linked = await withTimeout(db.auth.admin.getUserById(row.data.user_id),
      TIMEOUT_LIMITS.DATABASE, 'Verify lifecycle notice account');
    if (linked.error) return unverified();
    if (!linked.data.user?.email_confirmed_at || !linked.data.user.email
      || linked.data.user.id !== row.data.user_id) return unavailable();

    const revision = parsed.data.workflow.revision;
    const result = await prepareVisitLifecycleDelivery({
      reference: reference.data, revision, savedContext: row.data.intake_context,
      savedCustomerEmail: row.data.email, verifiedLinkedEmail: linked.data.user.email,
    }, { siteUrl: site.origin, readOperations: async operationKey => {
      const ledger = await withTimeout(Promise.resolve(db.from('provider_operations')
        .select('idempotency_key,status,provider_reference,request_metadata')
        .eq('provider', 'resend_transactional').eq('operation_type', 'send_email')
        .eq('idempotency_key', operationKey).limit(2)), TIMEOUT_LIMITS.DATABASE, 'Read lifecycle notice ledger');
      if (ledger.error || !ledger.data) throw new Error('Lifecycle notice ledger unavailable');
      return ledger.data;
    } });
    return respond({ readiness: result.outcome, revision, delivery: 'disabled' });
  } catch {
    return unverified();
  }
}
