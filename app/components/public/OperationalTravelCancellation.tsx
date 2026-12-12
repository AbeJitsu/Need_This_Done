'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { z } from 'zod';
import { formatVisitPrice } from '@/lib/visit-pricing';

const whole = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER - 1);
const quote = z.object({
  outcome: z.literal('travel_cancellation_quote'), revision: whole, travelMinutes: whole, travelCents: whole,
  charge: z.literal('not_collected'),
}).strict();
const result = quote.extend({ outcome: z.literal('canceled_while_traveling'), tipAllowed: z.literal(false) }).strict();

export default function OperationalTravelCancellation({ reference }: { reference: string }) {
  const router = useRouter();
  const endpoint = '/api/visit-requests/operational/change/' + encodeURIComponent(reference);
  const [shown, setShown] = useState<z.infer<typeof quote>>();
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [agree, setAgree] = useState(false);
  const active = useRef(false);

  async function act(confirm: boolean) {
    if (active.current || (confirm && (!agree || !shown))) return;
    active.current = true;
    setBusy(true);
    setStatus('');
    setAgree(false);
    try {
      const response = await fetch(endpoint, {
        cache: 'no-store', credentials: 'same-origin', redirect: 'error', referrerPolicy: 'no-referrer',
        ...(confirm && shown ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
          action: 'cancel_while_traveling', revision: shown.revision, travelMinutes: shown.travelMinutes,
          travelCents: shown.travelCents, confirmExactTravelAmount: true,
        }) } : {}),
      });
      const payload = response.ok ? await response.json() : null;
      if (confirm && shown) {
        const saved = result.safeParse(payload);
        if (!saved.success || saved.data.revision !== shown.revision + 1
          || saved.data.travelCents !== shown.travelCents || saved.data.travelMinutes !== shown.travelMinutes) throw new Error('Not confirmed');
        setStatus('Your visit was canceled. No payment was taken here. You’re welcome to book again.');
        setShown(undefined);
        router.refresh();
      } else {
        const parsed = quote.safeParse(payload);
        if (!parsed.success) throw new Error('Quote unavailable');
        setShown(parsed.data);
      }
    } catch {
      setShown(undefined);
      setStatus(confirm ? 'Couldn’t verify a cancellation at that amount. Check the latest status and travel amount before trying again.'
        : 'Couldn’t verify a travel amount. Check the latest appointment status.');
    } finally {
      active.current = false;
      setBusy(false);
    }
  }

  return <fieldset disabled={busy} className="space-y-2">
    <legend>Need to cancel?</legend>
    {status && <p role="status">{status}</p>}
    {!shown ? <button type="button" className="pf-button" onClick={() => { void act(false); }}>See travel cost before canceling</button> : <>
      <p>Travel so far: {shown.travelMinutes} {shown.travelMinutes === 1 ? 'minute' : 'minutes'}, {formatVisitPrice(shown.travelCents)}. There’s no charge for work time.</p>
      <label className="block"><input type="checkbox" checked={agree} onChange={event => setAgree(event.target.checked)} />
        {' '}I confirm cancellation and agree to the travel amount shown.</label>
      <button type="button" className="pf-button" disabled={!agree} onClick={() => { void act(true); }}>Confirm cancellation</button>
      <button type="button" className="pf-button" onClick={() => { setShown(undefined); setAgree(false); }}>Keep my visit</button>
    </>}
  </fieldset>;
}
