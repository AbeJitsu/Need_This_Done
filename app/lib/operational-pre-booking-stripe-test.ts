import 'server-only';

import Stripe from 'stripe';
import { z } from 'zod';
import { bookingCardSetupRequired, preparePreBookingTestCard, verifyPreBookingTestCard } from '@/lib/operational-booking-card-gate';
import { operationalTestCheckoutLoopbackOrigin } from '@/lib/operational-test-card-browser-settings';
import { visitRequestTestEnabled } from '@/lib/visit-request-test-mode';
import { visitSandboxCheckoutUrl } from '@/lib/visit-sandbox-checkout-url';

type Binding = Parameters<typeof preparePreBookingTestCard>[0];
type Plan = NonNullable<ReturnType<typeof preparePreBookingTestCard>>;

const ids = z.object({ visitId: z.uuid(), userId: z.uuid(), ownerId: z.uuid(),
  customerId: z.string().regex(/^cus_[A-Za-z0-9]+$/) }).strict();
const sessionId = z.string().regex(/^cs_test_[A-Za-z0-9]+$/);
const sessionSchema = z.object({
  id: sessionId, object: z.literal('checkout.session'), livemode: z.literal(false),
  mode: z.literal('setup'), status: z.enum(['open', 'complete', 'expired']),
  payment_status: z.enum(['unpaid', 'no_payment_required']),
  amount_total: z.union([z.null(), z.literal(0)]), payment_intent: z.null(),
  client_reference_id: z.uuid(), customer: z.string(),
  setup_intent: z.string().regex(/^seti_[A-Za-z0-9]+$/).nullable(),
  metadata: z.record(z.string(), z.string()), url: z.string().nullable(),
});

function configuration(binding: Binding) {
  const env = process.env;
  if (!visitRequestTestEnabled() || env.VERCEL_ENV === 'production'
    || !bookingCardSetupRequired(env) || env.CALMER_PRE_BOOKING_STRIPE_TEST_ENABLED !== 'true'
    || env.OFFLINE_ASSEMBLY_PROOF !== 'false' || env.VISIT_STRIPE_SANDBOX_MODE === 'approved-test'
    || env.STRIPE_INVOICE_PROVIDER !== 'disabled' || env.TRANSACTIONAL_RESEND_PROVIDER !== 'disabled'
    || env.SKIP_EMAILS !== 'true') return null;
  const origin = operationalTestCheckoutLoopbackOrigin(env.NEXT_PUBLIC_SITE_URL);
  const key = env.VISIT_STRIPE_SANDBOX_SECRET_KEY ?? '';
  const pin = ids.safeParse({
    visitId: env.CALMER_LOCAL_TEST_CARD_EVIDENCE_VISIT_ID, userId: env.CALMER_LOCAL_TEST_CARD_EVIDENCE_USER_ID,
    ownerId: env.CALMER_REQUEST_PILOT_OWNER_ID, customerId: env.CALMER_PRE_BOOKING_STRIPE_TEST_CUSTOMER_ID,
  });
  if (!origin || !/^rk_test_[A-Za-z0-9]+$/.test(key) || !pin.success || pin.data.ownerId === pin.data.userId
    || pin.data.visitId !== binding.visitId || pin.data.userId !== binding.userId) return null;
  const plan = preparePreBookingTestCard(binding, pin.data.customerId, origin);
  return plan ? { key, plan } : null;
}

function matchingSession(value: unknown, plan: Plan, expectedId?: string) {
  const session = sessionSchema.safeParse(value);
  if (!session.success || (expectedId !== undefined && session.data.id !== expectedId)
    || session.data.client_reference_id !== plan.parameters.client_reference_id
    || session.data.customer !== plan.parameters.customer
    || !Object.entries(plan.parameters.metadata).every(([key, val]) => session.data.metadata[key] === val)) return null;
  return session.data;
}

export function operationalPreBookingStripeTestConfigured(binding: Binding) {
  return configuration(binding) !== null;
}

/** Internal test-only port. Caller must load the current quote and authenticated
 * customer scope on the server. Persist the matching session before returning
 * its temporary Checkout URL; neither card inputs nor redirect data belong here. */
export async function startOperationalPreBookingStripeTest(binding: Binding) {
  const config = configuration(binding);
  if (!config) return { outcome: 'unavailable' } as const;
  try {
    const stripe = new Stripe(config.key, { timeout: 8_000, maxNetworkRetries: 0 });
    const raw = await stripe.checkout.sessions.create(config.plan.parameters, { idempotencyKey: config.plan.idempotencyKey });
    const session = matchingSession(raw, config.plan);
    const checkoutUrl = session?.status === 'open' ? visitSandboxCheckoutUrl(session.url) : null;
    return session && checkoutUrl ? { outcome: 'started', sessionId: session.id, checkoutUrl } as const
      : { outcome: 'unverified' } as const;
  } catch {
    return { outcome: 'unverified' } as const;
  }
}

/** Only pass a session ID already saved against this customer's current quote.
 * An open session, expired session, or redirected browser cannot prove setup. */
export async function readOperationalPreBookingStripeTest(binding: Binding, savedSessionId: unknown) {
  const config = configuration(binding);
  const id = sessionId.safeParse(savedSessionId);
  if (!config || !id.success) return { outcome: 'unavailable' } as const;
  try {
    const stripe = new Stripe(config.key, { timeout: 8_000, maxNetworkRetries: 0 });
    const session = matchingSession(await stripe.checkout.sessions.retrieve(id.data), config.plan, id.data);
    if (session?.status === 'open') return { outcome: 'pending' } as const;
    if (session?.status !== 'complete' || session.payment_status !== 'no_payment_required' || !session.setup_intent) {
      return { outcome: 'unverified' } as const;
    }
    const intent = await stripe.setupIntents.retrieve(session.setup_intent);
    const witness = verifyPreBookingTestCard(binding, {
      customerId: config.plan.parameters.customer, expectedIntent: session.setup_intent,
    }, intent);
    return witness ? { outcome: 'verified', witness } as const : { outcome: 'unverified' } as const;
  } catch {
    return { outcome: 'unverified' } as const;
  }
}
