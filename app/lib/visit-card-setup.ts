import 'server-only';
import type Stripe from 'stripe';
import { z } from 'zod';

type SetupTags = Record<string, string>;

type SetupPlanInput = {
  visitId: string; customerId: string; siteUrl: string; tags: SetupTags; idempotencyKey: string;
};

// One shared setup-only payload. Each caller must validate its own origin.
function buildCardSetup(input: SetupPlanInput, origin: string) {
  const portal = new URL('/my-visits', origin).href;
  const parameters = {
    mode: 'setup',
    currency: 'usd',
    customer: input.customerId,
    payment_method_types: ['card'],
    success_url: portal,
    cancel_url: portal,
    client_reference_id: input.visitId,
    metadata: input.tags,
    setup_intent_data: { metadata: input.tags },
  } satisfies Stripe.Checkout.SessionCreateParams;
  return { parameters, idempotencyKey: input.idempotencyKey };
}

// Setup sessions save a card without specifying an amount or a payment.
// Keep the shared offline planner restricted to loopback.
export function prepareLoopbackCardSetup(input: SetupPlanInput) {
  try {
    const site = new URL(input.siteUrl);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(site.hostname)
      || !['http:', 'https:'].includes(site.protocol) || site.username || site.password) return null;
    return buildCardSetup(input, site.origin);
  } catch {
    return null;
  }
}

export function stripeTestPreviewOrigin(value: string | undefined) {
  if (typeof value !== 'string'
    || !/^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.vercel\.app$/.test(value)) return null;
  try {
    const parsed = new URL(value);
    return parsed.origin === value ? parsed.origin : null;
  } catch {
    return null;
  }
}

/** The hosted adapter separately pins this origin to its preview deployment. */
export function preparePreviewCardSetup(input: SetupPlanInput) {
  const origin = stripeTestPreviewOrigin(input.siteUrl);
  return origin ? buildCardSetup(input, origin) : null;
}

const setupEvidence = z.object({
  id: z.string().regex(/^seti_[A-Za-z0-9]+$/),
  object: z.literal('setup_intent'),
  livemode: z.literal(false),
  status: z.literal('succeeded'),
  customer: z.string(),
  payment_method: z.string().regex(/^pm_[A-Za-z0-9]+$/),
  usage: z.literal('off_session'),
  metadata: z.record(z.string(), z.string()),
});

// This checks already-trusted retrieval evidence, not signatures or auth.
export function verifiedTestSetupMethod(expected: {
  customerId: string; expectedIntent: string; tags: SetupTags;
}, evidence: unknown) {
  const setup = setupEvidence.safeParse(evidence);
  return setup.success && setup.data.id === expected.expectedIntent && setup.data.customer === expected.customerId
    && Object.entries(expected.tags).every(([key, value]) => setup.data.metadata[key] === value)
    ? setup.data.payment_method : null;
}
