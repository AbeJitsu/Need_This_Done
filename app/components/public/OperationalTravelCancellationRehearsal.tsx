'use client';

import { useRef, useState } from 'react';
import { z } from 'zod';
import { formatVisitPrice } from '@/lib/visit-pricing';

const whole = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const sample = z.object({
  outcome: z.enum(['travel_cancellation_preview', 'travel_cancellation_simulated']),
  revision: whole, travelMinutes: whole, travelCents: whole, canceled: z.literal(false), charge: z.literal('disabled'),
}).strict();
type Sample = z.infer<typeof sample>;

export default function OperationalTravelCancellationRehearsal({ reference }: { reference: string }) {
  const endpoint = '/api/visit-requests/operational/receipt/' + encodeURIComponent(reference);
  const [snapshot, setSnapshot] = useState<Sample>();
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState('');
  const active = useRef(false);

  async function run(confirmed?: Sample) {
    if (active.current) return;
    active.current = true;
    setBusy(true);
    setIssue('');
    try {
      const response = await fetch(endpoint, {
        credentials: 'same-origin', redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer',
        ...(confirmed ? { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'simulate_travel_cancellation', confirmNoCharge: true,
            revision: confirmed.revision, travelMinutes: confirmed.travelMinutes, travelCents: confirmed.travelCents }),
        } : {}),
      });
      if (confirmed && response.status === 409) {
        setSnapshot(undefined);
        setIssue('The estimate or visit changed. Reload the test estimate before confirming.');
        return;
      }
      const result = response.ok ? sample.safeParse(await response.json()) : null;
      if (!result?.success || (confirmed && (result.data.outcome !== 'travel_cancellation_simulated'
        || result.data.revision !== confirmed.revision || result.data.travelMinutes !== confirmed.travelMinutes
        || result.data.travelCents !== confirmed.travelCents))) throw new Error('Test result unavailable');
      setSnapshot(result.data);
    } catch {
      setSnapshot(undefined);
      setIssue('Could not verify the test result. Reload the test estimate to check before trying again.');
    } finally {
      active.current = false;
      setBusy(false);
    }
  }

  const simulated = snapshot?.outcome === 'travel_cancellation_simulated';
  return <section aria-label="Fictional cancellation rehearsal" className="space-y-2">
    {issue && <p role="alert">{issue}</p>}
    {!snapshot ? <button className="pf-button" type="button" disabled={busy} onClick={() => { void run(); }}>
      {issue ? 'Reload test estimate' : 'Preview a test cancellation'}
    </button> : <>
      <p>{snapshot.travelMinutes} completed travel {snapshot.travelMinutes === 1 ? 'minute' : 'minutes'} · {formatVisitPrice(snapshot.travelCents)}</p>
      {simulated ? <p role="status">Test cancellation saved. The appointment was not canceled and no payment was taken.</p>
        : <>
          <p>This rehearses your choice. It does not cancel the appointment or charge you.</p>
          <button className="pf-button" type="button" disabled={busy} onClick={() => { void run(snapshot); }}>
            Confirm test cancellation
          </button>{' '}
          <button className="pf-button" type="button" disabled={busy} onClick={() => { setSnapshot(undefined); setIssue(''); }}>
            Keep my appointment
          </button>
        </>}
    </>}
  </section>;
}
