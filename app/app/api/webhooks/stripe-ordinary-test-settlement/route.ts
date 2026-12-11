import { NextResponse } from 'next/server';
import { z } from 'zod';
import { readBoundedVisitBytes } from '@/lib/read-small-visit-json';
import { authenticateOrdinaryTestSettlement } from '@/lib/ordinary-visit-test-settlement-event';
import { ordinaryTestSettlementWriteSettings, recordOrdinaryTestSettlement } from '@/lib/ordinary-visit-test-settlement-writer';
import { loadOrdinaryTestSettlementAttempt } from '@/lib/ordinary-visit-test-settlement-attempt';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function response(status: number) {
  return NextResponse.json({ received: status === 200 }, { status, headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: Request) {
  const gate = ordinaryTestSettlementWriteSettings();
  const pin = z.uuid().safeParse(process.env.CALMER_ORDINARY_TEST_SETTLEMENT_WEBHOOK_VISIT_ID);
  if (!gate || !pin.success) return response(404);
  const url = new URL(request.url);
  if (url.origin !== gate.origin || url.search || request.headers.has('origin')) return response(404);
  const signature = request.headers.get('stripe-signature');
  if (!signature || signature.length > 2048) return response(401);
  const body = await readBoundedVisitBytes(request, 64 * 1024, 5000);
  if (!body.ok) return response(body.status);
  const signed = authenticateOrdinaryTestSettlement(body.bytes, signature, gate.secret, gate.accountId);
  if (!signed) return response(401);
  const approvedVisit = z.object({ metadata: z.object({ visit_id: z.literal(pin.data) }) }).safeParse(signed.data.object);
  if (!approvedVisit.success) return response(404);

  try {
    const attempt = await loadOrdinaryTestSettlementAttempt(pin.data, gate.accountId, gate.ownerId);
    if (!attempt) return response(503);
    const outcome = await recordOrdinaryTestSettlement({ rawBody: body.bytes, signature, ...attempt });
    return response(outcome === 'recorded' ? 200 : outcome === 'conflict' ? 409 : outcome === 'rejected' ? 400 : 503);
  } catch {
    return response(503);
  }
}
