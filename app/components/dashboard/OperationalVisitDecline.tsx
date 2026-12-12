'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';

export default function OperationalVisitDecline({ reference, revision }: { reference: string; revision: number }) {
  const router = useRouter();
  const active = useRef(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<'declined' | 'check' | 'hold'>();
  async function decline() {
    if (!confirming || active.current || result) return;
    active.current = true;
    setBusy(true);
    try {
      const response = await fetch('/api/visit-requests/owner/decline/' + encodeURIComponent(reference), {
        method: 'POST', cache: 'no-store', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ revision, confirmDecline: true }),
      });
      const body = await response.json();
      if (!response.ok || body?.outcome !== 'declined' || body?.revision !== revision + 1
        || body?.delivery !== 'disabled' || body?.charge !== 'disabled') {
        setResult(response.status === 409 && body?.code === 'booking_hold_needs_review' ? 'hold' : 'check');
        return;
      }
      setResult('declined');
      router.refresh();
    } catch { setResult('check'); }
    finally { setBusy(false); active.current = false; }
  }

  return <section aria-label="Decline an unbooked request">
    {!result && (confirming ? <>
      <p>Decline this request? This closes its proposal without sending an email or collecting payment.</p>
      <button type="button" className="pf-button" disabled={busy} onClick={() => { void decline(); }}>Confirm decline</button>
      <button type="button" className="pf-button" disabled={busy} onClick={() => setConfirming(false)}>Keep request open</button>
    </> : <button type="button" className="pf-button" onClick={() => setConfirming(true)}>Decline request</button>)}
    {result && <p role={result === 'declined' ? 'status' : 'alert'}>{result === 'declined' ? 'Request declined. No email was sent and no payment was collected.'
      : result === 'hold' ? 'Review the existing card hold before declining. The original request hasn’t changed.'
        : 'Decline not verified. Refresh to check the current status before trying again.'}</p>}
    {result === 'check' && <button type="button" className="pf-button" onClick={() => window.location.reload()}>Refresh request</button>}
  </section>;
}
