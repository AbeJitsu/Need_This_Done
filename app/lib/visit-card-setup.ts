import 'server-only';
import type Stripe from 'stripe';
import { z } from 'zod';

type SetupTags = Record<string, string>;

// Setup sessions save a card without specifying an amount or a payment.
// Keep the shared offline planner restricted to loopback.
export function prepareLoopbackCardSetup(input: {
  visitId: string; customerId: string; siteUrl: string; tags: SetupTags; idempotencyKey: string;
}) {
  try {
    const site = new URL(input.siteUrl);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(site.hostname)
      || !['http:', 'https:'].includes(site.protocol) || site.username || site.password) return null;
    const portal = new URL('/my-visits', site.origin).href;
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
  } catch {
    return null;
  }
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
