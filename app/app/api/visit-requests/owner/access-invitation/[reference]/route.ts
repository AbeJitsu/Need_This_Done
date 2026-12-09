import { NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyAdmin } from '@/lib/api-auth';
import { TIMEOUT_LIMITS, withTimeout } from '@/lib/api-timeout';
import { operationalVisitAccessSettings, operationalVisitMode } from '@/lib/operational-visit-access';
import { issueOperationalVisitInvitation, operationalInvitationFields } from '@/lib/operational-visit-invitation';
import { getSupabaseAdmin } from '@/lib/supabase';
import { matchesVisitRequestPilotOrigin } from '@/lib/visit-request-pilot';

export const dynamic = 'force-dynamic';
const respond = (body: object, status: number) => NextResponse.json(body, { status, headers: {
  'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow',
} });
const unavailable = () => respond({ error: 'Appointment invitation unavailable.' }, 404);
const unverified = () => respond({ error: 'Could not verify invitation preparation. Review before trying again.' }, 503);

export async function POST(request: Request, { params }: { params: Promise<{ reference: string }> }) {
  if (process.env.CALMER_OPERATIONAL_VISIT_INVITATION_ENABLED !== 'true'
    || process.env.SKIP_EMAILS !== 'true' || process.env.TRANSACTIONAL_RESEND_PROVIDER !== 'disabled') return unavailable();
  const settings = operationalVisitAccessSettings();
  if (!settings || !matchesVisitRequestPilotOrigin(request, settings.origin) || request.body !== null) return unavailable();
  try {
    const reference = z.uuid().safeParse((await params).reference);
    if (!reference.success) return unavailable();
    const auth = await verifyAdmin();
    if (auth.error || auth.user.id !== settings.ownerId) return unavailable();
    const db = getSupabaseAdmin();
    const scope = () => db.from('projects');
    const read = await withTimeout(Promise.resolve(scope().select(operationalInvitationFields)
      .eq('id', reference.data).eq('service', 'visit-request').eq('status', 'submitted')
      .eq('intake_context->>requestMode', operationalVisitMode).is('user_id', null).maybeSingle()),
    TIMEOUT_LIMITS.DATABASE, 'Read appointment invitation record');
    if (read.error) return unverified();
    if (!read.data) return unavailable();
    const saved = read.data;
    const result = await issueOperationalVisitInvitation({ reference: reference.data, siteUrl: settings.origin, saved }, async patch => {
      const result = await withTimeout(Promise.resolve(scope().update({ ...patch, updated_at: new Date().toISOString() })
        .eq('id', reference.data).eq('service', 'visit-request').eq('status', 'submitted')
        .eq('intake_context->>requestMode', operationalVisitMode).is('user_id', null)
        .eq('email', saved.email).eq('updated_at', saved.updated_at)
        .is('visit_claim_digest', null).is('visit_claim_expires_at', null)
        .eq('intake_context', JSON.stringify(saved.intake_context))
        .select(operationalInvitationFields).maybeSingle()), TIMEOUT_LIMITS.DATABASE, 'Record appointment invitation digests');
      if (result.error) throw new Error('Could not verify invitation record.');
      return result.data;
    });
    if (result.state === 'prepared') return respond({ invitation: 'recorded', delivery: 'disabled' }, 201);
    if (result.state === 'conflict' || result.state === 'already_recorded')
      return respond({ invitation: result.state, delivery: 'disabled' }, 409);
    return result.state === 'unavailable' ? unavailable() : unverified();
  } catch {
    return unverified();
  }
}
