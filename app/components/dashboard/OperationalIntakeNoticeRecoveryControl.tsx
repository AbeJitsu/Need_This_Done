'use client';

import { useRef, useState } from 'react';
import { visitReference } from '@/lib/visit-link';

export default function OperationalIntakeNoticeRecoveryControl({ reference, audience }: {
  reference: string; audience: 'owner' | 'customer';
}) {
  const [state, setState] = useState<'idle' | 'confirm' | 'sending' | 'accepted' | 'review'>('idle');
  const sending = useRef(false);
  const label = audience === 'owner' ? 'owner alert' : 'customer confirmation';
  if (!visitReference.test(reference)) return null;

  async function send() {
    if (sending.current || state !== 'confirm') return;
    sending.current = true;
    setState('sending');
    try {
      const response = await fetch('/api/visit-requests/owner/intake-notice/' + encodeURIComponent(reference) + '/' + audience, {
        method: 'POST', credentials: 'same-origin', cache: 'no-store', referrerPolicy: 'no-referrer',
        headers: { 'If-Match': '"first-send"' }, signal: AbortSignal.timeout(25_000),
      });
      const result = await response.json();
      setState(response.ok && (result?.outcome === 'provider_accepted' || result?.outcome === 'already_accepted')
        ? 'accepted' : 'review');
    } catch {
      setState('review');
    } finally {
      sending.current = false;
    }
  }

  if (state === 'accepted') return <p role="status">The email provider accepted the {label}. Inbox delivery isn’t confirmed.</p>;
  if (state === 'review') return <p role="alert">Couldn’t confirm a first send. Refresh the visit to review its saved email status before trying again.</p>;
  if (state === 'sending') return <p role="status">Checking the first send…</p>;
  if (state === 'confirm') return <div className="space-y-2">
    <p>Send the {label} to the saved address? If it may have sent already, nothing is sent again.</p>
    <div className="pf-actions">
      <button type="button" className="pf-button pf-button--green" onClick={() => { void send(); }}>Confirm first send</button>
      <button type="button" className="pf-button" onClick={() => setState('idle')}>Not now</button>
    </div>
  </div>;
  return <button type="button" className="pf-button" onClick={() => setState('confirm')}>Review missed {label}</button>;
}
