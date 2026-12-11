'use client';

import { useRef, useState } from 'react';

export default function OperationalOwnerRegisterTestPayment({ reference }: { reference: string }) {
  const pending = useRef(false);
  const [status, setStatus] = useState<'idle' | 'pending' | 'recorded' | 'unavailable'>('idle');

  async function register() {
    if (pending.current) return;
    pending.current = true;
    setStatus('pending');
    try {
      const response = await fetch('/api/visit-requests/owner/clock/' + encodeURIComponent(reference) + '/register-test-payment', {
        method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm: 'register_existing_test_payment' }),
        signal: AbortSignal.timeout(15_000),
      });
      const outcome = response.ok ? await response.json() : null;
      setStatus(outcome?.status === 'recorded' ? 'recorded' : 'unavailable');
    } catch {
      setStatus('unavailable');
    } finally {
      pending.current = false;
    }
  }

  return <section aria-labelledby="register-test-payment-heading" className="mt-6">
    <h2 id="register-test-payment-heading">Register existing test payment</h2>
    <p>This links an existing test payment attempt to this visit. It won’t create or charge a payment.</p>
    <button type="button" className="pf-button" disabled={status === 'pending' || status === 'recorded'}
      onClick={() => void register()}>Register existing test payment</button>
    <p role="status">
      {status === 'pending' && 'Checking the saved test payment…'}
      {status === 'recorded' && 'Test payment attempt registered. This visit is not marked paid.'}
      {status === 'unavailable' && 'Registration could not be confirmed. This visit is not marked paid.'}
    </p>
  </section>;
}
