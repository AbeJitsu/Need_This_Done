'use client';

import { useState } from 'react';
import Link from 'next/link';
import { visitRequestSchedulePath } from '@/lib/visit-link';
import {
  previewVisitTip, suggestedVisitTipPercent, visitRatingLabels, visitRatings, visitTipChoice, visitTipOptionalMessage, visitTipRates, visitTipThankYou, type VisitRating, type VisitTipChoice,
} from '@/lib/visit-feedback';

const faces = { happy: '🙂', okay: '😐', unhappy: '🙁' };
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

const rehearsalFeedbackPath = '/api/visit-requests/existing-rehearsal/feedback';
export default function VisitFeedback({ reference, initialRating, initialTip, laborCents, rehearsalRevision }: {
  reference: string; initialRating: VisitRating | null; initialTip?: VisitTipChoice; laborCents: number; rehearsalRevision?: number;
}) {
  const [rating, setRating] = useState(initialRating);
  const [busy, setBusy] = useState(false);
  const [tip, setTip] = useState(initialTip);
  const [percent, setPercent] = useState<VisitTipChoice['percent']>(initialTip?.percent ?? suggestedVisitTipPercent(laborCents));
  const [savedRevision, setSavedRevision] = useState(0);
  const revision = rehearsalRevision === undefined ? undefined : Math.max(rehearsalRevision, savedRevision);
  const [message, setMessage] = useState('');

  async function respond(choice: VisitRating) {
    if (busy || rating) return;
    setBusy(true);
    setMessage('');
    try {
      const rehearsal = revision !== undefined;
      const response = await fetch(rehearsal ? rehearsalFeedbackPath : '/api/visit-requests/feedback', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(rehearsal ? { revision, rating: choice } : { reference, rating: choice }),
      });
      if (response.ok && (!rehearsal || (await response.json().catch(() => null))?.rating === choice)) {
        setRating(choice);
        if (revision !== undefined) setSavedRevision(revision + 1);
      }
      else setMessage('Could not save your feedback. Refresh to check, or try again.');
    } catch { setMessage('Could not save your feedback. Try again shortly.'); }
    finally { setBusy(false); }
  }

  async function saveTip() {
    if (revision === undefined || busy || tip) return;
    setBusy(true);
    setMessage('');
    try {
      const response = await fetch(rehearsalFeedbackPath, { method: 'POST', cache: 'no-store',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ revision, tipPercent: percent }) });
      const data = response.ok ? await response.json() : null;
      const saved = visitTipChoice.safeParse(data?.tip);
      if (data?.testMode !== true || !saved.success || saved.data.percent !== percent
        || saved.data.cents !== previewVisitTip(laborCents, percent) || !Number.isSafeInteger(data.revision)) {
        setMessage('Could not save your test tip. Refresh to check, or try again.');
        return;
      }
      setTip(saved.data);
      setSavedRevision(data.revision);
    } catch { setMessage('Could not save your test tip. Try again shortly.'); }
    finally { setBusy(false); }
  }

  return <div className="my-4 rounded border p-4">
    <h4>How was your visit?</h4>
    <p>Feedback is optional and shared privately with CALMER.</p>
    {rating ? <p role="status">Thanks for your feedback: {visitRatingLabels[rating]}.</p>
      : <div className="pf-actions" role="group" aria-label="Rate your visit">
        {visitRatings.map(choice => <button type="button" key={choice} disabled={busy}
          className="pf-button" onClick={() => { void respond(choice); }}>
          <span aria-hidden="true">{faces[choice]}</span> {visitRatingLabels[choice]}
        </button>)}
      </div>}
    {message && <p role="alert">{message}</p>}
    <details className="mt-4">
      <summary>{revision === undefined ? 'Optional tip preview (test only)' : 'Optional tip (test only)'}</summary>
      <p>{visitTipThankYou}</p>
      <p>{visitTipOptionalMessage}</p>
      <p>Tips are based on on-site time, not travel. No payment will be taken.</p>
      {tip ? <p role="status">{tip.percent === 0 ? 'No tip selected' : `Test tip saved: ${usd.format(tip.cents / 100)}`}. No payment was taken.</p>
      : <fieldset disabled={busy}>
        <legend>{revision === undefined ? 'Preview a tip amount' : 'Choose a test tip'}</legend>
        {visitTipRates.map(rate => <label key={rate} className="flex min-h-11 items-center gap-2">
          <input type="radio" name={'tip-preview-' + reference} checked={rate === percent} onChange={() => setPercent(rate)} />
          {rate === 0 ? 'No tip' : rate + '% (' + usd.format(previewVisitTip(laborCents, rate) / 100) + ')'}
        </label>)}
        {revision !== undefined && <button type="button" className="pf-button" onClick={() => { void saveTip(); }}>Save test tip choice</button>}
      </fieldset>}
    </details>
    <div className="mt-4 space-y-2 border-t pt-4">
      <p>Thanks for choosing CALMER. Want to plan your next visit?</p>
      <Link href={visitRequestSchedulePath} className="pf-button pf-button--green">Choose a date and time</Link>
      <p>Pick a preferred time. We’ll confirm it with you before it’s booked.</p>
    </div>
  </div>;
}
