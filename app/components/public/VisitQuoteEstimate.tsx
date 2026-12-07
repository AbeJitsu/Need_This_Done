import { formatVisitPrice } from '@/lib/visit-pricing';
import type { SuggestedVisitEstimate } from '@/lib/visit-time-suggestion';

export default function VisitQuoteEstimate({ estimate }: { estimate: Omit<SuggestedVisitEstimate, 'rateVersion'> }) {
  return <dl>
    <dt>Estimated travel</dt><dd>{formatVisitPrice(estimate.travelCents)} ({estimate.travelMinutes} min)</dd>
    <dt>Estimated work</dt><dd>{formatVisitPrice(estimate.workCents)} ({estimate.workMinutes} min)</dd>
    <dt>Estimated total</dt><dd>{formatVisitPrice(estimate.travelCents + estimate.workCents)}</dd>
  </dl>;
}
