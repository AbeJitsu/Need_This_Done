import 'server-only';

import { z } from 'zod';
import { operationalTestCheckoutLoopbackOrigin } from '@/lib/operational-test-card-browser-settings';
import { operationalVisitStripeTestReadbackConfigured } from '@/lib/operational-visit-stripe-test-readback';

const pinned = z.object({ visitId: z.uuid(), userId: z.uuid(), ownerId: z.uuid() });
const configuredAttempt = z.object({
  intentId: z.string().regex(/^pi_[A-Za-z0-9]+$/),
  customerId: z.string().regex(/^cus_[A-Za-z0-9]+$/),
  paymentMethodId: z.string().regex(/^pm_[A-Za-z0-9]+$/),
}).strict();

export function operationalStripeTestOperatorSettings() {
  if (process.env.CALMER_OPERATIONAL_TEST_STRIPE_OPERATOR_ENABLED !== 'true'
    || !operationalVisitStripeTestReadbackConfigured()) return null;
  const origin = operationalTestCheckoutLoopbackOrigin(process.env.NEXT_PUBLIC_SITE_URL);
  const ids = pinned.safeParse({ visitId: process.env.CALMER_LOCAL_TEST_CARD_EVIDENCE_VISIT_ID,
    userId: process.env.CALMER_LOCAL_TEST_CARD_EVIDENCE_USER_ID, ownerId: process.env.CALMER_REQUEST_PILOT_OWNER_ID });
  return origin && ids.success && ids.data.userId !== ids.data.ownerId ? { origin, ...ids.data } : null;
}

export function operationalStripeTestOperatorRegistration() {
  if (process.env.CALMER_OPERATIONAL_TEST_STRIPE_PROVISION_ENABLED !== 'true') return null;
  const preset = configuredAttempt.safeParse({
    intentId: process.env.CALMER_OPERATIONAL_TEST_STRIPE_INTENT_ID,
    customerId: process.env.CALMER_OPERATIONAL_TEST_STRIPE_CUSTOMER_ID,
    paymentMethodId: process.env.CALMER_OPERATIONAL_TEST_STRIPE_PAYMENT_METHOD_ID,
  });
  return preset.success ? preset.data : null;
}
