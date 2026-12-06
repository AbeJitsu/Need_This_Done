'use client';

import { useState } from 'react';
import { formatVisitPrice } from '@/lib/visit-pricing';
import type { SuggestedVisitEstimate } from '@/lib/visit-time-suggestion';
import { formatVisitStart } from '@/lib/visit-scheduling';

type Reply = 'works' | 'different';
type Choice = Reply | 'book';

export default function RespondToVisitTime({ reference, id, start, initialReply, priceEstimate, rehearsalRevision, readOnly = false }: {
  reference: string; id: string; start: string; initialReply?: Reply; priceEstimate?: Omit<SuggestedVisitEstimate, 'rateVersion'>;
  rehearsalRevision?: number; readOnly?: boolean;
}) {
  const [reply, setReply] = useState(initialReply);
  const [slotUnavailable, setSlotUnavailable] = useState(false);
  const [booked, setBooked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  async function respond(next: Choice) {
    if (readOnly || busy || reply || booked || (next === 'book' && slotUnavailable)) return;
    setBusy(true);
    setMessage('');
    try {
      const protectedRehearsal = rehearsalRevision !== undefined;
      const response = await fetch(protectedRehearsal ? '/api/visit-requests/existing-rehearsal/decide' : '/api/visit-requests/change', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(protectedRehearsal
          ? { suggestionId: id, revision: rehearsalRevision, action: next === 'book' ? 'book' : 'decline' }
          : { reference, suggestionId: id, reply: next }),
      });
      if (next === 'book') {
        const result = await response.json().catch(() => null);
        if (response.ok && result?.booked === true) setBooked(true);
        else if (response.status === 409 && result?.reason === 'slot_unavailable') {
          setSlotUnavailable(true);
          setMessage('That time no longer fits. You can ask Abe for another time.');
        } else setMessage(response.status === 409
          ? 'This proposal may have changed. Refresh to check for the latest time.'
          : 'Could not confirm this time. Try again shortly.');
      } else if (response.ok && (!protectedRehearsal || (await response.json().catch(() => null))?.reply === 'different')) setReply(next);
      else setMessage('Could not save your reply. Refresh to check for a new suggested time.');
    } catch { setMessage('Could not save your reply. Try again shortly.'); }
    finally { setBusy(false); }
  }
  return <section className="my-4">
    <h3>Suggested time (test)</h3>
    <p>{formatVisitStart(start)}. {!booked && 'This time isn’t booked yet.'}</p>
    {priceEstimate && <dl>
      <dt>Estimated travel</dt><dd>{formatVisitPrice(priceEstimate.travelCents)} ({priceEstimate.travelMinutes} min)</dd>
      <dt>Estimated work</dt><dd>{formatVisitPrice(priceEstimate.workCents)} ({priceEstimate.workMinutes} min)</dd>
    </dl>}
    {readOnly ? <p>Booking is disabled for this test.</p> : booked ? <p role="status">Booked (test). No payment was collected.</p>
      : reply ? <p role="status">{reply === 'works' ? 'You said this time works. Wait for confirmation.' : priceEstimate ? (slotUnavailable ? 'You asked Abe for another time. Nothing was booked.' : 'You declined this time. Nothing was booked.') : 'You asked for a different time.'}</p>
      : <div className="pf-actions">
        {!slotUnavailable && <button type="button" className="pf-button pf-button--green" disabled={busy} onClick={() => { void respond(priceEstimate ? 'book' : 'works'); }}>{priceEstimate ? 'Book this time' : 'This time works'}</button>}
        <button type="button" className={slotUnavailable ? 'pf-button pf-button--green' : 'pf-button'} disabled={busy} onClick={() => { void respond('different'); }}>
          {slotUnavailable ? 'Ask for another time' : priceEstimate ? 'Decline' : 'I need a different time'}
        </button>
      </div>}
    {message && <p role="alert">{message}</p>}
  </section>;
}
