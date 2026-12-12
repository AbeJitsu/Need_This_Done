import 'server-only';

import type Stripe from 'stripe';
import { z } from 'zod';
import { ordinaryBookingHoldEvidence } from '@/lib/ordinary-visit-booking-hold';

const limit = 20;
const listing = z.object({
  object: z.literal('list'), has_more: z.literal(false), data: z.array(z.unknown()).max(limit),
});
const tag = z.object({ metadata: z.record(z.string(), z.string()) });
const candidate = z.object({
  id: ordinaryBookingHoldEvidence.shape.intentId,
  created: z.number().int().positive().max(Math.floor(Number.MAX_SAFE_INTEGER / 1000)),
  livemode: z.boolean(),
});

/** Read only: reject incomplete listings and all ambiguous tags before filtering mode. */
export async function findExactlyOneStripeHoldIntent(stripe: Stripe, stripeAccount: string, customer: string,
  created: { gte: number; lte: number }, tags: Record<string, string>, live: boolean) {
  const requestedTags = Object.entries(tags);
  if (requestedTags.length === 0 || created.gte > created.lte) return null;
  const result = listing.safeParse(await stripe.paymentIntents.list({ customer, created, limit }, { stripeAccount }));
  if (!result.success) return null;
  const matches = result.data.data.filter(item => {
    const parsed = tag.safeParse(item);
    return parsed.success && requestedTags.every(([name, value]) => parsed.data.metadata[name] === value);
  });
  const selected = matches.length === 1 ? candidate.safeParse(matches[0]) : null;
  return selected?.success && selected.data.livemode === live
    && selected.data.created >= created.gte && selected.data.created <= created.lte ? selected.data : null;
}
