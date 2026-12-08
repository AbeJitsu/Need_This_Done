'use client';

import { useCallback, useEffect, useState } from 'react';
import { formatVisitStart } from '@/lib/visit-scheduling';
import ManualVisitProposal from '@/components/dashboard/ManualVisitProposal';

type PilotRequest = {
  reference: string; name: string; replyEmail: string; goals: string;
  estimatedMinutes?: number; preferredDate: string | null; preferredBlock: string; serviceZip: string;
  manualFollowUpAt: string | null;
  serviceArea?: 'eligible' | 'outside' | 'manual_review' | 'unavailable';
};

const ownerInbox = '/api/visit-requests/pilot/owner';

export default function VisitRequestPilotInbox() {
  const [result, setResult] = useState<PilotRequest[]>();
  const [busy, setBusy] = useState(true);
  const [failed, setFailed] = useState(false);
  const [filter, setFilter] = useState<'all' | 'needs-reply' | 'replied'>('all');
  const [marking, setMarking] = useState<string>();
  const [noteMessage, setNoteMessage] = useState<{ text: string; error: boolean }>();
  const awaitingReply = result?.filter(visit => !visit.manualFollowUpAt).length;
  // The API returns the newest 100 requests. Within that window, show
  // unanswered requests first, earliest requested dates first, and older
  // requests first when the requested dates are equal or flexible.
  const visible = result?.filter(visit => filter === 'all' || Boolean(visit.manualFollowUpAt) === (filter === 'replied'))
    .reverse()
    .sort((a, b) => {
      const replyOrder = Number(Boolean(a.manualFollowUpAt)) - Number(Boolean(b.manualFollowUpAt));
      if (replyOrder) return replyOrder;
      if (a.manualFollowUpAt && b.manualFollowUpAt) return Date.parse(b.manualFollowUpAt) - Date.parse(a.manualFollowUpAt);
      if (!a.preferredDate) return b.preferredDate ? 1 : 0;
      if (!b.preferredDate) return -1;
      return a.preferredDate.localeCompare(b.preferredDate);
    });
  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await fetch(ownerInbox, { cache: 'no-store', signal });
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

  async function markReplied(reference: string) {
    if (marking || busy) return;
    setMarking(reference);
    setNoteMessage(undefined);
    try {
      const response = await fetch(ownerInbox, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reference }),
      });
      const body = await response.json().catch(() => null);
      const at = body?.manualFollowUpAt;
      if (!response.ok || body?.reference !== reference || typeof at !== 'string' || !Number.isFinite(Date.parse(at))) {
        throw new Error('Unverified reply note');
      }
      setResult(items => items?.map(visit => visit.reference === reference ? { ...visit, manualFollowUpAt: at } : visit));
      setNoteMessage({ text: 'Marked as replied. No email was sent by the app.', error: false });
    } catch {
      setNoteMessage({ text: 'Could not verify the reply note. Refresh before trying again.', error: true });
    } finally {
      setMarking(undefined);
    }
  }

  return <main id="main-content" className="pf-wrap pf-feature-section">
    <h1>Visit requests</h1>
    <p>These are requests, not appointments. Review and reply personally. Nothing on this screen sends a message or collects a payment.</p>
    <button type="button" className="pf-button" disabled={busy || Boolean(marking)} onClick={() => { setBusy(true); setFailed(false); setNoteMessage(undefined); void load(); }}>Refresh requests</button>
    {busy && <p role="status">Loading requests…</p>}
    {failed && <p role="alert">Could not load requests. Refresh to try again.</p>}
    {noteMessage && <p role={noteMessage.error ? 'alert' : 'status'}>{noteMessage.text}</p>}
    {result && result.length > 0 && <p aria-live="polite">
      {awaitingReply === 0 ? 'No replies needed' : `${awaitingReply} ${awaitingReply === 1 ? 'request needs' : 'requests need'} a reply`} among the {result.length} most recent {result.length === 1 ? 'request' : 'requests'} shown.
    </p>}
    {result && result.length === 100 && <p role="status">Showing the newest 100 requests only. Older requests may also need a reply.</p>}
    {result && result.length > 0 && <p>Unanswered requests appear first, with the earliest requested dates at the top. Flexible dates follow.</p>}
    {result && result.length > 0 && <label className="my-4 block">Show requests
      <select className="block min-h-11 w-full max-w-xs rounded border p-2" value={filter} onChange={event => {
        const next = event.target.value;
        if (next === 'all' || next === 'needs-reply' || next === 'replied') setFilter(next);
      }}>
        <option value="all">All requests</option>
        <option value="needs-reply">Needs a reply</option>
        <option value="replied">Replied</option>
      </select>
    </label>}
    {visible?.length === 0 && <p role="status">{filter === 'all' ? 'No requests yet.' : 'No requests match this filter.'}</p>}
    {visible?.map(visit => <article key={visit.reference} className="calmer-request-panel">
      <h2>{visit.name}</h2>
      <p className="whitespace-pre-wrap break-words">{visit.goals}</p>
      <p className="break-words">Reply email: {visit.replyEmail}</p>
      <p>Requested: {visit.preferredDate || 'Flexible date'} · {visit.preferredBlock} · ZIP {visit.serviceZip}
        {typeof visit.estimatedMinutes === 'number' && Number.isInteger(visit.estimatedMinutes) && visit.estimatedMinutes > 0
          && <> · {visit.estimatedMinutes} min of work</>}
      </p>
      <p>Service area: {visit.serviceArea === 'eligible' ? 'ZIP is in configured coverage'
        : visit.serviceArea === 'outside' ? 'Outside current coverage; review before replying'
        : visit.serviceArea === 'unavailable' ? 'Coverage configuration needs attention'
        : 'Verify coverage manually before quoting'}.</p>
      <p>Reference: {visit.reference}</p>
      <ManualVisitProposal customerName={visit.name} requestedMinutes={visit.estimatedMinutes} replyEmail={visit.replyEmail} />
      {visit.manualFollowUpAt ? <p>Replied: {formatVisitStart(visit.manualFollowUpAt)}.</p> : <>
        <p>After you reply yourself, mark it here.</p>
        <button type="button" className="pf-button" disabled={busy || Boolean(marking)}
          onClick={() => { void markReplied(visit.reference); }}>{marking === visit.reference ? 'Marking…' : 'Mark as replied'}</button>
      </>}
    </article>)}
  </main>;
}
