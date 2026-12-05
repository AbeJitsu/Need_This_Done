'use client';

import { useId, useRef, useState } from 'react';

const path = '/api/visit-requests/staging-rehearsal';
const referencePattern = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

type Feedback = { text: string; reference?: string; error?: boolean };

export default function VisitStagingRehearsal() {
  const heading = useId();
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);

  async function run(method: 'GET' | 'POST') {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setFeedback(null);
    try {
      const response = await fetch(path, {
        method, cache: 'no-store', credentials: 'same-origin',
        referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(25_000),
      });
      const receipt = await response.json();
      if (response.ok && receipt?.status === 'received' && receipt.requestOnly === true && receipt.testMode === true
        && typeof receipt.reference === 'string' && referencePattern.test(receipt.reference)) {
        const text = method === 'GET' ? 'Sample request found. No visit is booked.'
          : response.status === 201 ? 'Sample request saved. No visit is booked.' : 'Sample request was already saved. No duplicate created.';
        setFeedback({ text, reference: receipt.reference });
      } else if (method === 'GET' && response.status === 404 && receipt?.error === 'Rehearsal not found.') {
        setFeedback({ text: 'No saved sample request yet.' });
      } else {
        setFeedback({ text: 'The rehearsal could not be verified. Make sure you’re signed in as the owner and try again.', error: true });
      }
    } catch {
      setFeedback({ text: 'The rehearsal could not be verified. Try again.', error: true });
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby={heading} className="max-w-xl space-y-4 rounded-xl border border-gray-300 bg-white p-4 text-gray-900 sm:p-6">
      <h1 id={heading} className="text-2xl font-semibold">Request rehearsal</h1>
      <p>This preview uses one fictional request. It won’t book a visit, email anyone, or charge a card.</p>
      <p>Save the sample, reload the page, then check that the same reference comes back.</p>
      <div className="flex flex-col gap-3 sm:flex-row">
        <button type="button" className="min-h-11 rounded-lg bg-green-800 px-4 py-2 font-semibold text-white disabled:opacity-60" disabled={busy} onClick={() => void run('POST')}>Save sample request</button>
        <button type="button" className="min-h-11 rounded-lg border border-gray-600 px-4 py-2 font-semibold disabled:opacity-60" disabled={busy} onClick={() => void run('GET')}>Check saved request</button>
      </div>
      <div role="status" aria-live="polite">
        {busy ? 'Working…' : feedback && !feedback.error && <>
          <p>{feedback.text}</p>
          {feedback.reference && <p className="break-all">Reference: {feedback.reference}</p>}
        </>}
      </div>
      {feedback?.error && <p role="alert">{feedback.text}</p>}
    </section>
  );
}
