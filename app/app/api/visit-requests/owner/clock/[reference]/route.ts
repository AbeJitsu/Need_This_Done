import { isDeepStrictEqual } from 'node:util';
import { after, NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyAdmin } from '@/lib/api-auth';
import { TIMEOUT_LIMITS, withTimeout } from '@/lib/api-timeout';
import { operationalVisitMode } from '@/lib/operational-visit-access';
import { localOperationalClockNoticeSettings, operationalClockFields, operationalClockInput, operationalClockRow, operationalOwnerClockSettings, planOperationalVisitClock } from '@/lib/operational-visit-clock';
import { hostedOperationalOwnerClockSettings, matchesHostedOperationalOwnerClockFixture, projectHostedOperationalOwnerClock } from '@/lib/operational-hosted-visit-clock';
import { simulateSavedOperationalClockNotice } from '@/lib/operational-clock-notice-simulation';
import { protectedVisitNoticeAtRevision } from '@/lib/protected-visit-notice-intents';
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

export async function GET(request: Request, { params }: { params: Promise<{ reference: string }> }) {
  const hosted = hostedOperationalOwnerClockSettings();
  if (!hosted) return unavailable();
  try {
    const origin = request.headers.get('origin');
    const site = request.headers.get('sec-fetch-site');
    if (new URL(request.url).origin !== hosted.origin || /[?#]/.test(request.url)
      || (origin !== null && origin !== hosted.origin)
      || (site !== null && site !== 'same-origin')) return unavailable();
    const reference = z.uuid().safeParse((await params).reference);
    if (!reference.success || reference.data !== hosted.visitId) return unavailable();
    const auth = await verifyAdmin();
    if (auth.error || auth.user.id !== hosted.ownerId) return unavailable();
    const read = getSupabaseAdmin().from('projects').select(operationalClockFields)
      .eq('id', hosted.visitId).eq('user_id', hosted.userId).eq('service', 'visit-request')
      .eq('intake_context->>requestMode', operationalVisitMode)
      .eq('intake_context->>operationalHostedCardTestFixture', 'true');
    const row = await withTimeout(Promise.resolve(read.maybeSingle()), TIMEOUT_LIMITS.DATABASE, 'Read pinned preview clock');
    if (row.error) return uncertain();
    const parsed = operationalClockRow.safeParse(row.data);
    const view = parsed.success && projectHostedOperationalOwnerClock(parsed.data, hosted, Date.now());
    return view ? reply(view, 200) : unavailable();
  } catch { return uncertain(); }
}

export async function POST(request: Request, { params }: { params: Promise<{ reference: string }> }) {
  const hosted = hostedOperationalOwnerClockSettings();
  const cloud = hosted ? null : operationalOwnerClockSettings();
  const local = hosted || cloud ? null : localOperationalClockNoticeSettings();
  const settings = hosted ?? cloud ?? local;
  const pinned = hosted ?? local;
  if (!settings || !matchesVisitRequestPilotOrigin(request, settings.origin)
    || (pinned && /[?#]/.test(request.url))) return unavailable();
  try {
    const reference = z.uuid().safeParse((await params).reference);
    if (!reference.success || (pinned && reference.data !== pinned.visitId)) return unavailable();
    const auth = await verifyAdmin();
    if (auth.error || auth.user.id !== settings.ownerId) return unavailable();
    if (request.headers.get('content-type')?.split(';')[0]?.trim() !== 'application/json') return reply({ error: 'JSON is required.' }, 415);
    const body = await readBoundedVisitJson(request, 256);
    if (!body.ok) return reply({ error: body.error }, body.status);
    const input = operationalClockInput.safeParse(body.data);
    if (!input.success) return reply({ error: 'Invalid or unconfirmed timer action.' }, 400);

    const db = getSupabaseAdmin();
    const read = db.from('projects').select(operationalClockFields)
      .eq('id', reference.data).eq('service', 'visit-request')
      .eq('intake_context->>requestMode', operationalVisitMode);
    if (pinned) read.eq('user_id', pinned.userId);
    if (hosted) read.eq('intake_context->>operationalHostedCardTestFixture', 'true');
    const loaded = await withTimeout(Promise.resolve(read.maybeSingle()),
    TIMEOUT_LIMITS.DATABASE, 'Read ordinary visit clock');
    if (loaded.error) return uncertain();
    if (!loaded.data) return unavailable();
    const parsed = operationalClockRow.safeParse(loaded.data);
    if (!parsed.success || parsed.data.id !== reference.data) return conflict();
    const row = parsed.data;
    if ((pinned && row.user_id !== pinned.userId)
      || (!hosted && row.intake_context.operationalHostedCardTestFixture === true)
      || (hosted && !matchesHostedOperationalOwnerClockFixture(row, hosted))) return unavailable();
    const plan = planOperationalVisitClock(row, input.data, settings.ownerId, Date.now(),
      hosted ? { stageNotice: false } : undefined);
    if (!plan) return conflict();

    const write = db.from('projects')
      .update({ intake_context: plan.next, updated_at: new Date().toISOString() })
      .eq('id', row.id).eq('service', 'visit-request').eq('user_id', row.user_id).eq('updated_at', row.updated_at)
      .eq('visit_scheduled_start', row.visit_scheduled_start).eq('visit_scheduled_end', row.visit_scheduled_end)
      .is('visit_change_request', null)
      .eq('intake_context->>requestMode', operationalVisitMode).eq('intake_context', JSON.stringify(row.intake_context));
    if (hosted) write.eq('intake_context->>operationalHostedCardTestFixture', 'true');
    const saved = await withTimeout(Promise.resolve(write.select(operationalClockFields).maybeSingle()),
      TIMEOUT_LIMITS.DATABASE, 'Record ordinary visit clock event');
    if (saved.error) return uncertain();
    if (!saved.data) return conflict();
    const committed = operationalClockRow.safeParse(saved.data);
    if (!committed.success || committed.data.id !== row.id || committed.data.user_id !== row.user_id
      || committed.data.visit_scheduled_start !== row.visit_scheduled_start
      || committed.data.visit_scheduled_end !== row.visit_scheduled_end
      || !isDeepStrictEqual(committed.data.intake_context, plan.next)) return uncertain();
    const event = input.data.step;
    if (local && (event === 'depart' || event === 'arrive' || event === 'checkout' || event === 'no_answer')
      && protectedVisitNoticeAtRevision(committed.data.intake_context, plan.revision)?.event === event) {
      // Dispatch only after an exact committed readback. Neither registration
      // nor fake delivery may change the result of an already committed clock.
      try {
        after(async () => {
          try {
            await simulateSavedOperationalClockNotice({
              reference: local.visitId, userId: local.userId, revision: plan.revision, event, ownerId: local.ownerId,
            });
          } catch { /* fake notice failure does not change the clock */ }
        });
      } catch { /* clock committed even if scheduling is unavailable */ }
    }
    return reply({ stage: plan.stage, paused: plan.paused, revision: plan.revision, payment: 'disabled' }, 200);
  } catch {
    return uncertain();
  }
}
