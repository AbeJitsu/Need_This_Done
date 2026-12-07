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
