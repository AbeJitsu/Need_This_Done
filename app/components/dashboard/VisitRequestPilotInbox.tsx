'use client';

import { operationalOwnerRequestPath } from '@/lib/visit-link';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { formatVisitStart } from '@/lib/visit-scheduling';
import OperationalInvitationControl from '@/components/dashboard/OperationalInvitationControl';
import ManualVisitProposal from '@/components/dashboard/ManualVisitProposal';

type PilotRequest = {
  reference: string; name: string; replyEmail: string; goals: string;
  estimatedMinutes?: number; preferredDate: string | null; preferredBlock: string; serviceZip: string;
  manualFollowUpAt: string | null;
  alternateTimeRequested?: true;
  accountLink?: 'linked' | 'review' | 'ready' | 'unavailable';
  serviceArea?: 'eligible' | 'outside' | 'manual_review' | 'unavailable';
};

type QueueCursor = { before: string; id: string };

export default function VisitRequestPilotInbox({ lane = 'pilot', proposalsEnabled = false, invitationsEnabled = false }: { lane?: 'pilot' | 'operational'; proposalsEnabled?: boolean; invitationsEnabled?: boolean }) {
  const readOnly = lane === 'operational';
  const ownerInbox = readOnly ? '/api/visit-requests/operational/owner' : '/api/visit-requests/pilot/owner';
  const [result, setResult] = useState<PilotRequest[]>();
  const [nextCursor, setNextCursor] = useState<QueueCursor | null>(null);
  const [busy, setBusy] = useState(true);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [failed, setFailed] = useState(false);
  const [filter, setFilter] = useState<'all' | 'needs-reply' | 'replied'>('all');
  const [marking, setMarking] = useState<string>();
  const [noteMessage, setNoteMessage] = useState<{ text: string; error: boolean }>();
  const awaitingReply = result?.filter(visit => !visit.manualFollowUpAt).length;
  // The API returns pages newest-first. Among loaded requests, show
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
  const load = useCallback(async (signal?: AbortSignal, cursor?: QueueCursor) => {
    try {
      const response = await fetch(cursor ? `${ownerInbox}?${new URLSearchParams(cursor)}` : ownerInbox, { cache: 'no-store', signal });
      if (!response.ok) throw new Error('Could not load requests');
      const body = await response.json();
      if (!Array.isArray(body?.visits)) throw new Error('Invalid request queue');
      if (!signal?.aborted) {
        const next = body.nextCursor;
        if (next !== null && (typeof next?.before !== 'string' || typeof next?.id !== 'string')) throw new Error('Invalid request cursor');
        setNextCursor(next);
        setResult(items => cursor
          ? [...(items ?? []), ...body.visits.filter((visit: PilotRequest) => !items?.some(item => item.reference === visit.reference))]
          : body.visits);
        if (!cursor) setRefreshVersion(value => value + 1);
      }
    } catch {
      if (!signal?.aborted) {
        if (!cursor) { setResult(undefined); setNextCursor(null); }
        setFailed(true);
      }
    } finally {
      if (!signal?.aborted) setBusy(false);
    }
  }, [ownerInbox]);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  async function markReplied(reference: string) {
    if (readOnly || marking || busy) return;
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
    <h1>{readOnly ? 'Online visit requests' : 'Visit requests'}</h1>
    <p>{readOnly ? 'These are open online requests, not bookings. Viewing the queue changes nothing.' : 'These are requests, not appointments. Review and reply personally.'} {invitationsEnabled ? 'An invitation only sends after you confirm. No payment is collected.' : 'Nothing on this screen sends a message or collects a payment.'}</p>
    <button type="button" className="pf-button" disabled={busy || Boolean(marking)} onClick={() => { setBusy(true); setFailed(false); setNoteMessage(undefined); void load(); }}>Refresh requests</button>
    {busy && <p role="status">Loading requests…</p>}
    {failed && <p role="alert">Could not load requests. Refresh to try again.</p>}
    {noteMessage && <p role={noteMessage.error ? 'alert' : 'status'}>{noteMessage.text}</p>}
    {!readOnly && result && result.length > 0 && <p aria-live="polite">
      {awaitingReply === 0 ? 'No replies needed' : `${awaitingReply} ${awaitingReply === 1 ? 'request needs' : 'requests need'} a reply`} among the {result.length} {result.length === 1 ? 'request' : 'requests'} loaded.
    </p>}
    {nextCursor && <p role="status">{readOnly ? "More requests are available." : "Older requests may also need a reply."}</p>}
    {result && result.length > 0 && <p>{readOnly ? "Requests with the earliest requested dates appear first. Flexible dates follow." : "Unanswered requests appear first, with the earliest requested dates at the top. Flexible dates follow."}</p>}
    {!readOnly && result && result.length > 0 && <label className="my-4 block">Show requests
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
    {visible?.map(visit => {
      const reviewPath = readOnly ? operationalOwnerRequestPath(visit.reference) : null;
      return <article key={visit.reference} className="calmer-request-panel">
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
        {readOnly && invitationsEnabled && <OperationalInvitationControl key={refreshVersion} reference={visit.reference}
          replyEmail={visit.replyEmail} accountLink={visit.accountLink} />}
        {readOnly && visit.accountLink === 'linked' && visit.alternateTimeRequested === true
          && <p>Customer requested another time</p>}
        {reviewPath && <Link className="pf-text-link" href={reviewPath}>{proposalsEnabled ? "Review and propose a time" : "Review request"}</Link>}
        {!readOnly && <><ManualVisitProposal customerName={visit.name} requestedMinutes={visit.estimatedMinutes} replyEmail={visit.replyEmail} />
        {visit.manualFollowUpAt ? <p>Replied: {formatVisitStart(visit.manualFollowUpAt)}.</p> : <>
          <p>After you reply yourself, mark it here.</p>
          <button type="button" className="pf-button" disabled={busy || Boolean(marking)}
            onClick={() => { void markReplied(visit.reference); }}>{marking === visit.reference ? 'Marking…' : 'Mark as replied'}</button>
        </>}</>}
      </article>;
    })}
    {nextCursor && <button type="button" className="pf-button" disabled={busy || Boolean(marking)}
      onClick={() => { setBusy(true); setFailed(false); void load(undefined, nextCursor); }}>Load older requests</button>}
  </main>;
}
