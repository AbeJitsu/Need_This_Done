import { NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyAdmin } from '@/lib/api-auth';
import { dispatchOperationalCustomerIntakeNotice } from '@/lib/operational-customer-intake-notice';
import { operationalCustomerIntakeNoticeRecoverySettings } from '@/lib/operational-customer-intake-notice-settings';
import { matchesVisitRequestPilotOrigin } from '@/lib/visit-request-pilot';

export const dynamic = 'force-dynamic';
const respond = (body: object, status: number) => NextResponse.json(body, { status, headers: {
  'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow',
} });
const unavailable = () => respond({ error: 'Customer notice recovery unavailable.' }, 404);
const review = () => respond({ outcome: 'needs_review' }, 409);

export async function POST(request: Request, { params }: { params: Promise<{ reference: string }> }) {
  const settings = operationalCustomerIntakeNoticeRecoverySettings();
  if (!settings || !matchesVisitRequestPilotOrigin(request, settings.origin) || request.body !== null) return unavailable();
  try {
    const reference = z.uuid().safeParse((await params).reference);
    if (!reference.success) return unavailable();
    const auth = await verifyAdmin();
    if (auth.error || auth.user.id !== settings.ownerId) return unavailable();
    if (request.headers.get('if-match') !== '"first-send"') return respond({ error: 'First send confirmation required.' }, 428);

    // Treat If-Match as operator confirmation, not database evidence. The
    // dispatcher re-reads the row and ledger and atomically claims issuance.
    const outcome = await dispatchOperationalCustomerIntakeNotice(reference.data, 'owner_recovery');
    if (outcome === 'disabled') return unavailable();
    return outcome === 'needs_review' ? review() : respond({ outcome }, 200);
  } catch {
    return review();
  }
}
