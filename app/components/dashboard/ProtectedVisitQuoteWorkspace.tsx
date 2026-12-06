'use client';

import { useState, type FormEvent } from 'react';
import { useProtectedVisitReceipt } from '@/hooks/useProtectedVisitReceipt';
import QuotedTravelMinutesField from '@/components/dashboard/QuotedTravelMinutesField';
import { formatVisitStart } from '@/lib/visit-scheduling';
import { formatVisitPrice } from '@/lib/visit-pricing';

export default function ProtectedVisitQuoteWorkspace({ decisionsEnabled }: { decisionsEnabled: boolean }) {
  const { result, refresh } = useProtectedVisitReceipt();
  const [busy, setBusy] = useState(false);
  const [savedRevision, setSavedRevision] = useState<number>();
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const disabled = busy || (result != null && savedRevision !== undefined && result.revision < savedRevision);

  async function save(action: 'review' | 'propose', form?: HTMLFormElement) {
    if (!decisionsEnabled || disabled || !result) return;
    if ((action === 'review' && result.state !== 'received') || (action === 'propose' && result.state !== 'under_review')) return;
    const formData = form ? new FormData(form) : null;
    const travel = formData?.get('quotedTravel');
    if (action === 'propose' && (typeof travel !== 'string' || travel.trim() === '' || !Number.isSafeInteger(Number(travel)))) return;
    const details = action === 'propose' ? {
      date: formData?.get('date'), time: formData?.get('time'), quotedTravelMinutes: Number(travel),
    } : {};
    setBusy(true);
    setError('');
    setStatus('');
    try {
      const response = await fetch('/api/visit-requests/existing-rehearsal/review', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, revision: result.revision, ...details }),
      });
      const body = await response.json().catch(() => null);
      if (response.ok && body?.testMode === true && body.state === 'under_review'
        && body.revision === result.revision + 1 && (action !== 'propose' || body.proposed === true)) {
        setSavedRevision(body.revision);
        setStatus(action === 'review' ? 'Reviewed. You can now propose a time.' : 'Quote saved. No time was booked and no message was sent.');
        refresh();
      } else if (response.status === 409) {
        setError('This request changed. Check the updated status before trying again.');
        refresh();
      } else setError(response.status === 400 ? 'Choose a daylight time at least 24 hours ahead and enter valid drive minutes.'
        : 'Could not save this test request. Try again shortly.');
    } catch { setError('Could not save this test request. Try again shortly.'); }
    finally { setBusy(false); }
  }

  function propose(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void save('propose', event.currentTarget);
  }

  return <main id="main-content" className="pf-wrap pf-feature-section">
    <h1>Private visit rehearsal</h1>
    <p>This is one fictional request. No payments or messages will be sent.</p>
    {result === undefined ? <p role="status">Loading the test request…</p>
      : !result ? <p role="alert">The test request is unavailable. Refresh to try again.</p>
      : <>
        {result.decision?.status === 'booked' ? <p>Booked (test): {formatVisitStart(result.decision.start)}.</p>
          : result.decision?.status === 'declined' ? <p>The customer declined. Nothing was booked. You can propose another time.</p>
          : result.quote ? <p>Pending: {formatVisitStart(result.quote.start)}.
            {' '}Travel {formatVisitPrice(result.quote.travelCents)} ({result.quote.travelMinutes} min).
            {' '}Work {formatVisitPrice(result.quote.workCents)} ({result.quote.workMinutes} min).</p>
          : <p>{result.state === 'received' ? 'Ready to review.' : 'No active time proposal.'}</p>}
        {!decisionsEnabled ? <p>Changes are disabled for this test.</p>
          : result.state === 'received' ? <button type="button" className="pf-button pf-button--green"
            onClick={() => { void save('review'); }} disabled={disabled}>Review request</button>
          : result.state === 'under_review' ? <form onSubmit={propose} className="my-4">
            <fieldset disabled={disabled} className="min-w-0 space-y-3">
              <legend>Propose a time</legend>
              <p>Use Eastern time and choose a daylight slot at least 24 hours ahead.</p>
              <label className="block">Visit date<input name="date" type="date" required className="block min-h-11 w-full rounded border p-2" /></label>
              <label className="block">Start time (Eastern)<input name="time" type="time" required className="block min-h-11 w-full rounded border p-2" /></label>
              <QuotedTravelMinutesField required />
              <button type="submit" className="pf-button pf-button--green">Save test quote</button>
            </fieldset>
          </form> : null}
      </>}
    {result && <button type="button" className="pf-button" disabled={busy} onClick={() => {
      setStatus(''); setError(''); refresh();
    }}>Check for a reply</button>}
    {status && <p role="status">{status}</p>}
    {error && <p role="alert">{error}</p>}
  </main>;
}
