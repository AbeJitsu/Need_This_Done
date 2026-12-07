'use client';

import { useCallback, useEffect, useState } from 'react';
import ManualVisitProposal from '@/components/dashboard/ManualVisitProposal';

type PilotRequest = {
  reference: string; name: string; replyEmail: string; goals: string;
  estimatedMinutes?: number; preferredDate: string | null; preferredBlock: string; serviceZip: string;
};

export default function VisitRequestPilotInbox() {
  const [result, setResult] = useState<PilotRequest[]>();
  const [busy, setBusy] = useState(true);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await fetch('/api/visit-requests/pilot', { cache: 'no-store', signal });
      if (!response.ok) throw new Error('Could not load requests');
      const body = await response.json();
      if (!Array.isArray(body?.visits)) throw new Error('Invalid request queue');
      if (!signal?.aborted) setResult(body.visits);
    } catch {
      if (!signal?.aborted) {
        setResult(undefined);
        setFailed(true);
      }
    } finally {
      if (!signal?.aborted) setBusy(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  return <main id="main-content" className="pf-wrap pf-feature-section">
    <h1>Visit requests</h1>
    <p>These are requests, not appointments. Review and reply personally. Nothing on this screen sends a message or collects a payment.</p>
    <button type="button" className="pf-button" disabled={busy} onClick={() => { setBusy(true); setFailed(false); void load(); }}>Refresh requests</button>
    {busy && <p role="status">Loading requests…</p>}
    {failed && <p role="alert">Could not load requests. Refresh to try again.</p>}
    {result?.length === 0 && <p role="status">No requests yet.</p>}
    {result?.map(visit => <article key={visit.reference} className="calmer-request-panel">
      <h2>{visit.name}</h2>
      <p className="whitespace-pre-wrap break-words">{visit.goals}</p>
      <p className="break-words">Reply email: {visit.replyEmail}</p>
      <p>Requested: {visit.preferredDate || 'Flexible date'} · {visit.preferredBlock} · ZIP {visit.serviceZip}</p>
      <p>Reference: {visit.reference}</p>
      <ManualVisitProposal customerName={visit.name} requestedMinutes={visit.estimatedMinutes} />
    </article>)}
  </main>;
}
