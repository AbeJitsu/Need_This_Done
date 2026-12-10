import 'server-only';

import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { localStripeTestPreBookingCardSettings } from '@/lib/operational-pre-booking-stripe-test';
import { operationalTestCheckoutLoopbackOrigin } from '@/lib/operational-test-card-browser-settings';
import type { prepareOperationalBookedStripeTestCheckout } from '@/lib/operational-visit-booked-stripe-test-checkout';
import { operationalVisitCheckoutScope } from '@/lib/operational-visit-checkout-evidence';

type Prepared = NonNullable<ReturnType<typeof prepareOperationalBookedStripeTestCheckout>>;
export const operationalVisitTestPaymentConsentKey = 'operationalVisitTestPaymentConsent';

const consent = z.object({
  kind: z.literal('stripe_test_payment_consent_v1'),
  scope: operationalVisitCheckoutScope,
  sessionDigest: z.string().regex(/^[a-f0-9]{64}$/),
  approvedAt: z.iso.datetime(),
}).strict();

export function localOperationalVisitTestPaymentConsentSettings() {
  if (process.env.CALMER_OPERATIONAL_TEST_PAYMENT_CONSENT_ENABLED !== 'true') return null;
  const pin = localStripeTestPreBookingCardSettings();
  const origin = operationalTestCheckoutLoopbackOrigin(process.env.NEXT_PUBLIC_SITE_URL);
  return pin && origin ? { ...pin, origin } : null;
}

function sessionDigest(sessionId: string) {
  return createHash('sha256').update(sessionId).digest('hex');
}

/** Prepared must come from an authorized server read of the exact closed visit. */
export function hasOperationalVisitTestPaymentConsent(prepared: Prepared, context: Record<string, unknown>): boolean {
  const saved = consent.safeParse(context[operationalVisitTestPaymentConsentKey]);
  return saved.success && Date.parse(saved.data.approvedAt) >= prepared.scope.endedAtMs
    && isDeepStrictEqual(saved.data.scope, prepared.scope)
    && saved.data.sessionDigest === sessionDigest(prepared.sessionId);
}

export function prepareOperationalVisitTestPaymentConsent(prepared: Prepared, now: number) {
  if (now < prepared.scope.endedAtMs || !Number.isSafeInteger(now)) return null;
  const value = consent.safeParse({
    kind: 'stripe_test_payment_consent_v1',
    scope: prepared.scope,
    sessionDigest: sessionDigest(prepared.sessionId),
    approvedAt: new Date(now).toISOString(),
  });
  return value.success ? value.data : null;
}
