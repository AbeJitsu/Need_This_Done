'use client';

import { useId, useRef, useState } from 'react';

type Outcome = 'simulated' | 'already_recorded' | 'unverified';
const outcomeMessage: Record<Outcome, string> = {
  simulated: 'Sample arrival email recorded. No real email was sent.',
  already_recorded: 'A test link is already recorded. No new email was queued.',
  unverified: 'Could not verify the simulated arrival email. Check the saved result before trying again.',
};

export default function OperationalGuestArrivalRehearsal({ reference }: { reference: string }) {
  const heading = useId();
  const attempted = useRef(false);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>();
  async function simulate() {
    if (attempted.current) return;
    attempted.current = true;
    setBusy(true);
    try {
      const response = await fetch('/api/visit-requests/owner/arrival-link/' + encodeURIComponent(reference) + '/simulate', {
        method: 'POST', credentials: 'same-origin', cache: 'no-store', referrerPolicy: 'no-referrer',
        redirect: 'error', signal: AbortSignal.timeout(25_000),
      });
      const body = response.status === 200 || response.status === 409 ? await response.json() : null;
      setOutcome(body?.delivery !== 'simulated_only' ? 'unverified'
        : response.status === 200 && body.outcome === 'simulated' ? 'simulated'
        : response.status === 409 && body.outcome === 'already_recorded' ? 'already_recorded' : 'unverified');
    } catch {
      setOutcome('unverified');
    } finally {
      setBusy(false);
    }
  }

  return <section aria-labelledby={heading} className="calmer-request-panel space-y-3">
    <h2 id={heading}>Guest arrival email rehearsal</h2>
    <p>Records one fictional email with a guest timer link. No real email is sent.</p>
    <button type="button" className="pf-button pf-button--green" disabled={busy || Boolean(outcome)}
      onClick={() => { void simulate(); }}>
      {busy ? 'Simulating…' : 'Simulate guest arrival email'}
    </button>
    {outcome && <p role={outcome === 'unverified' ? 'alert' : 'status'}>{outcomeMessage[outcome]}</p>}
  </section>;
}
