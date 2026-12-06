'use client';

import VisitFeedback from '@/components/public/VisitFeedback';
import ProtectedVisitMeter from '@/components/public/ProtectedVisitMeter';
import VisitBillingConsent from '@/components/public/VisitBillingConsent';
import { visitMeteredRates } from '@/lib/visit-pricing';
import RespondToVisitTime from '@/components/public/RespondToVisitTime';
import { formatVisitStart } from '@/lib/visit-scheduling';
import { useProtectedVisitReceipt } from '@/hooks/useProtectedVisitReceipt';

export default function ProtectedVisitQuote({ decisionsEnabled }: { decisionsEnabled: boolean }) {
  const { result, refresh } = useProtectedVisitReceipt();

  return <section aria-label="Private visit rehearsal">
    <p>Private test only. No payment will be collected.</p>
    {result === undefined ? <p role="status">Loading your test appointment…</p>
      : !result ? <p role="alert">Your test appointment is unavailable. Refresh to try again.</p>
      : result.decision?.status === 'booked' ? <>
        <p role="status">Booked (test): {formatVisitStart(result.decision.start)}.</p>
        {result.meter && <ProtectedVisitMeter meter={result.meter}>
          {result.meter.status === 'visit_ended' && result.meter.checkout && decisionsEnabled
            && <VisitFeedback reference={result.reference} initialRating={result.meter.rating ?? null}
              laborCents={result.meter.checkout.onSiteCents} rehearsalRevision={result.revision} />}
        </ProtectedVisitMeter>}
        {result.terms?.recorded && !result.meter?.checkout && <button type="button" className="pf-button"
          onClick={refresh}>Refresh visit status</button>}
        {result.terms && !result.meter?.checkout && <VisitBillingConsent key={result.terms.approvalRevision} reference={result.reference}
          approvalRevision={result.terms.approvalRevision} recorded={result.terms.recorded}
          meteredOffer={{ rates: visitMeteredRates, estimateMinutes: result.terms.estimateMinutes, capMinutes: result.terms.capMinutes }}
          rehearsal={{ revision: result.revision, readOnly: !decisionsEnabled }} />}
      </>
      : result.decision?.status === 'declined' ? <p role="status">You declined this time. Nothing was booked.</p>
      : result.quote ? <RespondToVisitTime key={result.quote.id} reference={result.reference}
        id={result.quote.id} start={result.quote.start} priceEstimate={result.quote} rehearsalRevision={result.revision} readOnly={!decisionsEnabled} />
      : <p role="status">Abe hasn’t proposed a time yet.</p>}
  </section>;
}
