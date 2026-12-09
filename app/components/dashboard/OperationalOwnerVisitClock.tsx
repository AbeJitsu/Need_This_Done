'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { visitMeterActionLabels, type VisitMeterAction } from '@/lib/visit-meter';

const labels = {
  ready: 'Ready to leave', travel: 'On the way', waiting: 'Waiting for the customer',
  with_customer: 'With customer', checked_out: 'Checked out', no_answer: 'No answer',
} as const;

type Props = { reference: string; sample: {
  revision: number;
  stage: keyof typeof labels;
  paused: boolean;
  elapsedSeconds: number;
  actions: readonly VisitMeterAction[];
} };

export default function OperationalOwnerVisitClock({ reference, sample }: Props) {
  const router = useRouter();
  const writing = useRef(false);
  const [locked, setLocked] = useState(false);
  const [confirmation, setConfirmation] = useState<'checkout' | 'no_answer' | null>(null);
  const [message, setMessage] = useState('');
  const minutes = Math.floor(sample.elapsedSeconds / 60);

  async function save(step: VisitMeterAction) {
    if (writing.current || locked || !sample.actions.includes(step)) return;
    writing.current = true;
    setLocked(true);
    setConfirmation(null);
    setMessage('Saving timer action…');
    const controller = new AbortController();
    const deadline = setTimeout(() => controller.abort(), 12_000);
    try {
      const result = await fetch('/api/visit-requests/owner/clock/' + encodeURIComponent(reference), {
        method: 'POST', credentials: 'same-origin', cache: 'no-store', signal: controller.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ step, revision: sample.revision, ...(step === 'checkout' ? { confirmCheckout: true } : {}) }),
      });
      const saved = await result.json();
      if (!result.ok || saved?.revision !== sample.revision + 1 || saved.payment !== 'disabled') throw new Error();
      setMessage('Timer action saved. No payment taken.');
      router.refresh();
    } catch {
      // A request can commit before the response is lost. Disable retries
      // using this snapshot; require a fresh read before making another change.
      setMessage('Could not verify the timer update. Reload before taking another action.');
    } finally {
      clearTimeout(deadline);
    }
  }

  return <section aria-label="Saved visit timer">
    <p><strong>{labels[sample.stage]}{sample.paused ? ' (paused)' : ''}</strong> · {minutes} min recorded when last loaded</p>
    {sample.stage === 'waiting' && !sample.actions.includes('no_answer') && <p>
      If the customer hasn’t answered, refresh the timer after the waiting window to see whether you can end the visit.
    </p>}
    <div className="flex flex-wrap gap-2">
      {sample.actions.map(step => <button className="pf-button" key={step} type="button" disabled={locked || confirmation !== null}
        onClick={() => step === 'checkout' || step === 'no_answer' ? setConfirmation(step) : void save(step)}>
        {visitMeterActionLabels[step]}
      </button>)}
      <button className="pf-button" type="button" onClick={() => window.location.reload()}>Reload saved timer</button>
    </div>
    {confirmation && !locked && <div>
      <p>{confirmation === 'checkout' ? 'End the timer for this visit?' : 'End the visit and mark no answer?' } No payment will be taken.</p>
      <button className="pf-button" type="button" onClick={() => void save(confirmation)}>Confirm {confirmation === 'checkout' ? 'checkout' : 'no answer'}</button>
      <button className="pf-button" type="button" onClick={() => setConfirmation(null)}>Keep timer open</button>
    </div>}
    <p role="status">{message}</p>
  </section>;
}
