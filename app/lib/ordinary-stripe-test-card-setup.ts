import 'server-only';

import { createHash } from 'node:crypto';
import Stripe from 'stripe';
import { z } from 'zod';
import { isDeepStrictEqual } from 'node:util';
import { getSupabaseAdmin } from '@/lib/supabase';
import { storeOrdinaryStripeCustomerLink } from '@/lib/ordinary-booking-stripe-customer-link-store';
import { loadOrdinaryStripeCustomerLink } from '@/lib/ordinary-booking-stripe-customer-link-loader';
import {
  ordinaryBookingCardSetupMetadata, verifyOrdinaryBookingCardSetup,
} from '@/lib/operational-ordinary-booking-card-evidence';
import { readOrdinaryStripeTestCardSetupSettings } from '@/lib/ordinary-stripe-test-card-setup-settings';
import { preparePreviewCardSetup, verifiedSetupMethod } from '@/lib/visit-card-setup';
import { visitSandboxCheckoutUrl } from '@/lib/visit-sandbox-checkout-url';

const sessionId = z.string().regex(/^cs_test_[A-Za-z0-9]+$/);
const customerId = z.string().regex(/^cus_[A-Za-z0-9]+$/);
const setupSession = z.object({
  id: sessionId, object: z.literal('checkout.session'), livemode: z.literal(false), mode: z.literal('setup'),
  status: z.enum(['open', 'complete', 'expired']), payment_status: z.enum(['unpaid', 'no_payment_required']),
  amount_total: z.union([z.null(), z.literal(0)]), payment_intent: z.null(),
  client_reference_id: z.uuid(), customer: customerId, setup_intent: z.string().regex(/^seti_[A-Za-z0-9]+$/).nullable(),
  metadata: z.record(z.string(), z.string()), url: z.string().nullable(),
});

export function ordinaryStripeTestCardSetupSettings() {
  const settings = readOrdinaryStripeTestCardSetupSettings();
  return settings ? { origin: settings.origin, ownerId: settings.ownerId } : null;
}

const enrollmentPin = z.object({ visitId: z.uuid(), userId: z.uuid(), customerId }).strict();

function pinnedTestEnrollment(tags: NonNullable<ReturnType<typeof ordinaryBookingCardSetupMetadata>>) {
  if (process.env.CALMER_ORDINARY_STRIPE_TEST_CUSTOMER_LINK_WRITE_ENABLED !== 'true') return null;
  const pin = enrollmentPin.safeParse({
    visitId: process.env.CALMER_ORDINARY_STRIPE_TEST_CUSTOMER_LINK_VISIT_ID,
    userId: process.env.CALMER_ORDINARY_STRIPE_TEST_CUSTOMER_LINK_USER_ID,
    customerId: process.env.CALMER_ORDINARY_STRIPE_TEST_CUSTOMER_LINK_CUSTOMER_ID,
  });
  return pin.success && pin.data.visitId === tags.visit_id && pin.data.userId === tags.visit_customer_account_id
    ? pin.data : null;
}

async function configuration(binding: unknown, enrollment: 'none' | 'offer' | 'start' = 'none') {
  const settings = readOrdinaryStripeTestCardSetupSettings();
  const tags = ordinaryBookingCardSetupMetadata(binding);
  if (!settings || !tags || settings.ownerId === tags.visit_customer_account_id.toLowerCase()) return null;
  const scope = { userId: tags.visit_customer_account_id, stripeAccountId: settings.stripeAccountId, mode: 'test' as const };
  let link = await loadOrdinaryStripeCustomerLink(scope, 'ordinary-test-preview');
  const pin = enrollment === 'none' ? null : pinnedTestEnrollment(tags);
  if (pin && link && link.customerId !== pin.customerId) return null;
  if (!link && pin && isDeepStrictEqual(readOrdinaryStripeTestCardSetupSettings(), settings)) {
    if (enrollment === 'start') {
      const stripe = new Stripe(settings.key, { timeout: 8_000, maxNetworkRetries: 0 });
      const evidence = await stripe.customers.retrieve(pin.customerId, { stripeAccount: settings.stripeAccountId });
      if (!isDeepStrictEqual(readOrdinaryStripeTestCardSetupSettings(), settings)
        || !isDeepStrictEqual(pinnedTestEnrollment(tags), pin)) return null;
      const stored = await storeOrdinaryStripeCustomerLink(getSupabaseAdmin(), scope,
        settings.stripeAccountId, pin.customerId, evidence);
      if (stored !== 'saved' || !isDeepStrictEqual(pinnedTestEnrollment(tags), pin)) return null;
      link = await loadOrdinaryStripeCustomerLink(scope, 'ordinary-test-preview');
      if (link?.customerId !== pin.customerId) return null;
    } else if (enrollment === 'offer') {
      // Render the option only. Never treat a pin as verified evidence on a write.
      link = { customerId: pin.customerId };
    }
  }
  if (!link || !customerId.safeParse(link.customerId).success) return null;
  const revisited = readOrdinaryStripeTestCardSetupSettings();
  if (!revisited || revisited.origin !== settings.origin || revisited.ownerId !== settings.ownerId
    || revisited.stripeAccountId !== settings.stripeAccountId || revisited.key !== settings.key) return null;
  const idempotencyKey = 'ordinary-test-setup:' + createHash('sha256').update(JSON.stringify([
    settings.origin, settings.stripeAccountId, tags.visit_id, tags.visit_customer_account_id,
    tags.visit_proposal_id, tags.visit_approval_revision, link.customerId,
  ])).digest('hex');
  const plan = preparePreviewCardSetup({ visitId: tags.visit_id, customerId: link.customerId, siteUrl: settings.origin, tags, idempotencyKey });
  return plan ? { settings, plan } : null;
}

