import { NextResponse } from 'next/server';
import { verifyAdmin } from '@/lib/api-auth';
import { operationalVisitMode } from '@/lib/operational-visit-access';
import { operationalOwnerInboxSettings, readOwnerVisitRequestQueue } from '@/lib/owner-visit-request-queue';

export const dynamic = 'force-dynamic';
const respond = (body: object, status = 200) => NextResponse.json(body, { status, headers: {
  'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow',
} });
const unavailable = () => respond({ error: 'Request queue unavailable.' }, 404);

export async function GET(request: Request) {
  try {
    const settings = operationalOwnerInboxSettings();
    if (!settings || new URL(request.url).origin !== settings.origin
      || ![null, 'same-origin', 'none'].includes(request.headers.get('sec-fetch-site'))) return unavailable();
    const auth = await verifyAdmin();
    if (auth.error || auth.user.id !== settings.ownerId) return unavailable();
    return await readOwnerVisitRequestQueue(request, operationalVisitMode, respond);
  } catch {
    return respond({ error: 'Could not load requests.' }, 503);
  }
}
