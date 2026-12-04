'use client';

import { useId, useRef, useState } from 'react';
import { visitSandboxCheckoutUrl } from '@/lib/visit-sandbox-checkout-url';

export default function VisitSandboxCardSetup() {
  const heading = useId();
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState<string | null>(null);
  const [verified, setVerified] = useState(false);
  const [message, setMessage] = useState('');

  async function request(action: 'start' | 'verify') {
    if (pending.current || verified) return;
    pending.current = true;
    setBusy(true);
    setLink(null);
    setMessage('');
    try {
      const response = await fetch('/api/visit-billing/sandbox-setup?action=' + action, {
        method: 'POST', cache: 'no-store', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(25_000),
      });
      if (!response.ok) {
        setMessage(response.status === 429 ? 'Wait a moment before trying again.' : response.status === 409
          ? 'Setup is not confirmed. Finish Stripe test checkout first, or refresh if the visit changed.'
          : 'Test card setup is unavailable. Sign in again or try later.');
        return;
      }
      const result = await response.json();
      if (action === 'verify' && result?.setup === 'verified') {
        setVerified(true);
        return;
      }
      const next = action === 'start' ? visitSandboxCheckoutUrl(result?.checkoutUrl) : null;
      if (next) setLink(next);
      else setMessage('Test card setup was not confirmed. Please try again.');
    } catch { setMessage('Test card setup was not confirmed. Please try again.'); }
    finally { pending.current = false; setBusy(false); }
  }

  return (
    <section aria-labelledby={heading} className="my-4">
      <h3 id={heading}>Stripe card setup (sandbox only)</h3>
      <p>Use only Stripe test card details on Stripe’s page. No payment will be taken.</p>
      {verified ? <p role="status">Test card setup verified. No payment was made.</p> : (
        <>
          <p>After Stripe returns you to My Appointments, select Check test card setup to confirm it.</p>
          <div className="pf-actions">
            <button type="button" className="pf-button pf-button--green" disabled={busy} onClick={() => void request('start')}>Prepare test card setup</button>
            <button type="button" className="pf-button" disabled={busy} onClick={() => void request('verify')}>Check test card setup</button>
          </div>
          {link && <p role="status"><a className="pf-text-link" href={link} rel="noreferrer">Open Stripe test checkout</a></p>}
          {busy && <p role="status">Checking sandbox setup…</p>}
          {message && <p role="alert">{message}</p>}
        </>
      )}
    </section>
  );
}
