'use client';

import { useState } from 'react';
import {
  previewVisitTip, visitRatingLabels, visitRatings, visitTipRates, type VisitRating,
} from '@/lib/visit-feedback';

const faces = { happy: '🙂', okay: '😐', unhappy: '🙁' };
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

export default function VisitFeedback({ reference, initialRating, laborCents, rehearsalRevision }: {
  reference: string; initialRating: VisitRating | null; laborCents: number; rehearsalRevision?: number;
}) {
  const [rating, setRating] = useState(initialRating);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  async function respond(choice: VisitRating) {
    if (busy || rating) return;
    setBusy(true);
    setMessage('');
    try {
      const rehearsal = rehearsalRevision !== undefined;
      const response = await fetch(rehearsal ? '/api/visit-requests/existing-rehearsal/feedback' : '/api/visit-requests/feedback', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(rehearsal ? { revision: rehearsalRevision, rating: choice } : { reference, rating: choice }),
      });
      if (response.ok && (!rehearsal || (await response.json().catch(() => null))?.rating === choice)) setRating(choice);
      else setMessage('Could not save your feedback. Refresh to check, or try again.');
    } catch { setMessage('Could not save your feedback. Try again shortly.'); }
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
      <summary>Optional tip preview (test only)</summary>
      <p>Tips are never required, but always appreciated.</p>
      <p>Tips are based on labor only. This preview does not take a payment.</p>
      <fieldset>
        <legend>Preview a tip amount</legend>
        {visitTipRates.map(percent => <label key={percent} className="flex min-h-11 items-center gap-2">
          <input type="radio" name={'tip-preview-' + reference} defaultChecked={percent === 0} />
          {percent === 0 ? 'No tip' : percent + '% (' + usd.format(previewVisitTip(laborCents, percent) / 100) + ')'}
        </label>)}
      </fieldset>
    </details>
  </div>;
}
