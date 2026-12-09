'use client';

import { useEffect, useRef, useState } from 'react';
import { readOwnerVisitDeliveryReadiness } from '@/lib/owner-visit-delivery-readiness';

type Props = { reference: string; revision?: number };

function ReadinessCheck({ reference, revision }: Props) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const active = useRef<AbortController | null>(null);

  useEffect(() => () => { active.current?.abort(); }, []);

  async function check() {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setMessage('');
    setBusy(true);
    const deadline = setTimeout(() => controller.abort('timeout'), 12_000);
    try {
      setMessage(await readOwnerVisitDeliveryReadiness(reference, revision, controller.signal));
    } catch {
      if (!controller.signal.aborted || controller.signal.reason === 'timeout') {
        setMessage('Could not verify readiness. Try again.');
      }
    } finally {
      clearTimeout(deadline);
      active.current = null;
      if (!controller.signal.aborted || controller.signal.reason === 'timeout') setBusy(false);
    }
  }

  return <div className="mt-2">
    <button type="button" className="pf-button" disabled={busy} onClick={() => { void check(); }}>
      {busy ? 'Checking email readiness…' : 'Check email readiness'}
    </button>
    <p role="status" aria-atomic="true">{message}</p>
  </div>;
}

export default function OwnerVisitDeliveryReadiness(props: Props) {
  return <ReadinessCheck key={`${props.reference}:${props.revision ?? 'current'}`} {...props} />;
}
