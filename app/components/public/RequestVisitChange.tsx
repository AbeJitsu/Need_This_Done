'use client';

import { useState } from 'react';
import type { VisitChangeKind } from '@/lib/visit-change-request';

export default function RequestVisitChange({ reference, scheduledStart, initialPending, rehearsal }: {
  reference: string; scheduledStart: string; initialPending: VisitChangeKind | null;
  rehearsal?: { revision: number; readOnly?: boolean; onPending?: () => void };
}) {
  const [busy, setBusy] = useState(false);
  const [submitted, setSubmitted] = useState<VisitChangeKind | null>(null);
  const [error, setError] = useState('');
  const pending = initialPending ?? submitted;

  async function requestChange(kind: VisitChangeKind) {
    if (busy || pending || rehearsal?.readOnly) return;
    setError('');
    setBusy(true);
    try {
      const result = await fetch(rehearsal ? '/api/visit-requests/existing-rehearsal/decide' : '/api/visit-requests/change', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store',
        body: JSON.stringify(rehearsal ? { action: 'request_change', revision: rehearsal.revision, kind }
          : { reference, scheduledStart, kind }),
      });
      if (!result.ok) {
        setError(result.status === 409 ? 'A change may already be pending. Refresh to check.' : 'Could not save your test change request.');
        return;
      }
      if (rehearsal) {
        const payload = await result.json().catch(() => null);
        if (payload?.testMode !== true || payload.pending !== kind) {
          setError('Could not verify your test change request. Refresh to check.');
          return;
        }
      }
      setSubmitted(kind);
      rehearsal?.onPending?.();
    } catch { setError('Could not save your test change request.'); }
    finally { setBusy(false); }
  }

  return <div className="my-4">
    {pending ? <p role="status">{pending === 'cancel' ? 'Cancellation' : 'Rescheduling'} requested (test). Your visit is still confirmed until the owner changes it.</p>
      : rehearsal?.readOnly ? null : <details>
        <summary className="cursor-pointer font-semibold">Need to change this visit?</summary>
        <p>This asks the owner to review a change. It does not change your visit, send email, or charge a fee.</p>
        <div className="pf-actions">
          <button type="button" className="pf-button" disabled={busy} onClick={() => { void requestChange('reschedule'); }}>Request a new time (test)</button>
          <button type="button" className="pf-button" disabled={busy} onClick={() => { void requestChange('cancel'); }}>Request cancellation (test)</button>
        </div>
      </details>}
    {error && <p role="alert">{error}</p>}
  </div>;
}
