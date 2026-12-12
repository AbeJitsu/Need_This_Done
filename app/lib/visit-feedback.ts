import { z } from 'zod';

export const visitRatings = ['happy', 'okay', 'unhappy'] as const;
export const visitRating = z.enum(visitRatings);
export type VisitRating = z.infer<typeof visitRating>;
export const visitRatingLabels: Record<VisitRating, string> = {
  happy: 'Happy', okay: 'Meh', unhappy: 'Unhappy',
};
const savedFeedback = z.object({ rating: visitRating, submittedAt: z.iso.datetime() }).strict();
export function readVisitRating(value: unknown): VisitRating | null {
  const parsed = savedFeedback.safeParse(value);
  return parsed.success ? parsed.data.rating : null;
}

const reviewComment = z.string().trim().min(1).max(500);
export const visitReview = z.discriminatedUnion('permission', [
  z.object({ permission: z.literal('private'), comment: reviewComment }).strict(),
  z.object({ permission: z.literal('anonymous'), comment: reviewComment }).strict(),
  z.object({ permission: z.literal('named'), comment: reviewComment, displayName: z.string().trim().min(1).max(40) }).strict(),
]);
export type VisitReview = z.infer<typeof visitReview>;
const savedReview = z.object({ review: visitReview, submittedAt: z.iso.datetime() }).strict();
export function readSavedVisitReview(value: unknown): VisitReview | null {
  const parsed = savedReview.safeParse(value);
  return parsed.success ? parsed.data.review : null;
}

export const visitTipThankYou = 'Thanks for having us over. We’re glad we could help make your day a little easier.';
export const visitTipOptionalMessage = 'If you’d like to leave a tip, we appreciate it. If not, we’re just as glad you chose us.';

export const visitTipRates = [0, 5, 10, 20] as const;
export const visitTipPercent = z.union([z.literal(visitTipRates[0]), z.literal(visitTipRates[1]),
  z.literal(visitTipRates[2]), z.literal(visitTipRates[3])]);
export const visitTipChoice = z.object({ percent: visitTipPercent, cents: z.number().int().nonnegative() }).strict();
export type VisitTipChoice = z.infer<typeof visitTipChoice>;

const savedTestTip = visitTipChoice.extend({ selectedAt: z.iso.datetime() }).strict();
export function readSavedTestVisitTip(value: unknown, laborCents: number): VisitTipChoice | null {
  const parsed = savedTestTip.safeParse(value);
  if (!parsed.success || parsed.data.cents !== previewVisitTip(laborCents, parsed.data.percent)) return null;
  return { percent: parsed.data.percent, cents: parsed.data.cents };
}
export function previewVisitTip(laborCents: number, percent: typeof visitTipRates[number]) {
  return Math.round(laborCents * percent / 100);
}

/** A display suggestion, never a saved choice or an authorization. */
export function suggestedVisitTipPercent(laborCents: number): 0 | 5 {
  return previewVisitTip(laborCents, 5) > 0 ? 5 : 0;
}
