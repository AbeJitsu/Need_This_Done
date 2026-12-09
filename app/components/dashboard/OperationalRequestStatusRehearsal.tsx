'use client';

import { useId, useRef, useState, type FormEvent } from 'react';

const fixtureReference = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

export default function OperationalRequestStatusRehearsal() {
  const heading = useId();
  const pending = useRef(false);
  const [kind, setKind] = useState<'status' | 'invitation'>('status');
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ text: string; error?: boolean }>();

  async function simulate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const id = reference.trim();
    if (pending.current || !fixtureReference.test(id)) return;
    pending.current = true;
    setBusy(true);
    setResult(undefined);
    try {
      const invitation = kind === 'invitation';
      const path = invitation ? 'access-invitation' : 'request-status';
      const response = await fetch('/api/visit-requests/owner/' + path + '/' + encodeURIComponent(id) + '/simulate', {
        method: 'POST', credentials: 'same-origin', cache: 'no-store', referrerPolicy: 'no-referrer',
        signal: AbortSignal.timeout(25_000),
      });
      const body = await response.json();
      if (response.ok && body?.delivery === 'simulated_only' && body.outcome === 'simulated') {
        setResult({ text: invitation ? 'Sample invitation recorded. No real email was sent.' : 'Sample status email recorded. No real email was sent.' });
      } else if (response.ok && body?.delivery === 'simulated_only' && body.outcome === 'already_simulated') {
        setResult({ text: 'Sample status email already recorded. Nothing was resent.' });
      } else {
        setResult({ error: true, text: 'Could not verify the simulated email. Review the saved result before trying again.' });
      }
    } catch {
      setResult({ error: true, text: 'Could not verify the simulated email. Review the saved result before trying again.' });
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return <section aria-labelledby={heading} className="calmer-request-panel space-y-3">
    <h2 id={heading}>Sample customer emails</h2>
    <p>Use a saved fictional online request reference. This rehearsal cannot send a real email.</p>
    <form className="grid gap-3" onSubmit={simulate}>
      <label className="grid gap-1">Email to rehearse
        <select value={kind} disabled={busy} className="min-h-11 rounded border p-2" onChange={event => {
          setKind(event.target.value === 'invitation' ? 'invitation' : 'status');
          setResult(undefined);
        }}>
          <option value="status">Request status</option>
          <option value="invitation">Account invitation</option>
        </select>
      </label>
      <label className="grid gap-1">Sample request reference
        <input value={reference} onChange={event => { setReference(event.target.value); setResult(undefined); }}
          disabled={busy} required maxLength={36} autoComplete="off" className="min-h-11 rounded border p-2" />
      </label>
      <button type="submit" className="pf-button pf-button--green" disabled={busy || !fixtureReference.test(reference.trim())}>
        {busy ? 'Checking…' : kind === 'invitation' ? 'Simulate invitation email' : 'Simulate status email'}
      </button>
    </form>
    {result && <p role={result.error ? 'alert' : 'status'}>{result.text}</p>}
  </section>;
}
