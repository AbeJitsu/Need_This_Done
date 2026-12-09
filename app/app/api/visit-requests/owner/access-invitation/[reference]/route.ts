import { NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyAdmin } from '@/lib/api-auth';
import { operationalVisitAccessSettings } from '@/lib/operational-visit-access';
import { matchesVisitRequestPilotOrigin } from '@/lib/visit-request-pilot';

export const dynamic = 'force-dynamic';
const respond = (body: object, status: number) => NextResponse.json(body, { status, headers: {
  'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow',
} });
const unavailable = () => respond({ error: 'Appointment invitation unavailable.' }, 404);
const unverified = () => respond({ error: 'Could not verify invitation preparation. Review before trying again.' }, 503);

export async function POST(request: Request, { params }: { params: Promise<{ reference: string }> }) {
  if (process.env.CALMER_OPERATIONAL_VISIT_INVITATION_ENABLED !== 'true'
    || process.env.SKIP_EMAILS !== 'true' || process.env.TRANSACTIONAL_RESEND_PROVIDER !== 'disabled') return unavailable();
  const settings = operationalVisitAccessSettings();
  if (!settings || !matchesVisitRequestPilotOrigin(request, settings.origin) || request.body !== null) return unavailable();
  try {
    const reference = z.uuid().safeParse((await params).reference);
    if (!reference.success) return unavailable();
    const auth = await verifyAdmin();
    if (auth.error || auth.user.id !== settings.ownerId) return unavailable();
    // A disabled transport cannot hold either ephemeral link. Do not read or
    // consume a clean row until a reviewed transport can take custody.
    return respond({ invitation: 'not_started', delivery: 'disabled' }, 503);
  } catch {
    return unverified();
  }
}
