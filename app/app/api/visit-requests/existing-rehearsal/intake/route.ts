import { NextResponse } from 'next/server';
import { verifyAuth } from '@/lib/api-auth';
import { withTimeout, TIMEOUT_LIMITS } from '@/lib/api-timeout';
import { getSupabaseAdmin } from '@/lib/supabase';
import {
  existingVisitRehearsalEmail, existingVisitRehearsalMode, existingVisitRehearsalSample, matchesExistingVisitRehearsalOrigin,
} from '@/lib/existing-visit-rehearsal-guard.mjs';
import { existingVisitRehearsalConfigIssues } from '@/lib/existing-visit-rehearsal-profile.mjs';
import { buildVisitRequestContext, requestOnlyVisitRequestSchema } from '@/lib/visit-request';
import { protectedVisitNoticePatch } from '@/lib/protected-visit-notice-intents';
import { savePinnedRehearsalVisit } from '@/lib/visit-request-persistence';

export const dynamic = 'force-dynamic';

const privateResponse = (body: object, status: number) => NextResponse.json(body, { status, headers: {
  'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow',
} });
const unavailable = () => privateResponse({ error: 'Rehearsal unavailable.' }, 404);
const failed = () => privateResponse({ error: 'Could not save or verify the fictional test request.' }, 503);

export async function POST(request: Request) {
  const env = process.env;
  if (env.CALMER_EXISTING_REHEARSAL_READ_ENABLED !== 'true' || env.CALMER_EXISTING_REHEARSAL_WRITE_ENABLED !== 'true'
    || existingVisitRehearsalConfigIssues(env).length || !matchesExistingVisitRehearsalOrigin(env, request, 'POST')) return unavailable();
  if (request.body !== null || new URL(request.url).search) return privateResponse({ error: 'This rehearsal takes no input.' }, 400);
  try {
    const auth = await verifyAuth();
    if (auth.error || auth.user.id !== env.CALMER_EXISTING_REHEARSAL_CUSTOMER_ID) return unavailable();
    const role = await withTimeout(Promise.resolve(getSupabaseAdmin().from('user_roles')
      .select('role').eq('user_id', auth.user.id).eq('role', 'admin').maybeSingle()),
    TIMEOUT_LIMITS.DATABASE, 'Check fictional intake customer role');
    if (role.error) return failed();
    if (role.data) return unavailable();
    const value = requestOnlyVisitRequestSchema.parse({
      requestId: env.CALMER_EXISTING_REHEARSAL_VISIT_ID, categories: [], goals: existingVisitRehearsalSample.goal,
      minutes: existingVisitRehearsalSample.estimatedMinutes, date: '', block: 'Flexible', participation: 'Flexible', zip: '00000',
      name: 'Fictional rehearsal customer', email: existingVisitRehearsalEmail,
    });
    const saved = await savePinnedRehearsalVisit(value,
      { ...buildVisitRequestContext(value, true), requestMode: existingVisitRehearsalMode,
        ...protectedVisitNoticePatch(undefined, 'received', 0) }, auth.user.id);
    if ('error' in saved) return saved.status === 409 ? privateResponse({ error: 'This test request could not be verified.' }, 409) : failed();
    return privateResponse({ reference: saved.id, testMode: true }, saved.status);
  } catch {
    return failed();
  }
}
