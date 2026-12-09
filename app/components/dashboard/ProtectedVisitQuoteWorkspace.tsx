'use client';

import { useState, type FormEvent } from 'react';
import { useProtectedVisitReceipt } from '@/hooks/useProtectedVisitReceipt';
import ProtectedVisitNotificationPreview from '@/components/dashboard/ProtectedVisitNotificationPreview';
import ProtectedVisitWorkExtension from '@/components/public/ProtectedVisitWorkExtension';
import ProtectedVisitMeter from '@/components/public/ProtectedVisitMeter';
import { protectedVisitHistoryLabels } from '@/lib/protected-visit-history';
import { visitRatingLabels } from '@/lib/visit-feedback';
import type { VisitMeterAction } from '@/lib/visit-meter';
import VisitQuoteEstimate from '@/components/public/VisitQuoteEstimate';
import { buildSuggestedVisitEstimate } from '@/lib/visit-time-suggestion';
import QuotedTravelMinutesField from '@/components/dashboard/QuotedTravelMinutesField';
import { formatVisitStart, VISIT_BREAK_MINUTES } from '@/lib/visit-scheduling';
import { formatVisitPrice, visitEstimateSettings } from '@/lib/visit-pricing';

export default function ProtectedVisitQuoteWorkspace({ decisionsEnabled, workExtensionEnabled = false }: { decisionsEnabled: boolean; workExtensionEnabled?: boolean }) {
  const { result, notFound, delayed, reloadSaved, refresh } = useProtectedVisitReceipt(true);
  const [busy, setBusy] = useState(false);
  const [confirmDecline, setConfirmDecline] = useState(false);
  const [travelDraft, setTravelDraft] = useState('');
  const draftEstimate = result?.requestSummary && travelDraft.trim() !== ''
    ? buildSuggestedVisitEstimate(Number(travelDraft), result.requestSummary.estimatedMinutes) : null;
  const [savedRevision, setSavedRevision] = useState<number>();
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const disabled = busy || (result != null && savedRevision !== undefined && result.revision < savedRevision);

  async function save(action: 'review' | 'decline_request' | 'propose' | 'offer_replacement' | 'offer_terms', form?: HTMLFormElement, checkOnly = false) {
    if (!decisionsEnabled || disabled || !result) return;
    const closing = action === 'decline_request';
    if (closing && (!confirmDecline || (result.state !== 'received' && result.state !== 'under_review'))) return;
    const replacing = action === 'offer_replacement';
    const proposing = action === 'propose' || replacing;
    if ((replacing && result.requestChange?.pending !== 'reschedule') || (action === 'review' && result.state !== 'received') || (action === 'propose' && result.state !== 'under_review')
      || (action === 'offer_terms' && (result.decision?.status !== 'booked' || result.terms || result.requestChange?.pending))) return;
    const formData = form ? new FormData(form) : null;
    const travel = formData?.get('quotedTravel');
    if (proposing && (typeof travel !== 'string' || travel.trim() === '' || !Number.isSafeInteger(Number(travel)))) return;
    const work = formData?.get('workLimit');
    if (action === 'offer_terms' && (![travel, work].every(v => typeof v === 'string'
      && v.trim() !== '' && Number.isSafeInteger(Number(v))))) return;
    const details = proposing ? {
      date: formData?.get('date'), time: formData?.get('time'), quotedTravelMinutes: Number(travel), ...(checkOnly ? { checkOnly: true } : {}),
    } : action === 'offer_terms' ? { caps: { travel: Number(travel), work: Number(work) } } : {};
    setBusy(true);
    setError('');
    setStatus('');
    try {
      const response = await fetch('/api/visit-requests/existing-rehearsal/review', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, revision: result.revision, ...details }),
      });
      const body = await response.json().catch(() => null);
      if (checkOnly && response.ok && body?.testMode === true && body.checked === true && body.revision === result.revision) {
        setStatus('This time fits right now. Nothing was saved. Save the quote to offer it.');
      } else if (!checkOnly && response.ok && body?.testMode === true && body.state === (closing ? 'declined' : action === 'offer_terms' || replacing ? 'accepted' : 'under_review')
        && body.revision === result.revision + 1 && (action !== 'propose' || body.proposed === true) && (action !== 'offer_terms' || body.offered === true) && (!replacing || body.replacementOffered === true)) {
        setSavedRevision(body.revision);
        if (proposing) setTravelDraft('');
        if (closing) setConfirmDecline(false);
        setStatus(closing ? 'Request closed. No booking, charge or message.' : action === 'review' ? 'Reviewed. You can now propose a time.' : action === 'propose' ? 'Quote saved. No time was booked and no message was sent.'
          : replacing ? 'Replacement quote saved. The original time is still booked.' : 'Test limits saved. The customer still needs to agree.');
        refresh();
      } else if (response.status === 409 && body?.reason === 'slot_unavailable' && proposing) {
        const next = body.slot === 'overlap' ? 'That time overlaps a booked visit. Try a different time.'
          : body.slot === 'day_full' ? 'That day is at capacity. Choose another day.'
          : body.slot === 'drive_not_verified'
            ? `This test can’t verify the drive to the other visit plus the separate ${VISIT_BREAK_MINUTES}-minute break. Choose another day.`
            : 'That day isn’t available for this test quote. Choose another day.';
        setError(next + (replacing ? ' The original time is still booked.' : ' Nothing was booked.'));
      } else if (response.status === 409) {
        setError('This request changed. Check the updated status before trying again.');
        refresh();
      } else setError(response.status === 400 ? action === 'offer_terms' ? 'Each test limit must cover the matching estimate.'
          : 'Choose a daylight time at least 24 hours ahead and enter valid drive minutes.'
        : 'Could not save this test request. Try again shortly.');
    } catch { setError('Could not save this test request. Try again shortly.'); }
    finally { setBusy(false); }
  }

  async function resolveChange(resolution: 'keep_booking' | 'cancel_booking') {
    const kind = result?.requestChange?.pending;
    if (!decisionsEnabled || disabled || !result || !kind || (resolution === 'cancel_booking' && kind !== 'cancel')) return;
    setBusy(true);
    setError('');
    setStatus('');
    const cancel = resolution === 'cancel_booking';
    try {
      const response = await fetch('/api/visit-requests/existing-rehearsal/review', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'resolve_change', revision: result.revision, kind, resolution }),
      });
      const body = await response.json().catch(() => null);
      if (response.ok && body?.testMode === true && body.revision === result.revision + 1
        && body.state === (cancel ? 'canceled' : 'accepted') && body.resolved === (cancel ? 'canceled' : 'kept')) {
        setSavedRevision(body.revision);
        setStatus(cancel ? 'Cancellation approved. No payment or message was sent.' : 'Kept the original time.');
        refresh();
      } else if (response.status === 409) {
        setError('The change request is no longer current. Check the updated status.');
        refresh();
      } else setError('Could not verify the change. Check the visit status before trying again.');
    } catch { setError('Could not verify the change. Check the visit status before trying again.'); }
    finally { setBusy(false); }
  }

  async function runMeter(step: VisitMeterAction) {
    if (!result?.meter?.operator || !decisionsEnabled || disabled) return;
    setBusy(true);
    setError('');
    setStatus('');
    try {
      const response = await fetch('/api/visit-requests/existing-rehearsal/meter', { method: 'POST',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ step, revision: result.revision, ...(step === 'checkout' ? { confirmCheckout: true } : {}) }) });
      const body = await response.json().catch(() => null);
      if (response.ok && body?.testMode === true && body.revision === result.revision + 1) {
        setSavedRevision(body.revision);
        refresh();
      } else if (response.status === 409) {
        setError('The timer changed or that step is not available.');
        refresh();
      } else setError('Could not save the timer action.');
    } catch { setError('Could not save the timer action.'); }
    finally { setBusy(false); }
  }

  function propose(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const checkOnly = submitter?.getAttribute('value') === 'check-time';
    void save(result?.requestChange?.pending === 'reschedule' ? 'offer_replacement' : 'propose', event.currentTarget, checkOnly);
  }

  function offerTerms(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void save('offer_terms', event.currentTarget);
  }

  return <main id="main-content" className="pf-wrap pf-feature-section">
    <h1>Private visit rehearsal</h1>
    <p>This is one fictional request. No payments or messages will be sent.</p>
    {delayed && <p role="status">Showing the last saved visit. Reconnecting…</p>}
    {result === undefined ? <p role="status">Loading the test request…</p>
      : !result ? notFound ? <p role="status">Waiting for the customer’s fictional test request.</p>
        : <p role="alert">Could not read the test request. Try refreshing.</p>
      : <>
        {result.requestSummary && <dl>
          <dt>Fictional request</dt><dd>{result.requestSummary.goal}</dd>
          <dt>Estimated work time</dt><dd>{result.requestSummary.estimatedMinutes} min</dd>
        </dl>}
        {result.state === 'declined' ? <p role="status">Request closed without booking.</p>
          : result.state === 'canceled' ? <p role="status">Test visit canceled. The time was released.</p>
          : result.decision?.status === 'booked' ? <p>Booked (test): {formatVisitStart(result.decision.start)}.</p>
          : result.decision?.status === 'declined' ? <p>The customer declined. Nothing was booked. You can propose another time.</p>
          : result.quote ? <p>Pending: {formatVisitStart(result.quote.start)}.
            {' '}Travel {formatVisitPrice(result.quote.travelCents)} ({result.quote.travelMinutes} min).
            {' '}Work {formatVisitPrice(result.quote.workCents)} ({result.quote.workMinutes} min).</p>
          : <p>{result.state === 'received' ? 'Ready to review.' : 'No active time proposal.'}</p>}
        {result.meter && <ProtectedVisitMeter key={result.revision} meter={result.meter} disabled={disabled}
          onStep={decisionsEnabled ? step => { void runMeter(step); } : undefined}>
          {result.meter.rating && <p>Private customer rating: {visitRatingLabels[result.meter.rating]}.</p>}
          {result.meter.tip && <p>Test tip: {formatVisitPrice(result.meter.tip.cents)}. No payment was taken.</p>}
        </ProtectedVisitMeter>}
        {workExtensionEnabled && decisionsEnabled && result.decision?.status === 'booked'
          && result.meter?.operator?.stage === 'with_customer' && !result.meter.operator.paused
          && !result.meter.runningEstimate?.onSiteAtLimit && result.terms?.recorded && !result.requestChange?.pending
          && <ProtectedVisitWorkExtension role="owner" revision={result.revision} capMinutes={result.terms.capMinutes.work}
            disabled={disabled} onSaved={reloadSaved} />}
        {result.requestChange?.pending && <>
          <p role="status">{result.requestChange.pending === 'cancel' ? 'Cancellation' : 'Reschedule'} requested (test). The original time is still booked.</p>
          {decisionsEnabled && <div className="pf-actions">
            <button type="button" className="pf-button" disabled={disabled}
              onClick={() => { void resolveChange('keep_booking'); }}>Keep original time</button>
            {result.requestChange.pending === 'cancel' && <button type="button" className="pf-button" disabled={disabled}
              onClick={() => { void resolveChange('cancel_booking'); }}>Approve cancellation (test)</button>}
          </div>}
        </>}
        {result.replacementQuote && <section aria-label="Pending replacement">
          <p>Replacement offered: {formatVisitStart(result.replacementQuote.start)}. Waiting for the customer.</p>
          <VisitQuoteEstimate estimate={result.replacementQuote} />
        </section>}
        {result.terms && <p>{result.terms.cardReady ? 'Test card ready. No payment was taken.'
          : result.terms.recorded ? result.meter ? 'The customer agreed to the test limits.'
            : 'The customer agreed to the test limits. Waiting for them to mark the test card ready.'
            : 'Waiting for the customer to agree to the test limits.'}</p>}
        {decisionsEnabled && (result.state === 'received' || result.state === 'under_review')
          && <div className="my-4" aria-label="Close without booking">
            {!confirmDecline ? <button type="button" className="pf-button" disabled={disabled}
              onClick={() => setConfirmDecline(true)}>Close request without booking</button>
              : <div className="pf-actions">
                <p>Close this request? An outstanding quote will no longer be bookable.</p>
                <button type="button" className="pf-button" disabled={disabled} onClick={() => setConfirmDecline(false)}>Keep request open</button>
                <button type="button" className="pf-button" disabled={disabled}
                  onClick={() => { void save('decline_request'); }}>Confirm close request</button>
              </div>}
          </div>}
        {!decisionsEnabled ? <p>Changes are disabled for this test.</p>
          : result.state === 'received' ? <button type="button" className="pf-button pf-button--green"
            onClick={() => { void save('review'); }} disabled={disabled}>Review request</button>
          : result.state === 'under_review' || result.requestChange?.pending === 'reschedule' ? <form onSubmit={propose} onChange={() => { setError(''); setStatus(''); }} className="my-4">
            <fieldset disabled={disabled} className="min-w-0 space-y-3">
              <legend>{result.requestChange?.pending === 'reschedule' ? 'Propose a replacement time' : 'Propose a time'}</legend>
              <p>Use Eastern time and choose a daylight slot at least 24 hours ahead.</p>
              <label className="block">Visit date<input name="date" type="date" required className="block min-h-11 w-full rounded border p-2" /></label>
              <label className="block">Start time (Eastern)<input name="time" type="time" required className="block min-h-11 w-full rounded border p-2" /></label>
              <QuotedTravelMinutesField required value={travelDraft} onValueChange={setTravelDraft} />
              {draftEstimate && <section aria-label="Draft visit estimate">
                <VisitQuoteEstimate estimate={draftEstimate} />
                <p>The {VISIT_BREAK_MINUTES}-minute break between visits isn’t charged.</p>
              </section>}
              <div className="pf-actions">
                <button type="submit" className="pf-button pf-button--green">{result.requestChange?.pending === 'reschedule' ? 'Save replacement quote' : 'Save test quote'}</button>
                <button type="submit" value="check-time" className="pf-button">Check time without saving</button>
              </div>
            </fieldset>
          </form> : result.decision?.status === 'booked' && !result.terms && !result.requestChange?.pending ? <form onSubmit={offerTerms} className="my-4">
            <fieldset disabled={disabled} className="min-w-0 space-y-3">
              <legend>Set separate test limits</legend>
              <p>Set a maximum for each. The booked time and price estimate stay the same.</p>
              <label className="block">Maximum travel minutes<input name="quotedTravel" type="number" min={0}
                max={visitEstimateSettings.maxTravelMinutes} step={1} inputMode="numeric" required
                className="block min-h-11 w-full rounded border p-2" /></label>
              <label className="block">Maximum work minutes<input name="workLimit" type="number" min={1}
                max={visitEstimateSettings.maxWorkMinutes} step={1} inputMode="numeric" required
                className="block min-h-11 w-full rounded border p-2" /></label>
              <button type="submit" className="pf-button pf-button--green">Save test limits</button>
            </fieldset>
          </form> : null}
      </>}
    {!!result?.history?.length && <details className="my-4">
      <summary>Saved visit history</summary>
      <ol>{result.history.map(({ kind, at }, index) => <li key={kind + at + index}>
        {protectedVisitHistoryLabels[kind]} · <time dateTime={at}>{formatVisitStart(at)}</time>
      </li>)}</ol>
    </details>}
    {result && <ProtectedVisitNotificationPreview key={result.revision} revision={result.revision} />}
    {result !== undefined && <button type="button" className="pf-button" disabled={busy} onClick={() => {
      setConfirmDecline(false); setStatus(''); setError(''); refresh();
    }}>{result ? 'Check for a reply' : 'Refresh test request'}</button>}
    {status && <p role="status">{status}</p>}
    {error && <p role="alert">{error}</p>}
  </main>;
}
