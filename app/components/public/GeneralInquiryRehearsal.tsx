'use client';

import { useRef, useState, type FormEvent } from 'react';

export default function GeneralInquiryRehearsal() {
  const submitting = useRef(false);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<'idle' | 'success' | 'error'>('idle');

  async function tryInquiry(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    const fields = new FormData(event.currentTarget);
    submitting.current = true;
    setBusy(true);
    setOutcome('idle');
    try {
      const response = await fetch('/api/contact/inquiry', {
        method: 'POST', cache: 'no-store', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: fields.get('name'), email: fields.get('email'), question: fields.get('question') }),
      });
      if (!response.ok) throw new Error('Preview unavailable');
      const result = await response.json();
      setOutcome(result.outcome === 'inquiry_simulated' && result.saved === false
        && result.sent === false && result.booked === false ? 'success' : 'error');
    } catch {
      setOutcome('error');
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return <section className="pf-feature-section pf-wrap" aria-labelledby="inquiry-title">
    <h2 id="inquiry-title">Ask a question (fictional preview)</h2>
    <p id="inquiry-note">Use fictional details and an email ending in .invalid. This does not save or send your message, or request a visit.</p>
    <form action="/api/contact/inquiry" method="post" className="calmer-request-form" aria-labelledby="inquiry-title" aria-describedby="inquiry-note" onSubmit={tryInquiry} onInput={() => setOutcome("idle")}>
      <fieldset disabled={busy}>
        <legend>Fictional inquiry</legend>
        <label htmlFor="inquiry-name">Name</label>
        <input id="inquiry-name" name="name" maxLength={100} required />
        <label htmlFor="inquiry-email">Fictional email</label>
        <input id="inquiry-email" name="email" type="email" maxLength={254} required />
        <label htmlFor="inquiry-question">Your question</label>
        <textarea id="inquiry-question" name="question" maxLength={1000} rows={4} required />
      </fieldset>
      <button type="submit" className="pf-button pf-button--green" disabled={busy}>{busy ? 'Checking…' : 'Try fictional inquiry'}</button>
      {outcome === 'success' && <p role="status">Fictional inquiry checked. Nothing was saved, sent, or booked.</p>}
      {outcome === 'error' && <p role="alert">Could not verify the fictional inquiry. Check your details and try again.</p>}
    </form>
  </section>;
}
