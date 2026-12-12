import { NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyAdmin } from '@/lib/api-auth';
import { operationalLifecycleReadinessSettings, readOperationalLifecycleReadiness } from '@/lib/operational-lifecycle-readiness';

export const dynamic = 'force-dynamic';
const respond = (body: object, status = 200) => NextResponse.json(body, { status, headers: {
  'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow',
} });
const unavailable = () => respond({ error: 'Lifecycle delivery readiness unavailable.' }, 404);
const unverified = () => respond({ error: 'Could not verify lifecycle delivery readiness.' }, 503);
// Readiness cannot send email or reveal addresses, rendered content or provider IDs.
export async function GET(request: Request, { params }: { params: Promise<{ reference: string }> }) {
  const settings = operationalLifecycleReadinessSettings();
  if (!settings) return unavailable();
  try {
    const url = new URL(request.url);
    const reference = z.uuid().safeParse((await params).reference);
    if (settings.origin !== url.origin || url.search || !reference.success
      || ![null, 'same-origin', 'none'].includes(request.headers.get('sec-fetch-site'))) return unavailable();
    const auth = await verifyAdmin();
    if (auth.error || auth.user.id !== settings.ownerId) return unavailable();
    const result = await readOperationalLifecycleReadiness(reference.data, settings.ownerId);
    return result ? respond(result) : unavailable();
  } catch { return unverified(); }
}
