'use client';

import { useRef, useState, type FormEvent } from 'react';

type PendingInquiry = { reference: string; name: FormDataEntryValue | null; email: FormDataEntryValue | null; question: FormDataEntryValue | null };

export default function GeneralInquiryRehearsal({ operational = false }: { operational?: boolean }) {
  const submitting = useRef(false);
  const reference = useRef<string | null>(null);
  const pending = useRef<PendingInquiry | null>(null);
  const [busy, setBusy] = useState(false);
  const [locked, setLocked] = useState(false);
  const [outcome, setOutcome] = useState<'idle' | 'success' | 'error'>('idle');

  async function tryInquiry(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current || (operational && outcome === 'success')) return;
    const fields = new FormData(event.currentTarget);
    const details = { name: fields.get('name'), email: fields.get('email'), question: fields.get('question') };
    const previous = pending.current;
    const operationalPayload: PendingInquiry | null = operational
      ? previous ?? { ...details, reference: reference.current ??= crypto.randomUUID() } : null;
    submitting.current = true;
    setBusy(true);
    setOutcome('idle');
    try {
      const response = await fetch('/api/contact/inquiry', {
        method: 'POST', cache: 'no-store', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(operationalPayload ?? details),
      });
      if (!response.ok) {
        if (!previous && [400, 403, 413, 415, 429].includes(response.status)) {
          setOutcome('error');
          return;
        }
        throw new Error('Inquiry status unknown');
      }
      const result = await response.json();
      const verified = result.sent === false && result.booked === false && (operational
        ? result.outcome === 'inquiry_received' && result.reference === reference.current && result.saved === true
        : result.outcome === 'inquiry_simulated' && result.saved === false);
      if (!verified) throw new Error('Unexpected inquiry status');
      pending.current = null;
      setLocked(false);
      setOutcome('success');
    } catch {
      if (operationalPayload) {
        pending.current = operationalPayload;
        setLocked(true);
      }
      setOutcome('error');
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return <section className="pf-feature-section pf-wrap" aria-labelledby="inquiry-title">
    <h2 id="inquiry-title">{operational ? 'Ask a question' : 'Ask a question (fictional preview)'}</h2>
    <p id="inquiry-note">{operational ? 'Questions go to the business for review. This does not request or reserve a visit.'
      : 'Use fictional details and an email ending in .invalid. This does not save or send your message, or request a visit.'}</p>
    <form action="/api/contact/inquiry" method="post" className="calmer-request-form" aria-labelledby="inquiry-title"
      aria-describedby="inquiry-note" onSubmit={tryInquiry} onInput={() => { if (!locked) setOutcome('idle'); }}>
      <fieldset disabled={busy || locked || (operational && outcome === 'success')}>
        <legend>{operational ? 'General inquiry' : 'Fictional inquiry'}</legend>
        <label htmlFor="inquiry-name">Name</label>
        <input id="inquiry-name" name="name" maxLength={100} required />
        <label htmlFor="inquiry-email">{operational ? 'Email you check' : 'Fictional email'}</label>
        <input id="inquiry-email" name="email" type="email" maxLength={254} required />
        <label htmlFor="inquiry-question">Your question</label>
        <textarea id="inquiry-question" name="question" maxLength={1000} rows={4} required />
      </fieldset>
      {!(operational && outcome === 'success') && <button type="submit" className="pf-button pf-button--green" disabled={busy}>
        {busy ? 'Checking…' : locked ? 'Retry original question' : operational ? 'Submit question' : 'Try fictional inquiry'}
      </button>}
      {outcome === 'success' && <p role="status">{operational
        ? 'Question received. No visit was requested. Reference: ' + reference.current
        : 'Fictional inquiry checked. Nothing was saved, sent, or booked.'}</p>}
      {outcome === 'error' && <p role="alert">{operational
        ? locked ? 'Could not verify receipt. Retry the original inquiry before making changes.' : 'Check your details and try again.'
        : 'Could not verify the fictional inquiry. Check your details and try again.'}</p>}
    </form>
  </section>;
}
