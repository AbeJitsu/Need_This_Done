'use client';

import { useState } from 'react';
import { matchesVisitStatusPath } from '@/lib/visit-link';
import { formatVisitStart } from '@/lib/visit-scheduling';

export default function RenewVisitStatusLink({ reference, operational = false }: { reference: string; operational?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState<{ path: string; expiresAt: string }>();
  const [error, setError] = useState('');
  const label = operational ? 'status link' : 'test status link';

  async function renew() {
    if (busy || link) return;
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/visit-status/renew', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store',
        body: JSON.stringify({ reference }),
      });
      if (!response.ok) {
        setError(response.status === 409 ? 'A link already exists or the visit changed. Refresh to check.' : 'Could not create a ' + label + '.');
        return;
      }
      const body = await response.json();
      if (!matchesVisitStatusPath(body?.trackingPath, reference)
        || typeof body.expiresAt !== 'string' || !Number.isFinite(Date.parse(body.expiresAt))) {
        setError('Could not verify the new ' + label + '.');
        return;
      }
      setLink({ path: body.trackingPath, expiresAt: body.expiresAt });
    } catch { setError('Could not create a ' + label + '.'); }
    finally { setBusy(false); }
  }

  return <div className="my-4">
    {link ? <>
      <a href={link.path} rel="noreferrer">Open new {label}</a>
      <p>Expires {formatVisitStart(link.expiresAt)}.</p>
    </>
      : <button type="button" className="pf-button pf-button--green" disabled={busy} onClick={() => { void renew(); }}>
        {busy ? 'Creating link…' : 'Get a new ' + label}
      </button>}
    <p>This link shows status only. No email is sent.</p>
    {error && <p role="alert">{error}</p>}
  </div>;
}