type Plan = NonNullable<Awaited<ReturnType<typeof configuration>>>['plan'];
function readSetupSession(raw: unknown, plan: Plan, expectedId?: string) {
  const parsed = setupSession.safeParse(raw);
  if (!parsed.success) return null;
  const data = parsed.data;
  const tags = plan.parameters.metadata;
  if ((expectedId !== undefined && data.id !== expectedId) || data.customer !== plan.parameters.customer
    || data.client_reference_id !== plan.parameters.client_reference_id
    || Object.keys(tags).length !== Object.keys(data.metadata).length
    || !Object.entries(tags).every(([key, value]) => Object.prototype.hasOwnProperty.call(data.metadata, key) && data.metadata[key] === value)) return null;
  return data;
}

/** Read-only settings and ledger preflight; a matching preview pin can offer setup. No provider call. */
export async function ordinaryStripeTestCardSetupAvailable(binding: unknown): Promise<boolean> {
  try { return await configuration(binding, 'offer') !== null; } catch { return false; }
}

/** Server-only setup mode. The caller must CAS-save this exact Session before exposing its URL. */
export async function startOrdinaryStripeTestCardSetup(binding: unknown, savedSessionId?: string, allowExpiredReplacement = false) {
  const id = sessionId.optional().safeParse(savedSessionId);
  if (!id.success) return null;
  try {
    const config = await configuration(binding, id.data ? 'none' : 'start');
    if (!config) return null;
    const stripe = new Stripe(config.settings.key, { timeout: 8_000, maxNetworkRetries: 0 });
    const stripeAccount = config.settings.stripeAccountId;
    const previous = id.data
      ? readSetupSession(await stripe.checkout.sessions.retrieve(id.data, { stripeAccount }), config.plan, id.data)
      : null;
    if (id.data && !previous) return null;
    const replacedSessionId = allowExpiredReplacement && previous?.status === 'expired' ? previous.id : undefined;
    // Simultaneous retries of the same proven expired session share one replacement.
    // Neither an open session nor a completed setup is replaced.
    const replacementKey = replacedSessionId
      ? 'ordinary-test-setup-replacement:' + createHash('sha256')
        .update(JSON.stringify([config.plan.idempotencyKey, replacedSessionId])).digest('hex') : undefined;
    const session = previous && !replacementKey ? previous : readSetupSession(
      await stripe.checkout.sessions.create(config.plan.parameters, {
        stripeAccount, idempotencyKey: replacementKey ?? config.plan.idempotencyKey,
      }), config.plan,
    );
    if (replacedSessionId && session?.id === replacedSessionId) return null;
    const checkoutUrl = session?.status === 'open' ? visitSandboxCheckoutUrl(session.url) : null;
    if (!session || !checkoutUrl) return null;
    const path = new URL(checkoutUrl).pathname;
    return path === '/c/pay/' + session.id || path === '/pay/' + session.id
      ? { sessionId: session.id, checkoutUrl, ...(replacedSessionId ? { replacedSessionId } : {}) } : null;
  } catch { return null; }
}

/** Retrieve only the exact previously saved Session, then independently verify setup and attachment. */
export async function verifyOrdinaryStripeTestCardSetup(binding: unknown, savedSessionId: unknown): Promise<boolean> {
  const id = sessionId.safeParse(savedSessionId);
  if (!id.success) return false;
  try {
    const config = await configuration(binding);
    if (!config) return false;
    const stripe = new Stripe(config.settings.key, { timeout: 8_000, maxNetworkRetries: 0 });
    const stripeAccount = config.settings.stripeAccountId;
    const session = readSetupSession(await stripe.checkout.sessions.retrieve(id.data, { stripeAccount }), config.plan, id.data);
    if (!session || session.status !== 'complete' || session.payment_status !== 'no_payment_required' || !session.setup_intent) return false;
    const intent = await stripe.setupIntents.retrieve(session.setup_intent, { stripeAccount });
    const customerId = config.plan.parameters.customer;
    const methodId = verifiedSetupMethod({
      customerId, expectedIntent: session.setup_intent, tags: config.plan.parameters.metadata, mode: 'test', exactTags: true,
    }, intent);
    if (!methodId) return false;
    const method = await stripe.paymentMethods.retrieve(methodId, { stripeAccount });
    const tags = config.plan.parameters.metadata;
    return Boolean(verifyOrdinaryBookingCardSetup({
      visitId: tags.visit_id, userId: tags.visit_customer_account_id, suggestionId: tags.visit_proposal_id,
      revision: Number(tags.visit_approval_revision), customerId, intentId: session.setup_intent, mode: 'test',
    }, intent, method, Date.now()));
  } catch { return false; }
}
