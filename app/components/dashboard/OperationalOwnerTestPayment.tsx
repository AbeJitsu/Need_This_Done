'use client';

import { useRef, useState } from 'react';

const statusCopy = {
  verified: 'The test payment matches this visit and its saved total. No live payment was collected.',
  unverified: 'A matching test payment could not be verified. Do not treat this visit as paid.',
  unavailable: 'Test payment status is unavailable. Do not treat this visit as paid.',
} as const;

export default function OperationalOwnerTestPayment({ reference }: { reference: string }) {
  const reading = useRef(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<keyof typeof statusCopy | null>(null);

  async function checkPayment() {
    if (reading.current) return;
    reading.current = true;
    setBusy(true);
    setStatus(null);
    const timeout = new AbortController();
    const deadline = setTimeout(() => timeout.abort(), 12_000);
    try {
      const response = await fetch('/api/visit-requests/owner/clock/' + encodeURIComponent(reference) + '/test-payment', {
        method: 'GET',
        credentials: 'same-origin',
        cache: 'no-store',
        signal: timeout.signal,
      });
      const result = response.ok ? await response.json() : null;
      const next = result?.status;
      setStatus(next === 'verified' || next === 'unverified' ? next : 'unavailable');
    } catch {
      setStatus('unavailable');
    } finally {
      clearTimeout(deadline);
      reading.current = false;
      setBusy(false);
    }
  }

  return <section aria-labelledby="private-test-payment-heading" className="mt-6">
    <h2 id="private-test-payment-heading">Test payment status</h2>
    <p>This checks an existing test result only. It won’t start or retry a payment.</p>
    <button type="button" className="pf-button" disabled={busy} onClick={() => void checkPayment()}>
      Check test payment status
    </button>
    <p role="status">{busy ? 'Checking the saved visit…' : status && statusCopy[status]}</p>
  </section>;
}
