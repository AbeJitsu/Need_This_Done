'use client';

import { useRef, useState } from 'react';
import { visitReference } from '@/lib/visit-link';

type AccountLink = 'linked' | 'review' | 'ready' | 'unavailable';

export default function OperationalInvitationControl({ reference, replyEmail, accountLink }: {
  reference: string; replyEmail: string; accountLink?: AccountLink;
}) {
  const [state, setState] = useState<'idle' | 'confirm' | 'sending' | 'accepted' | 'review'>('idle');
  const sending = useRef(false);
  async function send() {
    if (state !== 'confirm' || sending.current || accountLink !== 'ready' || !visitReference.test(reference)) return;
    sending.current = true;
    setState('sending');
    try {
      const result = await fetch('/api/visit-requests/owner/access-invitation/' + encodeURIComponent(reference), {
        method: 'POST', cache: 'no-store', credentials: 'same-origin', referrerPolicy: 'no-referrer',
        signal: AbortSignal.timeout(25_000),
      });
      const body = await result.json();
      setState(result.ok && body?.delivery === 'provider_accepted'
        && ['accepted', 'already_accepted'].includes(body?.invitation) ? 'accepted' : 'review');
    } catch {
      setState('review');
    } finally {
      sending.current = false;
    }
  }
  if (accountLink === 'linked') return <p>Customer account linked.</p>;
  if (accountLink === 'review') return <p>Invitation already prepared. Review its delivery before sending another.</p>;
  if (accountLink !== 'ready' || !visitReference.test(reference)) return null;
  if (state === 'accepted') return <p role="status">Email provider accepted the invitation. Inbox delivery isn’t confirmed.</p>;
  if (state === 'review') return <p role="alert">Could not confirm the invitation. Refresh requests to check its state before trying again.</p>;
  if (state === 'sending') return <p role="status">Checking invitation delivery…</p>;
  if (state === 'confirm') return <div className="space-y-2">
    <p className="break-words">Send the account-link invitation to {replyEmail}?</p>
    <div className="pf-actions">
      <button type="button" className="pf-button pf-button--green" onClick={() => { void send(); }}>Confirm send</button>
      <button type="button" className="pf-button" onClick={() => setState('idle')}>Not now</button>
    </div>
  </div>;
  return <button type="button" className="pf-button" onClick={() => setState('confirm')}>Send account invitation</button>;
}
