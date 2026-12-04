'use client';

import { useState } from 'react';

export default function RenewVisitStatusLink({ reference }: { reference: string }) {
  const [busy, setBusy] = useState(false);
  const [path, setPath] = useState('');
  const [error, setError] = useState('');

  async function renew() {
    if (busy || path) return;
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/visit-status/renew', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store',
        body: JSON.stringify({ reference }),
      });
      if (!response.ok) {
        setError(response.status === 409 ? 'A link already exists or the visit changed. Refresh to check.' : 'Could not create a test status link.');
        return;
      }
      const body = await response.json();
      const prefix = '/visit#' + reference + '.';
      if (typeof body.trackingPath !== 'string' || !body.trackingPath.startsWith(prefix)
        || !/^[A-Za-z0-9_-]{43}$/.test(body.trackingPath.slice(prefix.length))) {
        setError('Could not verify the new test status link.');
        return;
      }
      setPath(body.trackingPath);
    } catch { setError('Could not create a test status link.'); }
    finally { setBusy(false); }
  }

  return <div className="my-4">
    {path ? <a href={path} rel="noreferrer">Open new test status link</a>
      : <button type="button" className="pf-button pf-button--green" disabled={busy} onClick={() => { void renew(); }}>
        {busy ? 'Creating link…' : 'Get a new test status link'}
      </button>}
    <p>This link shows status only. No email is sent.</p>
    {error && <p role="alert">{error}</p>}
  </div>;
}
