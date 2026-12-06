'use client';

import { useState } from 'react';
import { formatVisitPrice } from '@/lib/visit-pricing';
import type { SuggestedVisitEstimate } from '@/lib/visit-time-suggestion';
import { formatVisitStart } from '@/lib/visit-scheduling';

type Reply = 'works' | 'different';
type Choice = Reply | 'book';

export default function RespondToVisitTime({ reference, id, start, initialReply, priceEstimate }: {
  reference: string; id: string; start: string; initialReply?: Reply; priceEstimate?: SuggestedVisitEstimate;
}) {
  const [reply, setReply] = useState(initialReply);
  const [booked, setBooked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  async function respond(next: Choice) {
    if (busy || reply || booked) return;
    setBusy(true);
    setMessage('');
    try {
      const response = await fetch('/api/visit-requests/change', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reference, suggestionId: id, reply: next }),
      });
      if (next === 'book') {
        if (response.ok && (await response.json()).booked === true) setBooked(true);
        else setMessage(response.status === 409
          ? 'That time may have changed. Refresh to check, or ask Abe for another time.'
          : 'Could not confirm this time. Try again shortly.');
      } else if (response.ok) setReply(next);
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
    {booked ? <p role="status">Booked (test). No payment was collected.</p>
      : reply ? <p role="status">{reply === 'works' ? 'You said this time works. Wait for confirmation.' : priceEstimate ? 'You declined this time. Nothing was booked.' : 'You asked for a different time.'}</p>
      : <div className="pf-actions">
        <button type="button" className="pf-button pf-button--green" disabled={busy} onClick={() => { void respond(priceEstimate ? 'book' : 'works'); }}>{priceEstimate ? 'Book this time' : 'This time works'}</button>
        <button type="button" className="pf-button" disabled={busy} onClick={() => { void respond('different'); }}>{priceEstimate ? 'Decline' : 'I need a different time'}</button>
      </div>}
    {message && <p role="alert">{message}</p>}
  </section>;
}
