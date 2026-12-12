'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';

export default function OperationalGuestLinkRevocation({ reference, snapshot }: { reference: string; snapshot: string }) {
  const router = useRouter();
  const active = useRef(false);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [finished, setFinished] = useState<'revoked' | 'check'>();
  async function revoke() {
    if (active.current || !ready || finished) return;
    active.current = true;
    setBusy(true);
    try {
      const response = await fetch('/api/visit-requests/owner/guest-links/' + encodeURIComponent(reference) + '/revoke', {
        method: 'POST', cache: 'no-store', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ snapshot, confirmRevocation: true }),
      });
      const result: unknown = await response.json();
      if (!response.ok || !result || typeof result !== 'object' || !('outcome' in result) || result.outcome !== 'revoked') throw Error();
      setFinished('revoked');
      router.refresh();
    } catch { setFinished('check'); }
    finally { active.current = false; setBusy(false); }
  }

  return <section aria-label="Guest status and arrival links" className="calmer-request-panel">
    <h2>Guest links</h2>
    <p>These links let someone see limited status without signing in. Turning them off does not cancel the appointment or change account access.</p>
    {!finished && (ready ? <>
      <button type="button" className="pf-button" disabled={busy} onClick={() => { void revoke(); }}>Confirm turning off guest links</button>
      <button type="button" className="pf-button" disabled={busy} onClick={() => setReady(false)}>Keep guest links</button>
    </> : <button type="button" className="pf-button" onClick={() => setReady(true)}>Turn off guest links</button>)}
    {finished === 'revoked' && <p role="status">Existing guest links were turned off.</p>}
    {finished === 'check' && <>
      <p role="alert">Could not verify which links are active. Reload the visit to check before trying again.</p>
      <button type="button" className="pf-button" onClick={() => window.location.reload()}>Reload visit</button>
    </>}
  </section>;
}
