import { deliverOperationalAccountInvitation } from '@/lib/operational-invitation-delivery';
import { operationalInvitationFields } from '@/lib/operational-visit-invitation';
import { getSupabaseAdmin } from '@/lib/supabase';
import { withTimeout, TIMEOUT_LIMITS } from '@/lib/api-timeout';
import { sendDurableTransactionalEmail } from '@/lib/transactional-email-service';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyAdmin } from '@/lib/api-auth';
import { operationalVisitAccessSettings, operationalVisitMode } from '@/lib/operational-visit-access';
import { matchesVisitRequestPilotOrigin } from '@/lib/visit-request-pilot';

export const dynamic = 'force-dynamic';
const respond = (body: object, status: number) => NextResponse.json(body, { status, headers: {
  'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow',
} });
const unavailable = () => respond({ error: 'Appointment invitation unavailable.' }, 404);
const unverified = () => respond({ error: 'Could not verify invitation preparation. Review before trying again.' }, 503);

export async function POST(request: Request, { params }: { params: Promise<{ reference: string }> }) {
  if (process.env.CALMER_OPERATIONAL_VISIT_INVITATION_ENABLED !== 'true') return unavailable();
  const env = process.env;
  const disabled = env.SKIP_EMAILS === 'true' && env.TRANSACTIONAL_RESEND_PROVIDER === 'disabled';
  const enabled = env.CALMER_OPERATIONAL_VISIT_INVITATION_DELIVERY_ENABLED === 'true'
    && env.SKIP_EMAILS === 'false' && env.TRANSACTIONAL_RESEND_PROVIDER === 'live' && env.OFFLINE_ASSEMBLY_PROOF !== 'true'
    && Boolean(env.RESEND_API_KEY?.trim()) && z.email().safeParse(env.RESEND_FROM_EMAIL).success;
  if (!disabled && !enabled) return unavailable();
  const settings = operationalVisitAccessSettings();
  if (!settings || !matchesVisitRequestPilotOrigin(request, settings.origin) || request.body !== null) return unavailable();
  try {
    const reference = z.uuid().safeParse((await params).reference);
    if (!reference.success) return unavailable();
    const auth = await verifyAdmin();
    if (auth.error || auth.user.id !== settings.ownerId) return unavailable();
    if (!enabled) return respond({ invitation: 'not_started', delivery: 'disabled' }, 503);
    const id = reference.data;
    const db = getSupabaseAdmin();
    const scope = { id, service: 'visit-request', status: 'submitted', 'intake_context->>requestMode': operationalVisitMode };
    const read = await withTimeout(Promise.resolve(db.from('projects').select(operationalInvitationFields)
      .match(scope).is('user_id', null).maybeSingle()), TIMEOUT_LIMITS.DATABASE, 'Read visit invitation record');
    if (read.error) return unverified();
    if (!read.data) return unavailable();
    const row = read.data;
    const outcome = await deliverOperationalAccountInvitation({ reference: id, siteUrl: settings.origin, saved: row }, {
      async saveDigest(patch) {
        const result = await withTimeout(Promise.resolve(db.from('projects').update({ ...patch, updated_at: new Date().toISOString() })
          .match(scope).is('user_id', null).is('visit_claim_digest', null).is('visit_claim_expires_at', null)
          .eq('email', row.email).eq('updated_at', row.updated_at).eq('intake_context', JSON.stringify(row.intake_context))
          .select(operationalInvitationFields).maybeSingle()), TIMEOUT_LIMITS.DATABASE, 'Save visit invitation digest');
        return result.error ? null : result.data;
      },
      async readLedger(key) {
        const result = await withTimeout(Promise.resolve(db.from('provider_operations')
          .select('status,provider_reference,request_metadata').eq('provider', 'resend_transactional')
          .eq('operation_type', 'send_email').eq('idempotency_key', key).limit(2)),
        TIMEOUT_LIMITS.DATABASE, 'Verify invitation acceptance');
        if (result.error || !result.data) throw new Error('Invitation acceptance unavailable');
        return result.data;
      },
      send: mailbox => sendDurableTransactionalEmail({ ...mailbox, redactProviderFailure: true }),
    });
    return outcome === 'needs_review' ? unverified() : respond({ invitation: outcome, delivery: 'provider_accepted' }, 200);
  } catch {
    return unverified();
  }
}
