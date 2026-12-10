import { NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyAdmin } from '@/lib/api-auth';
import { dispatchOperationalOwnerIntakeAlert } from '@/lib/operational-owner-intake-alert';
import { operationalOwnerIntakeAlertSettings } from '@/lib/operational-owner-intake-alert-settings';
import { matchesVisitRequestPilotOrigin } from '@/lib/visit-request-pilot';

export const dynamic = 'force-dynamic';
const respond = (body: object, status: number) => NextResponse.json(body, { status, headers: {
  'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow',
} });
const unavailable = () => respond({ error: 'Owner alert recovery unavailable.' }, 404);
const review = () => respond({ outcome: 'needs_review' }, 409);

export async function POST(request: Request, { params }: { params: Promise<{ reference: string }> }) {
  if (process.env.CALMER_OPERATIONAL_INTAKE_NOTICE_RECOVERY_ENABLED !== 'true') return unavailable();
  const settings = operationalOwnerIntakeAlertSettings();
  if (!settings || request.body !== null || !matchesVisitRequestPilotOrigin(request, settings.origin)) return unavailable();
  try {
    const reference = z.uuid().safeParse((await params).reference);
    if (!reference.success) return unavailable();
    const auth = await verifyAdmin();
    if (auth.error || auth.user.id !== settings.ownerId) return unavailable();
    if (request.headers.get('if-match') !== '"first-send"') return review();

    const outcome = await dispatchOperationalOwnerIntakeAlert(reference.data, { recovery: true });
    if (outcome === 'disabled') return unavailable();
    if (outcome !== 'provider_accepted' && outcome !== 'already_accepted') return review();
    return respond({ outcome }, 200);
  } catch {
    return review();
  }
}
