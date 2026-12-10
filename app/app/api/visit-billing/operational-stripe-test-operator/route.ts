import { NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyAdmin } from '@/lib/api-auth';
import { TIMEOUT_LIMITS, withTimeout } from '@/lib/api-timeout';
import { operationalTestCheckoutLoopbackOrigin } from '@/lib/operational-test-card-browser-settings';
import { operationalVisitMode } from '@/lib/operational-visit-access';
import { receiptRow } from '@/lib/operational-visit-receipt';
import { readRecordedOperationalVisitStripeTestResult, recordVerifiedOperationalVisitStripeTestLink } from '@/lib/operational-visit-stripe-test-ledger';
import { operationalVisitStripeTestReadbackConfigured } from '@/lib/operational-visit-stripe-test-readback';
import { readStagedOperationalVisitCheckoutScope } from '@/lib/operational-visit-test-settlement';
import { getSupabaseAdmin } from '@/lib/supabase';

export const dynamic = 'force-dynamic';

const pinned = z.object({ visitId: z.uuid(), userId: z.uuid(), ownerId: z.uuid() });
const operation = z.enum(['register', 'verify']);
const configuredAttempt = z.object({
  intentId: z.string().regex(/^pi_[A-Za-z0-9]+$/),
  customerId: z.string().regex(/^cus_[A-Za-z0-9]+$/),
  paymentMethodId: z.string().regex(/^pm_[A-Za-z0-9]+$/),
}).strict();

const respond = (body: object, status = 200) => NextResponse.json(body, { status, headers: {
  'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow',
} });
const unavailable = () => respond({ result: 'unavailable', payment: 'not_collected' }, 404);

export async function POST(request: Request) {
  if (process.env.CALMER_OPERATIONAL_TEST_STRIPE_OPERATOR_ENABLED !== 'true'
    || !operationalVisitStripeTestReadbackConfigured()) return unavailable();

  const origin = operationalTestCheckoutLoopbackOrigin(process.env.NEXT_PUBLIC_SITE_URL);
  const ids = pinned.safeParse({ visitId: process.env.CALMER_LOCAL_TEST_CARD_EVIDENCE_VISIT_ID,
    userId: process.env.CALMER_LOCAL_TEST_CARD_EVIDENCE_USER_ID, ownerId: process.env.CALMER_REQUEST_PILOT_OWNER_ID });
  if (!origin || !ids.success || ids.data.userId === ids.data.ownerId) return unavailable();
  const { visitId, userId, ownerId } = ids.data;
  try {
    const url = new URL(request.url);
    if (url.origin !== origin || url.search || request.headers.get('origin') !== origin
      || ![null, 'same-origin'].includes(request.headers.get('sec-fetch-site'))) return unavailable();
    const auth = await verifyAdmin();
    if (auth.error || auth.user.id !== ownerId) return unavailable();
    const action = operation.safeParse(request.headers.get('x-calmer-stripe-test-operation'));
    if (!action.success || request.body !== null) {
      return respond({ error: 'Use a test operation with an empty body.' }, 400);
    }

    // No runtime value from the browser can choose the customer or provider ID.
    const preset = action.data === 'register' ? configuredAttempt.safeParse({
      intentId: process.env.CALMER_OPERATIONAL_TEST_STRIPE_INTENT_ID,
      customerId: process.env.CALMER_OPERATIONAL_TEST_STRIPE_CUSTOMER_ID,
      paymentMethodId: process.env.CALMER_OPERATIONAL_TEST_STRIPE_PAYMENT_METHOD_ID,
    }) : null;
    if (preset && (!preset.success || process.env.CALMER_OPERATIONAL_TEST_STRIPE_PROVISION_ENABLED !== 'true')) return unavailable();

    const query = await withTimeout(Promise.resolve(getSupabaseAdmin().from('projects')
      .select('id,user_id,email,updated_at,visit_scheduled_start,visit_scheduled_end,visit_change_request,intake_context')
      .eq('id', visitId).eq('user_id', userId).eq('service', 'visit-request').eq('status', 'submitted')
      .eq('intake_context->>requestMode', operationalVisitMode).maybeSingle()),
    TIMEOUT_LIMITS.DATABASE, 'Read the pinned local checkout fixture');
    if (query.error) return respond({ result: 'unverified', payment: 'not_collected' }, 503);
    const row = receiptRow.safeParse(query.data);
    if (!row.success || row.data.id !== visitId || row.data.user_id !== userId) return unavailable();

    const scope = readStagedOperationalVisitCheckoutScope(row.data, ownerId, Date.now());
    if (!scope) return respond({ result: 'unverified', payment: 'not_collected' }, 409);
    const result = preset?.success
      ? await recordVerifiedOperationalVisitStripeTestLink(scope, { scope, ...preset.data })
      : await readRecordedOperationalVisitStripeTestResult(scope);
    if (result === 'unavailable') return unavailable();
    return respond({ result, payment: 'not_collected' }, result === 'unverified' ? 409 : 200);
  } catch {
    return respond({ result: 'unverified', payment: 'not_collected' }, 503);
  }
}
