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
export function previewVisitTip(laborCents: number, percent: typeof visitTipRates[number]) {
  return Math.round(laborCents * percent / 100);
}
