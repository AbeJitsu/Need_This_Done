import { NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyAdmin } from '@/lib/api-auth';
import { TIMEOUT_LIMITS, withTimeout } from '@/lib/api-timeout';
import { operationalVisitMode } from '@/lib/operational-visit-access';
import { operationalArrivalIssuanceFields, simulateOperationalArrivalIssuance } from '@/lib/operational-visit-arrival-issuance';
import { getSupabaseAdmin } from '@/lib/supabase';
import { sendDurableTransactionalEmail } from '@/lib/transactional-email-service';
import { visitTestCanSimulateEmail } from '@/lib/visit-notifications';
import { localOperationalGuestArrivalSettings, matchesLocalOperationalGuestArrivalRequest } from '@/lib/operational-visit-clock';
import { projectOperationalSignedInVisitClock } from '@/lib/operational-signed-in-visit-clock';

export const dynamic = 'force-dynamic';
const respond = (body: object, status: number) => NextResponse.json(body, { status, headers: {
  'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow',
} });
const unavailable = () => respond({ error: 'Arrival link simulation unavailable.' }, 404);
const review = () => respond({ outcome: 'needs_review', delivery: 'simulated_only' }, 409);

export async function POST(request: Request, { params }: { params: Promise<{ reference: string }> }) {
  const settings = localOperationalGuestArrivalSettings();
  if (!settings || request.body !== null || !matchesLocalOperationalGuestArrivalRequest(request, settings.origin)) return unavailable();
  try {
    const reference = z.uuid().safeParse((await params).reference);
    if (!reference.success || reference.data !== settings.visitId) return unavailable();
    const auth = await verifyAdmin();
    if (auth.error || auth.user.id !== settings.ownerId) return unavailable();

    const db = getSupabaseAdmin();
    const saved = await withTimeout(Promise.resolve(db.from('projects').select(operationalArrivalIssuanceFields)
      .eq('id', reference.data).eq('user_id', settings.userId).eq('service', 'visit-request').eq('status', 'submitted')
      .eq('intake_context->>requestMode', operationalVisitMode).maybeSingle()),
    TIMEOUT_LIMITS.DATABASE, 'Read local ordinary arrival');
    if (saved.error) return review();
    if (!saved.data || saved.data.id !== settings.visitId || saved.data.user_id !== settings.userId
      || !saved.data.email?.endsWith('.invalid') || !saved.data.intake_context
      || !projectOperationalSignedInVisitClock(saved.data.intake_context, saved.data, settings.userId,
        settings.ownerId, Date.now(), { arrivalOnly: true })) return unavailable();
    const account = await withTimeout(db.auth.admin.getUserById(saved.data.user_id), TIMEOUT_LIMITS.DATABASE, 'Verify local arrival customer');
    if (account.error) return review();
    const customer = account.data.user;
    if (!customer?.email_confirmed_at || !customer.email || customer.is_anonymous || customer.id !== saved.data.user_id) return unavailable();

    const outcome = await simulateOperationalArrivalIssuance({
      reference: reference.data, saved: saved.data, verifiedAccountEmail: customer.email, siteUrl: settings.origin, now: Date.now(),
    }, visitTestCanSimulateEmail(customer.email) ? {
      compareAndSave: async (row, intakeContext) => {
        const updated = await withTimeout(Promise.resolve(db.from('projects').update({
          intake_context: intakeContext, updated_at: new Date().toISOString(),
        }).eq('id', row.id).eq('service', 'visit-request').eq('status', 'submitted')
          .eq('intake_context->>requestMode', operationalVisitMode).eq('user_id', row.user_id).eq('email', row.email)
          .eq('updated_at', row.updated_at).eq('visit_scheduled_start', row.visit_scheduled_start)
          .eq('visit_scheduled_end', row.visit_scheduled_end).is('visit_change_request', null)
          .eq('intake_context', JSON.stringify(row.intake_context)).select(operationalArrivalIssuanceFields).maybeSingle()),
        TIMEOUT_LIMITS.DATABASE, 'Save local arrival link digest');
        if (updated.error) throw new Error('Local arrival update unverified');
        return updated.data;
      },
      takeCustody: message => visitTestCanSimulateEmail(message.to) ? sendDurableTransactionalEmail(message) : Promise.resolve(null),
    } : null);
    if (outcome === 'disabled' || outcome === 'unavailable') return unavailable();
    if (outcome === 'needs_review') return review();
    return respond({ outcome, delivery: 'simulated_only' }, outcome === 'simulated' ? 200 : 409);
  } catch {
    return review();
  }
}
