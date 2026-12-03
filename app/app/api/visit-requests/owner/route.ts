import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyAdmin } from '@/lib/api-auth';
import { getSupabaseAdmin } from '@/lib/supabase';
import { visitRequestTestEnabled } from '@/lib/visit-request-test-mode';
import { advanceTestVisit, availableVisitActions, workflowSchema, visitActions } from '@/lib/visit-workflow';
import { buildVisitWindow } from '@/lib/visit-scheduling';
import { sendVisitTestNotifications, type VisitTestNotice } from '@/lib/visit-notifications';

export const dynamic = 'force-dynamic';
const response = (body: object, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
const needsSlot = (action: string) => action === 'accept_test' || action === 'reschedule_test';
const actionSchema = z.object({ reference: z.string().uuid(), revision: z.number().int().nonnegative(), action: z.enum(visitActions), date: z.string().length(10).optional(), time: z.string().length(5).optional() }).strict()
  .refine(({ action, date, time }) => needsSlot(action) ? Boolean(date && time) : date === undefined && time === undefined);

const loopbackHosts = new Set(['127.0.0.1', 'localhost', '[::1]']);

function isSameLocalOrigin(request: NextRequest): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return false;
  const requestUrl = new URL(request.url);
  if (origin === requestUrl.origin) return true;
  // Next may use a loopback server hostname different from the browser's.
  // Trust only the explicitly configured local app origin, never forwarded headers.
  const localSite = process.env.NEXT_PUBLIC_SITE_URL;
  if (!localSite || !loopbackHosts.has(requestUrl.hostname)) return false;
  try {
    const configured = new URL(localSite);
    return loopbackHosts.has(configured.hostname) &&
      (configured.protocol === 'http:' || configured.protocol === 'https:') &&
      !configured.username && !configured.password && origin === configured.origin;
  } catch {
    return false;
  }
}

export async function GET() {
  if (!visitRequestTestEnabled()) return response({ error: 'Test visits are unavailable.' }, 503);
  const auth = await verifyAdmin();
  if (auth.error) return auth.error;
  const rows = await getSupabaseAdmin().from('projects').select('id,name,created_at,intake_context,visit_scheduled_start,visit_scheduled_end').eq('service', 'visit-request').order('created_at', { ascending: false }).limit(100);
  if (rows.error) return response({ error: 'Could not load test visits.' }, 503);
  return response({ visits: (rows.data || []).flatMap(row => {
    const c = row.intake_context;
    const parsed = workflowSchema.safeParse(c?.workflow);
    if (c?.kind !== 'visit_request' || !parsed.success) return [];
    return [{ reference: row.id, name: row.name, goals: c.goals, estimatedLaborCents: c.estimatedLaborCents, preferredDate: c.preferredDate, preferredBlock: c.preferredBlock, scheduledStart: row.visit_scheduled_start, scheduledEnd: row.visit_scheduled_end, workflow: parsed.data, actions: availableVisitActions(parsed.data.state) }];
  }) });
}
export async function POST(request: NextRequest) {
  if (!visitRequestTestEnabled()) return response({ error: 'Test visits are unavailable.' }, 503);
  const auth = await verifyAdmin();
  if (auth.error) return auth.error;
  try {
    if (!isSameLocalOrigin(request)) return response({ error: 'Invalid request origin.' }, 403);
    const raw = await request.text();
    if (raw.length > 1024) return response({ error: 'Invalid request.' }, 400);
    const parsed = actionSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return response({ error: 'Invalid request.' }, 400);
    const { reference, revision, action, date, time } = parsed.data;
    const db = getSupabaseAdmin();
    const row = await db.from('projects').select('intake_context,email').eq('id', reference).eq('service', 'visit-request').maybeSingle();
    if (row.error) return response({ error: 'Could not load test visit.' }, 503);
    const context = row.data?.intake_context;
    const workflow = workflowSchema.safeParse(context?.workflow);
    if (context?.kind !== 'visit_request' || !workflow.success) return response({ error: 'Visit unavailable.' }, 404);
    if (workflow.data.revision !== revision) return response({ error: 'Refresh before trying again.' }, 409);
    const now = Date.now();
    const window = needsSlot(action) ? buildVisitWindow(date ?? '', time ?? '', context.estimatedMinutes, now) : null;
    if (needsSlot(action) && !window) return response({ error: 'Choose a valid future Eastern date and time that fits the estimated visit.' }, 400);
    const next = advanceTestVisit(workflow.data, action, new Date(now).toISOString(), auth.user.id);
    if (!next) return response({ error: 'Action is not available for this visit.' }, 409);
    // Write appointment times and the revision in one statement; the database
    // constraint makes competing bookings atomic even across two owner tabs.
    const updated = await db.from('projects').update({
      intake_context: { ...context, workflow: next },
      ...(window ? { visit_scheduled_start: window.start, visit_scheduled_end: window.end } : {}),
      ...(action === 'cancel_test' ? { visit_scheduled_start: null, visit_scheduled_end: null } : {}),
    }).eq('id', reference).eq('service', 'visit-request').eq('intake_context->workflow->>revision', String(revision)).select('id').maybeSingle();
    if (updated.error?.code === '23P01') return response({ error: 'That time overlaps another confirmed visit. Choose a different time.' }, 409);
    if (updated.error?.code === 'P0001' && updated.error.message === 'visit_daily_capacity_exceeded') {
      return response({ error: 'That Eastern day is full: up to two visits and eight booked hours. Choose another day.' }, 409);
    }
    if (updated.error) return response({ error: 'Could not save test visit.' }, 503);
    if (!updated.data) return response({ error: 'Visit changed. Refresh before trying again.' }, 409);
    const notifyStates: readonly VisitTestNotice[] = ['accepted', 'card_ready', 'completed', 'declined'];
    const notificationTest = next.state !== workflow.data.state && notifyStates.includes(next.state as VisitTestNotice) && typeof row.data?.email === 'string'
      ? await sendVisitTestNotifications({ reference, email: row.data.email, event: next.state as VisitTestNotice }) : 'disabled';
    return response({ state: next.state, revision: next.revision, testMode: true, notificationTest });
  } catch { return response({ error: 'Invalid or unavailable test action.' }, 400); }
}
