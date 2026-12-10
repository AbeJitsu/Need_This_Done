'use client';

import { useRef, useState } from 'react';
import { visitReference } from '@/lib/visit-link';

type State = { step: 'idle' | 'checking' | 'sending' | 'accepted' | 'active' | 'review' }
  | { step: 'expired' | 'confirm'; expiresAt: string };

export default function OperationalInvitationRecovery({ reference, recipient }: { reference: string; recipient: string }) {
  const [state, setState] = useState<State>({ step: 'idle' });
  const busy = useRef(false);
  if (!visitReference.test(reference)) return null;
  async function request(confirm: boolean) {
    if (busy.current || (confirm && state.step !== 'confirm')) return;
    const headers: Record<string, string> = state.step === 'confirm' && confirm
      ? { 'If-Match': '"' + state.expiresAt + '"' } : { 'X-Visit-Invitation-Status': 'review' };
    busy.current = true;
    setState({ step: confirm ? 'sending' : 'checking' });
    try {
      const result = await fetch('/api/visit-requests/owner/access-invitation/' + encodeURIComponent(reference), {
        method: 'POST', credentials: 'same-origin', cache: 'no-store', referrerPolicy: 'no-referrer',
        signal: AbortSignal.timeout(25_000), headers,
      });
      const body = await result.json();
      if (!confirm && result.status === 409 && body?.invitation === 'expired' && body?.delivery === 'provider_accepted'
        && typeof body.expiresAt === 'string' && /^\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d{2}:\d{2})$/.test(body.expiresAt)
        && Number.isFinite(Date.parse(body.expiresAt))) {
        setState({ step: 'expired', expiresAt: body.expiresAt });
      } else if (!confirm && result.ok && body?.invitation === 'already_accepted' && body?.delivery === 'provider_accepted') {
        setState({ step: 'active' });
      } else if (confirm && result.ok && body?.delivery === 'provider_accepted'
        && ['accepted', 'already_accepted'].includes(body?.invitation)) {
        setState({ step: 'accepted' });
      } else {
        setState({ step: 'review' });
      }
    } catch {
      setState({ step: 'review' });
    } finally {
      busy.current = false;
    }
  }

  if (state.step === 'checking' || state.step === 'sending') return <p role="status">
    {state.step === 'checking' ? 'Checking the saved invitation…' : 'Checking replacement delivery…'}
  </p>;
  if (state.step === 'active') return <p role="status">The current link hasn’t expired. No replacement was sent.</p>;
  if (state.step === 'accepted') return <p role="status">Email provider accepted the replacement. Inbox delivery isn’t confirmed.</p>;
  if (state.step === 'review') return <p role="status">No replacement was confirmed. The invitation may still be active or need review. Refresh requests before checking again.</p>;
  if (state.step === 'expired') return <div className="space-y-2">
    <p>The earlier invitation expired. A replacement needs your confirmation.</p>
    <button type="button" className="pf-button" onClick={() => setState({ step: 'confirm', expiresAt: state.expiresAt })}>Review replacement</button>
  </div>;
  if (state.step === 'confirm') return <div className="space-y-2">
    <p className="break-words">Send a new account-link invitation to {recipient}?</p>
    <div className="pf-actions">
      <button type="button" className="pf-button pf-button--green" onClick={() => { void request(true); }}>Confirm replacement</button>
      <button type="button" className="pf-button" onClick={() => setState({ step: 'expired', expiresAt: state.expiresAt })}>Not now</button>
    </div>
  </div>;
  return <div className="space-y-2">
    <p>Invitation already prepared. Check its status before sending another.</p>
    <button type="button" className="pf-button" onClick={() => { void request(false); }}>Check invitation status</button>
  </div>;
}
