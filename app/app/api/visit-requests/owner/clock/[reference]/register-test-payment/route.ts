import { NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyAdmin } from '@/lib/api-auth';
import { ownerTestSettlementRegistrationScope, registerPinnedOrdinaryTestSettlementAttempt } from '@/lib/ordinary-visit-test-settlement-register';
import { checkRateLimit } from '@/lib/rate-limit';
import { readBoundedVisitJson } from '@/lib/read-small-visit-json';
import { matchesVisitRequestPilotOrigin } from '@/lib/visit-request-pilot';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const reply = (status: string, code: number) => NextResponse.json({ status }, { status: code, headers: {
  'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow',
} });
const confirmation = z.object({ confirm: z.literal('register_existing_test_payment') }).strict();

export async function POST(request: Request, { params }: { params: Promise<{ reference: string }> }) {
  const scope = ownerTestSettlementRegistrationScope();
  if (!scope || !matchesVisitRequestPilotOrigin(request, scope.origin)) return reply('unavailable', 404);
  try {
    if ((await params).reference !== scope.visitId) return reply('unavailable', 404);
    const auth = await verifyAdmin();
    if (auth.error || auth.user.id !== scope.ownerId) return reply('unavailable', 404);
    if (request.headers.get('content-type')?.split(';')[0]?.trim() !== 'application/json') return reply('confirmation_required', 415);
    const body = await readBoundedVisitJson(request, 128);
    if (!body.ok) return reply('confirmation_required', body.status);
    if (!confirmation.safeParse(body.data).success) return reply('confirmation_required', 400);
    const quota = await checkRateLimit('ordinary-test-settlement-register:' + scope.ownerId,
      { maxAttempts: 4, windowSeconds: 60 }, 'register an existing test payment', { denyWhenUnavailable: true });
    if (quota.unavailable) return reply('unavailable', 503);
    if (!quota.allowed) return reply('unavailable', 429);
    const status = await registerPinnedOrdinaryTestSettlementAttempt(auth.user.id, scope.visitId);
    return reply(status, status === 'recorded' ? 200 : status === 'unavailable' ? 503 : 409);
  } catch {
    return reply('unavailable', 503);
  }
}
