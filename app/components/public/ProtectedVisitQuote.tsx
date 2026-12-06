'use client';

import RespondToVisitTime from '@/components/public/RespondToVisitTime';
import { formatVisitStart } from '@/lib/visit-scheduling';
import { useProtectedVisitReceipt } from '@/hooks/useProtectedVisitReceipt';

export default function ProtectedVisitQuote({ decisionsEnabled }: { decisionsEnabled: boolean }) {
  const { result } = useProtectedVisitReceipt();

  return <section aria-label="Private visit rehearsal">
    <p>Private test only. No payment will be collected.</p>
    {result === undefined ? <p role="status">Loading your test appointment…</p>
      : !result ? <p role="alert">Your test appointment is unavailable. Refresh to try again.</p>
      : result.decision?.status === 'booked' ? <p role="status">Booked (test): {formatVisitStart(result.decision.start)}.</p>
      : result.decision?.status === 'declined' ? <p role="status">You declined this time. Nothing was booked.</p>
      : result.quote ? <RespondToVisitTime key={result.quote.id} reference={result.reference}
        id={result.quote.id} start={result.quote.start} priceEstimate={result.quote} rehearsalRevision={result.revision} readOnly={!decisionsEnabled} />
      : <p role="status">Abe hasn’t proposed a time yet.</p>}
  </section>;
}
