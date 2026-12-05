import { NextResponse } from 'next/server';
import { verifyAdmin } from '@/lib/api-auth';
import { matchesRequestOnlyStagingPost, requestOnlyStagingFixture } from '@/lib/request-only-staging-profile.mjs';
import { buildVisitRequestContext, meteredVisitRequestSchema, requestOnlyRehearsalMode } from '@/lib/visit-request';
import { saveVisitRequest } from '@/lib/visit-request-persistence';

export const dynamic = 'force-dynamic';
const reply = (body: object, status: number) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

export async function POST(request: Request) {
  const fixture = requestOnlyStagingFixture(process.env);
  if (!fixture) return reply({ error: 'Rehearsal unavailable.' }, 404);
  if (!matchesRequestOnlyStagingPost(process.env, request)) return reply({ error: 'Invalid request origin.' }, 403);
  // No customer input is accepted, even from the owner. The only writable
  // record is a fixed fictional request with a separately configured ID.
  if (request.body !== null || new URL(request.url).search) return reply({ error: 'This rehearsal takes no input.' }, 400);
  try {
    const auth = await verifyAdmin();
    if (auth.error || auth.user.id !== fixture.ownerId) {
      const status = auth.error?.status === 401 ? 401 : 403;
      return reply({ error: 'Owner access required.' }, status);
    }
    const value = meteredVisitRequestSchema.parse({
      requestId: fixture.requestId, categories: [], goals: 'Fictional request-only staging rehearsal.',
      minutes: 30, date: '', block: 'Flexible', participation: 'Flexible', zip: '00000',
      name: 'Staging rehearsal', email: 'staging-rehearsal@example.invalid', phone: '', smsConsent: false,
    });
    const context = { ...buildVisitRequestContext(value, true), requestMode: requestOnlyRehearsalMode };
    const saved = await saveVisitRequest(value, context);
    if ('error' in saved) return reply({ error: saved.error }, saved.status);
    return reply({ reference: saved.id, status: 'received', requestOnly: true, testMode: true }, saved.status);
  } catch {
    return reply({ error: 'Could not verify the staging rehearsal.' }, 503);
  }
}
