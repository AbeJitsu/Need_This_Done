'use client';

import { useState } from 'react';
import RequestVisitChange from '@/components/public/RequestVisitChange';
import VisitFeedback from '@/components/public/VisitFeedback';
import ProtectedVisitPayment from '@/components/public/ProtectedVisitPayment';
import ProtectedVisitWorkExtension from '@/components/public/ProtectedVisitWorkExtension';
import ProtectedVisitMeter from '@/components/public/ProtectedVisitMeter';
import VisitBillingConsent from '@/components/public/VisitBillingConsent';
import { visitMeteredRates } from '@/lib/visit-pricing';
import RespondToVisitTime from '@/components/public/RespondToVisitTime';
import { protectedVisitHistoryLabels } from '@/lib/protected-visit-history';
import { formatVisitStart } from '@/lib/visit-scheduling';
import { useProtectedVisitReceipt } from '@/hooks/useProtectedVisitReceipt';

export default function ProtectedVisitQuote({ decisionsEnabled, workExtensionEnabled = false }: { decisionsEnabled: boolean; workExtensionEnabled?: boolean }) {
  const { result, notFound, delayed, reloadSaved, refresh } = useProtectedVisitReceipt(true);
  const [pending, setPending] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  async function submitFictionalRequest() {
    setPending(true);
    setSaveFailed(false);
    try {
      const response = await fetch('/api/visit-requests/existing-rehearsal/intake', { method: 'POST', cache: 'no-store' });
      const data = response.ok ? await response.json() : null;
      if (data?.testMode !== true) throw new Error('Fictional request was not verified.');
      setSubmitted(true);
      refresh();
    } catch {
      setSaveFailed(true);
    } finally {
      setPending(false);
    }
  }

  return <section aria-label="Private visit rehearsal">
    <p>Private test only. No payment will be collected.</p>
    {delayed && <p role="status">Showing your last saved update. Reconnecting…</p>}
    {result === undefined ? <p role="status">Loading your test appointment…</p>
      : !result ? <>
        {notFound && decisionsEnabled && !submitted ? <>
          <p>No test appointment is available. Start with a fictional request.</p>
          <button type="button" className="pf-button" disabled={pending}
            onClick={submitFictionalRequest}>{pending ? 'Submitting test request…' : 'Submit fictional test request'}</button>
          {saveFailed && <p role="alert">Could not verify the test request. Try again or refresh.</p>}
        </> : <p role="alert">Your test appointment is unavailable.</p>}
        <button type="button" className="pf-button" disabled={pending}
          onClick={() => { setSaveFailed(false); refresh(); }}>Refresh test appointment</button>
      </>
      : result.state === 'declined' ? <p role="status">We couldn’t confirm this request. No visit was booked and no payment was taken.</p>
      : result.state === 'canceled' ? <p role="status">Test visit canceled. No payment was collected.</p>
      : result.decision?.status === 'booked' ? <>
        <p role="status">Booked (test): {formatVisitStart(result.decision.start)}.</p>
        {result.meter && <ProtectedVisitMeter meter={result.meter}>
          {result.meter.status === 'visit_ended' && result.meter.checkout && decisionsEnabled
            && <VisitFeedback key={result.revision} reference={result.reference} initialRating={result.meter.rating ?? null} initialTip={result.meter.tip}
              laborCents={result.meter.checkout.onSiteCents} rehearsalRevision={result.revision} />}
        </ProtectedVisitMeter>}
        {workExtensionEnabled && result.meter?.status === 'with_customer' && !result.requestChange?.pending
          && <ProtectedVisitWorkExtension role="customer" revision={result.revision}
            disabled={!decisionsEnabled} onSaved={reloadSaved} />}
        {result.customerPayment && <ProtectedVisitPayment status={result.customerPayment} />}
        {!!result.customerHistory?.length && <details className="my-4">
          <summary>Saved appointment history (test)</summary>
          <ol className="list-decimal pl-6">
            {result.customerHistory.map(({ kind, at }, index) => <li key={kind + at + index}>
              {kind === 'checkout' ? 'Visit finished' : protectedVisitHistoryLabels[kind]} · <time dateTime={at}>{formatVisitStart(at)}</time>
            </li>)}
          </ol>
        </details>}
        {result.requestChange && <RequestVisitChange reference={result.reference} scheduledStart={result.decision.start}
          initialPending={result.requestChange.pending} rehearsal={{ revision: result.revision, readOnly: !decisionsEnabled, onPending: reloadSaved }} />}
        {result.replacementQuote && <RespondToVisitTime key={result.replacementQuote.id} reference={result.reference}
          id={result.replacementQuote.id} start={result.replacementQuote.start} priceEstimate={result.replacementQuote}
          rehearsalRevision={result.revision} replacement readOnly={!decisionsEnabled} onSaved={refresh} />}
        {!result.terms && !result.requestChange?.pending && !result.meter?.checkout && <p>Waiting for Abe to send the test limits.</p>}
        {result.terms && !result.meter?.checkout && <VisitBillingConsent key={result.terms.approvalRevision} reference={result.reference}
          approvalRevision={result.terms.approvalRevision} recorded={result.terms.recorded}
          meteredOffer={{ rates: visitMeteredRates, estimateMinutes: result.terms.estimateMinutes, capMinutes: result.terms.capMinutes }}
          rehearsal={{ revision: result.revision, readOnly: !decisionsEnabled, cardReady: result.terms.cardReady, onRecorded: reloadSaved }} />}
      </>
      : result.decision?.status === 'declined' ? <p role="status">You declined this time. Nothing was booked.</p>
      : result.quote ? <RespondToVisitTime key={result.quote.id} reference={result.reference}
        id={result.quote.id} start={result.quote.start} priceEstimate={result.quote} rehearsalRevision={result.revision} readOnly={!decisionsEnabled} />
      : <p role="status">{result.state === 'received' ? 'Test request received. Abe hasn’t proposed a time yet.' : 'Abe hasn’t proposed a time yet.'}</p>}
    {result && result.state !== 'canceled' && result.state !== 'declined' && <button type="button" className="pf-button" onClick={refresh}>
      {result.meter?.checkout ? 'Refresh saved test summary'
        : result.decision?.status === 'booked' ? 'Refresh visit status' : 'Check for a reply'}
    </button>}
  </section>;
}
