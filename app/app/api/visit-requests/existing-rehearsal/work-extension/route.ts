import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyAdmin, verifyAuth } from '@/lib/api-auth';
import { withTimeout, TIMEOUT_LIMITS } from '@/lib/api-timeout';
import { getSupabaseAdmin } from '@/lib/supabase';
import {
  existingVisitRehearsalEmail, existingVisitRehearsalMode, matchesExistingVisitRehearsalOrigin,
} from '@/lib/existing-visit-rehearsal-guard.mjs';
import { existingVisitRehearsalConfigIssues } from '@/lib/existing-visit-rehearsal-profile.mjs';
import { readBoundedVisitJson } from '@/lib/read-small-visit-json';
import {
  currentExistingVisitWorkExtension, existingVisitWorkExtensionInput, planExistingVisitWorkExtension,
} from '@/lib/existing-visit-work-extension';

export const dynamic = 'force-dynamic';
const response = (body: object, status: number) => NextResponse.json(body, { status, headers: {
  'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow',
} });
const unavailable = () => response({ error: 'Rehearsal unavailable.' }, 404);
const failed = () => response({ error: 'Rehearsal could not be verified.' }, 503);
const conflict = () => response({ error: 'The test extension changed or is no longer available. Refresh to check.' }, 409);
const rowSchema = z.object({
  id: z.uuid(), user_id: z.uuid(), updated_at: z.string().refine(v => Number.isFinite(Date.parse(v))),
  intake_context: z.record(z.string(), z.unknown()), visit_scheduled_start: z.string(), visit_scheduled_end: z.string(),
});
function permits(request: Request, method: 'GET' | 'POST') {
  const env = process.env;
  return env.CALMER_EXISTING_REHEARSAL_WORK_EXTENSION_ENABLED === 'true'
    && (method === 'GET' || env.CALMER_EXISTING_REHEARSAL_WRITE_ENABLED === 'true')
    && !existingVisitRehearsalConfigIssues(env).length
    && matchesExistingVisitRehearsalOrigin(env, request, method) && !new URL(request.url).search;
}

async function load(role: 'owner' | 'customer') {
  const env = process.env;
  const auth = role === 'owner' ? await verifyAdmin() : await verifyAuth();
  if (auth.error || auth.user.id !== (role === 'owner'
    ? env.CALMER_EXISTING_REHEARSAL_OWNER_ID : env.CALMER_EXISTING_REHEARSAL_CUSTOMER_ID)) return unavailable();
  const db = getSupabaseAdmin();
  if (role === 'customer') {
    const query = await withTimeout(Promise.resolve(db.from('user_roles').select('role')
      .eq('user_id', auth.user.id).eq('role', 'admin').maybeSingle()), TIMEOUT_LIMITS.DATABASE, 'Check test customer role');
    if (query.error) return failed();
    if (query.data) return unavailable();
  }
  const loaded = await withTimeout(Promise.resolve(db.from('projects')
    .select('id,user_id,updated_at,intake_context,visit_scheduled_start,visit_scheduled_end')
    .eq('id', env.CALMER_EXISTING_REHEARSAL_VISIT_ID ?? '')
    .eq('user_id', env.CALMER_EXISTING_REHEARSAL_CUSTOMER_ID ?? '')
    .eq('service', 'visit-request').eq('email', existingVisitRehearsalEmail)
    .eq('intake_context->>requestMode', existingVisitRehearsalMode).eq('intake_context->>kind', 'visit_request')
    .is('visit_change_request', null).maybeSingle()), TIMEOUT_LIMITS.DATABASE, 'Read the protected work extension');
  if (loaded.error) return failed();
  const row = rowSchema.safeParse(loaded.data);
  if (!row.success) return unavailable();
  const data = row.data;
  return { db, data, userId: auth.user.id, snapshot: {
    reference: data.id, userId: data.user_id, context: data.intake_context,
    scheduledStart: data.visit_scheduled_start, scheduledEnd: data.visit_scheduled_end, nowMs: Date.now(),
  } };
}

export async function GET(request: Request) {
  if (!permits(request, 'GET')) return unavailable();
  try {
    const loaded = await load('customer');
    if (loaded instanceof NextResponse) return loaded;
    const workflow = z.object({ revision: z.number().int().nonnegative() }).safeParse(loaded.data.intake_context.workflow);
    return response({ proposal: workflow.success
      ? currentExistingVisitWorkExtension(loaded.snapshot, workflow.data.revision) : null, testMode: true }, 200);
  } catch {
    return failed();
  }
}

export async function POST(request: Request) {
  if (!permits(request, 'POST')) return unavailable();
  if (request.headers.get('content-type')?.split(';')[0]?.trim() !== 'application/json') {
    return response({ error: 'JSON is required.' }, 415);
  }
  try {
    const body = await readBoundedVisitJson(request, 384);
    if (!body.ok) return response({ error: body.error }, body.status);
    const input = existingVisitWorkExtensionInput.safeParse(body.data);
    if (!input.success) return response({ error: 'Invalid test extension action.' }, 400);
    const role = input.data.action === 'propose' ? 'owner' : 'customer';
    const loaded = await load(role);
    if (loaded instanceof NextResponse) return loaded;
    const { db, data, userId, snapshot } = loaded;
    const plan = planExistingVisitWorkExtension(snapshot, input.data, { role, userId }, randomUUID());
    if (!plan) return conflict();
    const saved = await withTimeout(Promise.resolve(db.from('projects').update({ intake_context: plan.context })
      .eq('id', data.id).eq('user_id', data.user_id).eq('email', existingVisitRehearsalEmail).eq('service', 'visit-request')
      .eq('updated_at', data.updated_at).eq('intake_context', JSON.stringify(data.intake_context))
      .eq('intake_context->workflow->>revision', String(input.data.revision))
      .eq('visit_scheduled_start', data.visit_scheduled_start).eq('visit_scheduled_end', data.visit_scheduled_end)
      .is('visit_change_request', null).select('id,intake_context').maybeSingle()),
    TIMEOUT_LIMITS.DATABASE, 'Record fictional extension consent');
    if (saved.error) return failed();
    if (!saved.data) return conflict();
    const readback = z.object({ workflow: z.object({ revision: z.number() }),
      protectedWorkExtension: z.object({ revision: z.number(), offer: z.record(z.string(), z.unknown()),
        decision: z.object({ decision: z.string(), userId: z.uuid(), decidedAt: z.string() }).nullable() }),
    }).safeParse(saved.data.intake_context);
    const witness = readback.data?.protectedWorkExtension;
    const decision = plan.entry.decision;
    if (saved.data.id !== data.id || readback.data?.workflow.revision !== plan.revision
      || witness?.revision !== plan.revision || Object.keys(witness.offer).length !== Object.keys(plan.entry.offer).length
      || Object.entries(plan.entry.offer).some(([key, value]) => witness.offer[key] !== value)
      || (decision ? witness.decision?.decision !== decision.decision || witness.decision.userId !== userId
        || witness.decision.decidedAt !== decision.decidedAt : witness.decision !== null)) return failed();
    return response({ status: decision?.decision ?? 'proposed', revision: plan.revision, testMode: true }, 200);
  } catch {
    return failed();
  }
}
