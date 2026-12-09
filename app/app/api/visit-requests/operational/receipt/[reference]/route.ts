import { isDeepStrictEqual } from 'node:util';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyAuth } from '@/lib/api-auth';
import { TIMEOUT_LIMITS, withTimeout } from '@/lib/api-timeout';
import { operationalVisitAccessSettings, operationalVisitMode, verifiedOperationalVisitEmail } from '@/lib/operational-visit-access';
import { planOperationalReceiptFeedback, readOperationalReceipt, receiptInput, receiptRow } from '@/lib/operational-visit-receipt';
import { checkRateLimit } from '@/lib/rate-limit';
import { readBoundedVisitJson } from '@/lib/read-small-visit-json';
import { getSupabaseAdmin } from '@/lib/supabase';
import { matchesVisitRequestPilotOrigin } from '@/lib/visit-request-pilot';

export const dynamic = 'force-dynamic';
type Params = { params: Promise<{ reference: string }> };
const fields = 'id,user_id,email,updated_at,intake_context,visit_scheduled_start,visit_scheduled_end,visit_change_request';
const reply = (body: object, status = 200) => NextResponse.json(body, { status, headers: {
  'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow',
} });
const unavailable = () => reply({ error: 'Visit receipt unavailable.' }, 404);
const conflict = () => reply({ error: 'The visit changed. Refresh to verify your saved choices.' }, 409);
const failed = () => reply({ error: 'Could not verify the visit receipt.' }, 503);
function settings() {
  return process.env.CALMER_OPERATIONAL_VISIT_RECEIPT_ENABLED === 'true' ? operationalVisitAccessSettings() : null;
}

async function readOwned(params: Params, ownerId: string) {
  const reference = z.uuid().safeParse((await params.params).reference);
  if (!reference.success) return null;
  const auth = await verifyAuth();
  if (auth.error || auth.user.id === ownerId) return null;
  const email = verifiedOperationalVisitEmail(auth.user);
  if (!email) return null;
  const db = getSupabaseAdmin();
  const scope = () => db.from('projects');
  const result = await withTimeout(Promise.resolve(scope().select(fields)
    .eq('id', reference.data).eq('user_id', auth.user.id).eq('email', email).eq('service', 'visit-request')
    .eq('intake_context->>requestMode', operationalVisitMode).maybeSingle()), TIMEOUT_LIMITS.DATABASE, 'Read private visit receipt');
  if (result.error) throw new Error('Receipt unavailable');
  const row = receiptRow.safeParse(result.data);
  if (!row.success || row.data.id !== reference.data || row.data.email !== email || row.data.user_id !== auth.user.id) return null;
  return { row: row.data, scope };
}

export async function GET(request: Request, params: Params) {
  const config = settings();
  if (!config) return unavailable();
  try {
    const url = new URL(request.url);
    if (url.origin !== config.origin || url.search || ![null, 'same-origin', 'none'].includes(request.headers.get('sec-fetch-site'))) return unavailable();
    const saved = await readOwned(params, config.ownerId);
    const receipt = saved && readOperationalReceipt(saved.row, config.ownerId, Date.now());
    return receipt ? reply(receipt) : unavailable();
  } catch { return failed(); }
}

export async function POST(request: Request, params: Params) {
  const config = settings();
  if (!config || !matchesVisitRequestPilotOrigin(request, config.origin)) return unavailable();
  if (request.headers.get('content-type')?.split(';')[0]?.trim() !== 'application/json') return reply({ error: 'JSON is required.' }, 415);
  try {
    const json = await readBoundedVisitJson(request, 4096);
    if (!json.ok) return reply({ error: json.error }, json.status);
    const input = receiptInput.safeParse(json.data);
    if (!input.success) return reply({ error: 'Invalid receipt choice.' }, 400);
    const saved = await readOwned(params, config.ownerId);
    if (!saved) return unavailable();
    const { row, scope } = saved;
    const quota = await checkRateLimit('operational-visit-feedback:' + row.user_id, { maxAttempts: 8, windowSeconds: 60 },
      'ordinary visit feedback', { denyWhenUnavailable: true });
    if (quota.unavailable) return failed();
    if (!quota.allowed) return reply({ error: 'Try again shortly.' }, 429);
    const now = Date.now();
    const plan = planOperationalReceiptFeedback(row, config.ownerId, now, input.data);
    if (!plan) return conflict();
    if (plan.unchanged) return reply(plan.unchanged);
    const updated = await withTimeout(Promise.resolve(scope().update({ intake_context: plan.next, updated_at: new Date(now).toISOString() })
      .eq('id', row.id).eq('user_id', row.user_id).eq('email', row.email).eq('service', 'visit-request')
      .eq('updated_at', row.updated_at).eq('visit_scheduled_start', row.visit_scheduled_start).eq('visit_scheduled_end', row.visit_scheduled_end)
      .is('visit_change_request', null)
      .eq('intake_context->>requestMode', operationalVisitMode).eq('intake_context', JSON.stringify(row.intake_context))
      .select(fields).maybeSingle()), TIMEOUT_LIMITS.DATABASE, 'Save private visit choice');
    if (updated.error) return failed();
    if (!updated.data) return conflict();
    const committed = receiptRow.safeParse(updated.data);
    if (!committed.success || committed.data.id !== row.id || committed.data.user_id !== row.user_id
      || committed.data.email !== row.email || !isDeepStrictEqual(committed.data.intake_context, plan.next)) return failed();
    const receipt = readOperationalReceipt(committed.data, config.ownerId, now);
    return receipt ? reply(receipt, 201) : failed();
  } catch { return failed(); }
}
