'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { formatVisitStart } from '@/lib/visit-scheduling';
import OperationalVisitProposal from './OperationalVisitProposal';

export type OperationalVisitOwnerChangeProps = {
  reference: string; revision: number; startsAt: string; estimatedWork: number;
  pending: { id: string; kind: 'cancel' | 'reschedule' } | null;
  replacementStartsAt?: string;
  preferred?: { date: string; time: string };
};

export default function OperationalVisitOwnerChange({
  reference, revision, startsAt, estimatedWork, pending, replacementStartsAt, preferred,
}: OperationalVisitOwnerChangeProps) {
  const router = useRouter();
  const active = useRef(false);
  const [confirm, setConfirm] = useState(false);
  const [locked, setLocked] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean }>();

  async function decide(action: 'cancel' | 'dismiss' | 'cancel_before_departure') {
    if (active.current || locked || (action === 'cancel_before_departure' ? !!pending : pending?.kind !== 'cancel')
      || (action !== 'dismiss' && !confirm)) return;
    active.current = true;
    setLocked(true);
    try {
      const response = await fetch(`/api/visit-requests/operational/change/${encodeURIComponent(reference)}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, revision, ...(action === 'cancel_before_departure'
          ? { confirmCancellation: true } : { changeId: pending?.id }) }),
      });
      const body: unknown = await response.json();
      if (response.status === 409 && body && typeof body === 'object' && 'code' in body && body.code === 'booking_hold_needs_review') {
        setMessage({ error: true, text: 'Review the existing card hold before canceling. The original time stays reserved.' });
        return;
      }
      if (!response.ok || !body || typeof body !== 'object' || !('outcome' in body)
        || body.outcome !== (action === 'dismiss' ? 'original_unchanged' : 'canceled')
        || !('revision' in body) || body.revision !== revision + 1
        || !('charge' in body) || body.charge !== 'disabled') throw new Error('Unverified response');
      setMessage({ error: false, text: action !== 'dismiss' ? 'Visit canceled; the time is released. No email or payment.'
        : 'Request closed. The original time is unchanged.' });
      router.refresh();
    } catch {
      setMessage({ error: true, text: 'Could not verify the change. Refresh and check the visit before retrying.' });
    } finally {
      active.current = false;
    }
  }

  return <section className="calmer-request-panel" aria-label="Appointment change requests">
    <h2>Appointment changes</h2>
    <p>Reserved: {formatVisitStart(startsAt)} (Eastern).</p>
    {!pending && <p>No change requested.</p>}
    {pending?.kind === 'reschedule' && <>
      <p>The customer requested a new time.</p>
      {preferred && <p>Customer preference: {preferred.date} at {preferred.time} (Eastern). Not reserved.</p>}
      {replacementStartsAt && <p>Replacement offered: {formatVisitStart(replacementStartsAt)} (Eastern). Not reserved.</p>}
      <OperationalVisitProposal reference={reference} revision={revision} estimatedWork={estimatedWork} changeId={pending.id}
        preferredDate={preferred?.date} preferredTime={preferred?.time} />
    </>}
    {(!pending || pending.kind === 'cancel') && <>
      {pending?.kind === 'cancel' && <p>The customer requested cancellation. The original time stays reserved until you confirm.</p>}
      <fieldset disabled={locked}>
        <legend>Cancellation decision</legend>
        {!confirm
          ? <button className="pf-button" type="button" onClick={() => setConfirm(true)}>Review cancellation</button>
          : <>
            <p>Cancel this visit and release the time? This does not send an email or collect payment.</p>
            <button className="pf-button" type="button" onClick={() => { void decide(pending ? 'cancel' : 'cancel_before_departure'); }}>Confirm cancellation</button>
            <button className="pf-button" type="button" onClick={() => setConfirm(false)}>Back</button>
          </>}
        {pending && !confirm && <button className="pf-button" type="button" onClick={() => { void decide('dismiss'); }}>Keep original and close request</button>}
      </fieldset>
    </>}
    {message && <p role={message.error ? 'alert' : 'status'}>{message.text}</p>}
  </section>;
}
