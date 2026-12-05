import { NextResponse } from 'next/server';
import { verifyAdmin } from '@/lib/api-auth';
import { withTimeout, TIMEOUT_LIMITS } from '@/lib/api-timeout';
import { getSupabaseAdmin } from '@/lib/supabase';
import { matchesRequestOnlyStagingPost, matchesRequestOnlyStagingRead, requestOnlyStagingFixture } from '@/lib/request-only-staging-profile.mjs';
import { buildVisitRequestContext, meteredVisitRequestSchema, requestOnlyRehearsalMode } from '@/lib/visit-request';
import { saveVisitRequest } from '@/lib/visit-request-persistence';

export const dynamic = 'force-dynamic';
const reply = (body: object, status: number) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

const fixtureEmail = 'staging-rehearsal@example.invalid';
const receipt = (reference: string, status: number) =>
  reply({ reference, status: 'received', requestOnly: true, testMode: true }, status);

async function rejectUnlessPinnedOwner(ownerId: string) {
  const auth = await verifyAdmin();
  if (auth.error || auth.user.id !== ownerId) {
    return reply({ error: 'Owner access required.' }, auth.error?.status === 401 ? 401 : 403);
  }
  return null;
}

export async function GET(request: Request) {
  const fixture = requestOnlyStagingFixture(process.env);
  if (!fixture) return reply({ error: 'Rehearsal unavailable.' }, 404);
  if (!matchesRequestOnlyStagingRead(process.env, request)) return reply({ error: 'Invalid request origin.' }, 403);
  if (new URL(request.url).search) return reply({ error: 'This rehearsal takes no input.' }, 400);
  try {
    const denied = await rejectUnlessPinnedOwner(fixture.ownerId);
    if (denied) return denied;
    const db = getSupabaseAdmin();
    // Read one untouched fictional receipt. Do not select contact details,
    // context, booking data, or a row identified by the caller.
    const saved = await withTimeout(Promise.resolve(db.from('projects').select('id')
      .eq('id', fixture.requestId).eq('service', 'visit-request').eq('email', fixtureEmail)
      .eq('status', 'submitted').eq('intake_context->>requestMode', requestOnlyRehearsalMode)
      .eq('intake_context->workflow->>state', 'received').is('user_id', null)
      .is('visit_claim_digest', null).is('visit_scheduled_start', null).is('visit_scheduled_end', null)
      .maybeSingle()), TIMEOUT_LIMITS.DATABASE, 'Read staging rehearsal receipt');
    if (saved.error) return reply({ error: 'Could not verify the staging rehearsal.' }, 503);
    if (!saved.data || saved.data.id !== fixture.requestId) return reply({ error: 'Rehearsal not found.' }, 404);
    return receipt(saved.data.id, 200);
  } catch {
    return reply({ error: 'Could not verify the staging rehearsal.' }, 503);
  }
}

export async function POST(request: Request) {
  const fixture = requestOnlyStagingFixture(process.env);
  if (!fixture) return reply({ error: 'Rehearsal unavailable.' }, 404);
  if (!matchesRequestOnlyStagingPost(process.env, request)) return reply({ error: 'Invalid request origin.' }, 403);
  // No customer input is accepted, even from the owner. The only writable
  // record is a fixed fictional request with a separately configured ID.
  if (request.body !== null || new URL(request.url).search) return reply({ error: 'This rehearsal takes no input.' }, 400);
  try {
    const denied = await rejectUnlessPinnedOwner(fixture.ownerId);
    if (denied) return denied;
    const value = meteredVisitRequestSchema.parse({
      requestId: fixture.requestId, categories: [], goals: 'Fictional request-only staging rehearsal.',
      minutes: 30, date: '', block: 'Flexible', participation: 'Flexible', zip: '00000',
      name: 'Staging rehearsal', email: fixtureEmail, phone: '', smsConsent: false,
    });
    const context = { ...buildVisitRequestContext(value, true), requestMode: requestOnlyRehearsalMode };
    const saved = await saveVisitRequest(value, context);
    if ('error' in saved) return reply({ error: saved.error }, saved.status);
    return receipt(saved.id, saved.status);
  } catch {
    return reply({ error: 'Could not verify the staging rehearsal.' }, 503);
  }
}
