import { z } from 'zod';

const quantity = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const revision = quantity.max(Number.MAX_SAFE_INTEGER - 1);

export const ordinaryVisitPaymentApprovalInput = z.object({
  action: z.literal('approve_visit_total'), revision, totalCents: quantity.positive(),
}).strict();

export const visitPaymentReviewSchema = z.object({
  outcome: z.literal('review_visit_total'), revision, currency: z.literal('usd'),
  travelMinutes: quantity, onSiteMinutes: quantity, travelCents: quantity, onSiteCents: quantity,
  totalCents: quantity.positive(), approval: z.enum(['required', 'approved']), charge: z.literal('disabled'),
}).strict().refine(view => view.travelCents + view.onSiteCents === view.totalCents);
