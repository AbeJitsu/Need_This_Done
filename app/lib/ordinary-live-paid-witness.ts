import 'server-only';

import { z } from 'zod';

export const confirmationDispatchKey = 'operationalOrdinaryStripeConfirmationDispatch';
export const confirmationDispatch = z.object({
  kind: z.literal('ordinary_live_confirmation_dispatch_v1'),
  intentId: z.string(), stageDigest: z.string(), authorizedAt: z.iso.datetime(), startedAt: z.iso.datetime(),
}).strict();

export const ordinaryPaidWitnessKey = 'operationalOrdinaryPaidWitness';

/** Server-only observation of one independently verified paid charge. It is
 * not a payment command or evidence that no later refund can occur. */
export const ordinaryPaidWitness = z.object({
  kind: z.literal('ordinary_live_paid_witness_v1'),
  intentId: z.string().regex(/^pi_[A-Za-z0-9]{1,120}$/),
  stageDigest: z.string().regex(/^[0-9a-f]{64}$/),
  stripeAccountId: z.string().regex(/^acct_[A-Za-z0-9]{1,120}$/),
  chargeId: z.string().regex(/^ch_[A-Za-z0-9]{1,120}$/),
  totalCents: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  currency: z.literal('usd'),
  authorizedAt: z.iso.datetime(),
  verifiedAt: z.iso.datetime(),
}).strict();
export type OrdinaryPaidWitness = z.infer<typeof ordinaryPaidWitness>;
