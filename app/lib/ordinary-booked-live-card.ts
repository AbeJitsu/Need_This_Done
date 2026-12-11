import 'server-only';

import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { customerApprovedCheckoutMode, savedVisitTotalReviewTerms, visitTotalReviewTermsKey } from '@/lib/visit-payment-review';

export const ordinaryBookedLiveCardKey = 'operationalOrdinaryBookedLiveCard';
export const ordinaryLiveCardWitness = z.object({
  mode: z.literal('live'),
  stripeAccountId: z.string().regex(/^acct_[A-Za-z0-9]{1,120}$/),
  stripeCustomerId: z.string().regex(/^cus_[A-Za-z0-9]{1,120}$/),
  paymentMethodId: z.string().regex(/^pm_[A-Za-z0-9]{1,120}$/),
}).strict();

const association = z.object({
  kind: z.literal('ordinary_booked_live_card_v1'),
  terms: savedVisitTotalReviewTerms,
  card: ordinaryLiveCardWitness,
}).strict();

/** Server-only: card association is evidence of setup, never approval to charge. */
export function bindOrdinaryBookedLiveCard(terms: unknown, card: unknown) {
  const result = association.safeParse({ kind: 'ordinary_booked_live_card_v1', terms, card });
  return result.success ? result.data : null;
}

/** Expected terms must be independently matched to the current booking and agreement. */
export function readOrdinaryBookedLiveCard(context: Record<string, unknown>, expectedTerms: unknown) {
  if (context.operationalBookingPaymentMode !== customerApprovedCheckoutMode
    || context.operationalHostedCardTestFixture === true || context.operationalOrdinaryCardTestEligible === true
    || !isDeepStrictEqual(context[visitTotalReviewTermsKey], expectedTerms)) return null;
  const parsed = association.safeParse(context[ordinaryBookedLiveCardKey]);
  return parsed.success && isDeepStrictEqual(parsed.data.terms, expectedTerms) ? parsed.data.card : null;
}
