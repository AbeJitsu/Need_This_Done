import 'server-only';
import { z } from 'zod';
import { TIMEOUT_LIMITS, withTimeout } from '@/lib/api-timeout';
import { operationalVisitAccessSettings, operationalVisitMode } from '@/lib/operational-visit-access';
import { getSupabaseAdmin } from '@/lib/supabase';
import { readSavedVisitReview, readVisitRating } from '@/lib/visit-feedback';

export function operationalVisitReviewSettings(env = process.env) {
  return env.CALMER_OPERATIONAL_VISIT_OWNER_REVIEWS_ENABLED === 'true'
    && env.CALMER_OPERATIONAL_VISIT_RECEIPT_ENABLED === 'true' ? operationalVisitAccessSettings(env) : null;
}

const reviewRow = z.object({ id: z.uuid(), review: z.unknown(), feedback: z.unknown() }).strict();
const pageSize = 25;

export async function readShareableVisitReviews() {
  const result = await withTimeout(Promise.resolve(getSupabaseAdmin().from('projects')
    .select('id,review:intake_context->operationalVisitReview,feedback:intake_context->operationalVisitFeedback')
    .eq('service', 'visit-request')
    .eq('intake_context->>requestMode', operationalVisitMode)
    .eq('intake_context->>operationalBookingPaymentMode', 'no_charge')
    .eq('intake_context->workflow->>state', 'completed')
    .in('intake_context->operationalVisitReview->review->>permission', ['named', 'anonymous'])
    .order('updated_at', { ascending: false }).order('id', { ascending: false }).limit(pageSize)),
  TIMEOUT_LIMITS.DATABASE, 'Read permissioned visit reviews');
  if (result.error || !Array.isArray(result.data)) throw new Error('Visit reviews unavailable.');
  return result.data.slice(0, pageSize).flatMap(value => {
    const row = reviewRow.safeParse(value);
    if (!row.success) return [];
    const review = readSavedVisitReview(row.data.review);
    const rating = readVisitRating(row.data.feedback);
    if (!review || !rating || review.permission === 'private') return [];
    return [{
      reference: row.data.id,
      comment: review.comment,
      name: review.permission === 'named' ? review.displayName : 'Anonymous',
      rating,
    }];
  });
}
