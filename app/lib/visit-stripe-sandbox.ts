import 'server-only';

import Stripe from 'stripe';
import { z } from 'zod';
import { prepareVisitArrivalPayment, prepareVisitCardSetup } from '@/lib/visit-billing';
import { visitRequestTestEnabled } from '@/lib/visit-request-test-mode';

// This adapter has no entry point in the app. Provision its distinct secret
// and enable only in an independently approved, disposable sandbox.
function sandboxStripe() {
  if (!visitRequestTestEnabled()
    || process.env.VISIT_STRIPE_SANDBOX_MODE !== 'approved-test'
    || process.env.OFFLINE_ASSEMBLY_PROOF !== 'false'
    || process.env.STRIPE_INVOICE_PROVIDER !== 'disabled'
    || !['disabled', 'fake'].includes(process.env.TRANSACTIONAL_RESEND_PROVIDER ?? '')
    || process.env.SKIP_EMAILS !== 'true') return null;
  const key = process.env.VISIT_STRIPE_SANDBOX_SECRET_KEY ?? '';
  if (!/^(?:rk|sk)_test_[A-Za-z0-9]+$/.test(key)) return null;
  return new Stripe(key, { timeout: 8_000, maxNetworkRetries: 0 });
}

const sessionId = z.string().regex(/^cs_test_[A-Za-z0-9]+$/);
const setupId = z.string().regex(/^seti_[A-Za-z0-9]+$/);
const sessionSchema = z.object({
  id: sessionId, object: z.literal('checkout.session'), mode: z.literal('setup'),
  livemode: z.literal(false), status: z.enum(['open', 'complete', 'expired']),
  payment_status: z.enum(['unpaid', 'no_payment_required']),
  // Setup mode may represent the absence of an amount with null or zero.
  amount_total: z.union([z.null(), z.literal(0)]), payment_intent: z.null(),
  customer: z.string(), client_reference_id: z.string(), metadata: z.record(z.string(), z.string()),
  setup_intent: setupId.nullable(), url: z.string().nullable(),
});

type SetupPlan = NonNullable<ReturnType<typeof prepareVisitCardSetup>>;

function verifySession(value: unknown, plan: SetupPlan, expectedId?: string) {
  const result = sessionSchema.safeParse(value);
  if (!result.success) return null;
  const session = result.data;
  const expected = plan.parameters;
  return (expectedId === undefined || session.id === expectedId) && session.customer === expected.customer
    && session.client_reference_id === expected.client_reference_id
    && Object.entries(expected.metadata ?? {}).every(([key, val]) => session.metadata[key] === val)
    ? session : null;
}

function hostedCheckoutUrl(value: string | null) {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.origin !== 'https://checkout.stripe.com' || url.username || url.password
      || !/^\/(?:c\/)?pay\//.test(url.pathname)) return null;
    return url.href;
  } catch {
    return null;
  }
}

export async function createVisitSandboxSetup(agreement: unknown) {
  const plan = prepareVisitCardSetup(agreement, process.env.NEXT_PUBLIC_SITE_URL ?? '');
  if (!plan) return null;
  const stripe = sandboxStripe();
  if (!stripe) return null;
  try {
    const result = await stripe.checkout.sessions.create(plan.parameters, { idempotencyKey: plan.idempotencyKey });
    const session = verifySession(result, plan);
    const url = session?.status === 'open' ? hostedCheckoutUrl(session.url) : null;
    return session && url ? { sessionId: session.id, checkoutUrl: url } : null;
  } catch {
    // A retry must use the same saved agreement and logical key. Do not
    // expose a raw provider error, which may include request details.
    throw new Error('Sandbox card setup could not be started.');
  }
}

/** Supply only a session ID already recorded for the authenticated agreement. */
export async function verifyVisitSandboxSetup(agreement: unknown, expectedSessionId: string) {
  if (!sessionId.safeParse(expectedSessionId).success) return null;
  const plan = prepareVisitCardSetup(agreement, process.env.NEXT_PUBLIC_SITE_URL ?? '');
  if (!plan) return null;
  const stripe = sandboxStripe();
  if (!stripe) return null;
  try {
    const session = verifySession(await stripe.checkout.sessions.retrieve(expectedSessionId), plan, expectedSessionId);
    if (!session || session.status !== 'complete' || session.payment_status !== 'no_payment_required' || !session.setup_intent) return null;
    const intent = await stripe.setupIntents.retrieve(session.setup_intent);
    // Reuse the visit billing validator; only read the saved method, don't
    // execute the returned plan. No secret or payment-method ID is returned.
    return prepareVisitArrivalPayment(agreement, session.setup_intent, intent)
      ? { sessionId: session.id, setupIntentId: session.setup_intent } : null;
  } catch {
    throw new Error('Sandbox card setup could not be verified.');
  }
}
