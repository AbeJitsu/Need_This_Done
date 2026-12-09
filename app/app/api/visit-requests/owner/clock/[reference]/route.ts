import { isDeepStrictEqual } from 'node:util';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyAdmin } from '@/lib/api-auth';
import { TIMEOUT_LIMITS, withTimeout } from '@/lib/api-timeout';
import { operationalVisitAccessSettings, operationalVisitMode } from '@/lib/operational-visit-access';
import { operationalClockFields, operationalClockInput, operationalClockRow, planOperationalVisitClock } from '@/lib/operational-visit-clock';
import { readBoundedVisitJson } from '@/lib/read-small-visit-json';
import { getSupabaseAdmin } from '@/lib/supabase';
import { matchesVisitRequestPilotOrigin } from '@/lib/visit-request-pilot';

export const dynamic = 'force-dynamic';
const reply = (body: object, status: number) => NextResponse.json(body, { status, headers: {
  'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow',
} });
const unavailable = () => reply({ error: 'Visit timer unavailable.' }, 404);
const conflict = () => reply({ error: 'The visit changed or that timer action is unavailable. Refresh before trying again.' }, 409);
const uncertain = () => reply({ error: 'Could not verify the timer update. Refresh before trying again.' }, 503);

export async function POST(request: Request, { params }: { params: Promise<{ reference: string }> }) {
  const settings = operationalVisitAccessSettings();
  if (!settings || process.env.CALMER_OPERATIONAL_VISIT_CLOCK_ENABLED !== 'true'
    || process.env.SKIP_EMAILS !== 'true' || process.env.TRANSACTIONAL_RESEND_PROVIDER !== 'disabled'
    || process.env.STRIPE_INVOICE_PROVIDER !== 'disabled'
    || !matchesVisitRequestPilotOrigin(request, settings.origin)) return unavailable();
  try {
    const reference = z.uuid().safeParse((await params).reference);
    if (!reference.success) return unavailable();
    const auth = await verifyAdmin();
    if (auth.error || auth.user.id !== settings.ownerId) return unavailable();
    if (request.headers.get('content-type')?.split(';')[0]?.trim() !== 'application/json') return reply({ error: 'JSON is required.' }, 415);
    const body = await readBoundedVisitJson(request, 256);
    if (!body.ok) return reply({ error: body.error }, body.status);
    const input = operationalClockInput.safeParse(body.data);
    if (!input.success) return reply({ error: 'Invalid or unconfirmed timer action.' }, 400);

    const db = getSupabaseAdmin();
    const loaded = await withTimeout(Promise.resolve(db.from('projects').select(operationalClockFields)
      .eq('id', reference.data).eq('service', 'visit-request')
      .eq('intake_context->>requestMode', operationalVisitMode).maybeSingle()),
    TIMEOUT_LIMITS.DATABASE, 'Read ordinary visit clock');
    if (loaded.error) return uncertain();
    if (!loaded.data) return unavailable();
    const parsed = operationalClockRow.safeParse(loaded.data);
    if (!parsed.success || parsed.data.id !== reference.data) return conflict();
    const row = parsed.data;
    const plan = planOperationalVisitClock(row, input.data, settings.ownerId, Date.now());
    if (!plan) return conflict();

    const saved = await withTimeout(Promise.resolve(db.from('projects')
      .update({ intake_context: plan.next, updated_at: new Date().toISOString() })
      .eq('id', row.id).eq('service', 'visit-request').eq('user_id', row.user_id).eq('updated_at', row.updated_at)
      .eq('visit_scheduled_start', row.visit_scheduled_start).eq('visit_scheduled_end', row.visit_scheduled_end)
      .is('visit_change_request', null)
      .eq('intake_context->>requestMode', operationalVisitMode).eq('intake_context', JSON.stringify(row.intake_context))
      .select(operationalClockFields).maybeSingle()), TIMEOUT_LIMITS.DATABASE, 'Record ordinary visit clock event');
    if (saved.error) return uncertain();
    if (!saved.data) return conflict();
    const committed = operationalClockRow.safeParse(saved.data);
    if (!committed.success || committed.data.id !== row.id || committed.data.user_id !== row.user_id
      || committed.data.visit_scheduled_start !== row.visit_scheduled_start
      || committed.data.visit_scheduled_end !== row.visit_scheduled_end
      || !isDeepStrictEqual(committed.data.intake_context, plan.next)) return uncertain();
    return reply({ stage: plan.stage, paused: plan.paused, revision: plan.revision, payment: 'disabled' }, 200);
  } catch {
    return uncertain();
  }
}
