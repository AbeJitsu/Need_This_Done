import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { requireOperator } from '@/lib/operator-access';
import { operationalVisitReviewSettings, readShareableVisitReviews } from '@/lib/operational-visit-reviews';
import { visitRatingLabels } from '@/lib/visit-feedback';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Private review queue', robots: { index: false, follow: false } };

export default async function VisitReviewsPage() {
  const settings = operationalVisitReviewSettings();
  if (!settings) notFound();
  const operator = await requireOperator();
  if (operator.id !== settings.ownerId) notFound();

  const reviews = await readShareableVisitReviews().catch(() => null);
  return <section className="pf-wrap space-y-4" aria-labelledby="reviews-heading">
    <h1 id="reviews-heading">Private review queue</h1>
    <p>Shows up to 25 recent comments that customers have agreed to share. Nothing posts automatically.</p>
    <p>Refresh before using a review. Check the comment for identifying details, even if the customer chose to stay anonymous.</p>
    {!reviews ? <p role="alert">Could not verify sharing permissions. Refresh before using any reviews.</p>
      : reviews.length === 0 ? <p>No reviews with sharing permission yet.</p>
        : <ul className="space-y-4">{reviews.map(review => <li key={review.reference} className="rounded border p-4">
          <p><strong>{review.name}</strong> · {visitRatingLabels[review.rating]}</p>
          <p className="whitespace-pre-wrap break-words">{review.comment}</p>
        </li>)}</ul>}
  </section>;
}
