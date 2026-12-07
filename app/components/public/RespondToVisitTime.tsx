'use client';

import { useState } from 'react';
import VisitQuoteEstimate from '@/components/public/VisitQuoteEstimate';
import type { SuggestedVisitEstimate } from '@/lib/visit-time-suggestion';
import { formatVisitStart } from '@/lib/visit-scheduling';

type Reply = 'works' | 'different';
type Choice = Reply | 'book';

export default function RespondToVisitTime({ reference, id, start, initialReply, priceEstimate, rehearsalRevision, replacement = false, onSaved, readOnly = false }: {
  reference: string; id: string; start: string; initialReply?: Reply; priceEstimate?: Omit<SuggestedVisitEstimate, 'rateVersion'>;
  rehearsalRevision?: number; replacement?: boolean; onSaved?: () => void; readOnly?: boolean;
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
          ? { suggestionId: id, revision: rehearsalRevision, action: replacement ? (next === 'book' ? 'accept_replacement' : 'decline_replacement') : (next === 'book' ? 'book' : 'decline') }
          : { reference, suggestionId: id, reply: next }),
      });
      if (replacement) {
        const result = await response.json().catch(() => null);
        const expected = next === 'book' ? 'accepted' : 'declined';
        if (response.ok && result?.testMode === true && result.replacement === expected
          && rehearsalRevision !== undefined && result.revision === rehearsalRevision + 1) {
          if (next === 'book') setBooked(true);
          else setReply(next);
          onSaved?.();
        } else {
          if (response.status === 409 && result?.reason === 'slot_unavailable') setSlotUnavailable(true);
          setMessage('Could not confirm the change. Refresh to see your booked time. A replacement isn’t booked until you see it confirmed.');
        }
      } else if (next === 'book') {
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
    <h3>{replacement ? 'Replacement time (test)' : 'Suggested time (test)'}</h3>
    <p>{formatVisitStart(start)}. {!booked && (replacement ? 'Your original time stays booked unless you accept this one.' : 'This time isn’t booked yet.')}</p>
    {priceEstimate && <VisitQuoteEstimate estimate={priceEstimate} />}
    {readOnly ? <p>Booking is disabled for this test.</p> : booked ? <p role="status">Booked (test). No payment was collected.</p>
      : reply ? <p role="status">{replacement ? 'Declined. Your original time stays booked.' : reply === 'works' ? 'You said this time works. Wait for confirmation.' : priceEstimate ? (slotUnavailable ? 'You asked Abe for another time. Nothing was booked.' : 'You declined this time. Nothing was booked.') : 'You asked for a different time.'}</p>
      : <div className="pf-actions">
        {!slotUnavailable && <button type="button" className="pf-button pf-button--green" disabled={busy} onClick={() => { void respond(priceEstimate ? 'book' : 'works'); }}>{replacement ? 'Accept new time' : priceEstimate ? 'Book this time' : 'This time works'}</button>}
        <button type="button" className={slotUnavailable ? 'pf-button pf-button--green' : 'pf-button'} disabled={busy} onClick={() => { void respond('different'); }}>
          {replacement ? 'Decline and keep original time' : slotUnavailable ? 'Ask for another time' : priceEstimate ? 'Decline' : 'I need a different time'}
        </button>
      </div>}
    {message && <p role="alert">{message}</p>}
  </section>;
}
