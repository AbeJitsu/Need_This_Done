import { isDeepStrictEqual } from 'node:util';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyAdmin } from '@/lib/api-auth';
import { TIMEOUT_LIMITS, withTimeout } from '@/lib/api-timeout';
import { hostedOperationalOwnerClockSettings } from '@/lib/operational-hosted-visit-clock';
import { readHostedPreviewBookedStripeTestPayment } from '@/lib/operational-pre-booking-stripe-test';
import { operationalVisitMode } from '@/lib/operational-visit-access';
import { hostedBookedStripeTestCheckoutRow, prepareOperationalBookedStripeTestCheckout } from '@/lib/operational-visit-booked-stripe-test-checkout';
import { checkRateLimit } from '@/lib/rate-limit';
import { getSupabaseAdmin } from '@/lib/supabase';

export const dynamic = 'force-dynamic';
type Status = 'verified' | 'unverified' | 'unavailable';
const respond = (status: Status, code = 200) => NextResponse.json({ status }, {
  status: code, headers: { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow' },
});
const unavailable = () => respond('unavailable', 404);

function settings() {
  if (process.env.CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_OWNER_PAYMENT_STATUS_ENABLED !== 'true'
    || process.env.CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_RECEIPT_ENABLED !== 'true'
    || process.env.CALMER_OPERATIONAL_VISIT_RECEIPT_ENABLED !== 'true'
    || process.env.SKIP_CACHE === 'true' || !process.env.REDIS_URL) return null;
  return hostedOperationalOwnerClockSettings();
}

export async function GET(request: Request, { params }: { params: Promise<{ reference: string }> }) {
  const scope = settings();
  if (!scope) return unavailable();
  try {
    const origin = request.headers.get('origin');
    const site = request.headers.get('sec-fetch-site');
    const reference = z.uuid().safeParse((await params).reference);
    if (new URL(request.url).origin !== scope.origin || /[?#]/.test(request.url)
      || (origin !== null && origin !== scope.origin) || (site !== null && site !== 'same-origin')
      || !reference.success || reference.data !== scope.visitId) return unavailable();
    const auth = await verifyAdmin();
    if (auth.error || auth.user.id !== scope.ownerId) return unavailable();

    const quota = await checkRateLimit('hosted-card-preview-receipt:' + scope.userId,
      { maxAttempts: 8, windowSeconds: 60 }, 'private preview payment readback', { denyWhenUnavailable: true });
    if (!quota.allowed || quota.unavailable) return respond('unavailable');
    const db = getSupabaseAdmin();
    const read = async () => {
      const result = await withTimeout(Promise.resolve(db.from('projects')
        .select('id,user_id,updated_at,intake_context,visit_scheduled_start,visit_scheduled_end,visit_change_request')
        .eq('id', scope.visitId).eq('user_id', scope.userId).eq('service', 'visit-request')
        .eq('intake_context->>requestMode', operationalVisitMode)
        .eq('intake_context->>operationalHostedCardTestFixture', 'true').maybeSingle()),
      TIMEOUT_LIMITS.DATABASE, 'Read pinned preview settlement');
      if (result.error) throw new Error('Preview settlement unavailable');
      const saved = hostedBookedStripeTestCheckoutRow.safeParse(result.data);
      return saved.success && saved.data.id === scope.visitId && saved.data.user_id === scope.userId
        && saved.data.intake_context.operationalHostedCardTestFixture === true ? saved.data : null;
    };
    const saved = await read();
    if (!saved) return unavailable();
    const prepared = prepareOperationalBookedStripeTestCheckout(saved, scope.ownerId, Date.now(), 'hosted-preview');
    if (!prepared) return respond('unavailable');
    const status = await readHostedPreviewBookedStripeTestPayment(prepared);
    if (status !== 'verified') return respond(status);

    // Only report success on the same exact row and gate after provider reads.
    const fresh = await read();
    return fresh && isDeepStrictEqual(fresh, saved) && isDeepStrictEqual(settings(), scope)
      ? respond('verified') : respond('unavailable');
  } catch {
    return respond('unavailable', 503);
  }
}
