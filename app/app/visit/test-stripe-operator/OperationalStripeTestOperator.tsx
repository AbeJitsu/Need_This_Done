'use client';

import { useRef, useState } from 'react';

const endpoint = '/api/visit-billing/operational-stripe-test-operator';
type Operation = 'register' | 'verify';
type Status = 'idle' | 'registering' | 'verifying' | 'recorded' | 'verified' | 'unavailable' | 'unverified';

export default function OperationalStripeTestOperator({ canRegister }: { canRegister: boolean }) {
  const [status, setStatus] = useState<Status>('idle');
  const active = useRef(false);
  const busy = status === 'registering' || status === 'verifying';

  async function run(operation: Operation) {
    if (active.current || (operation === 'register' && !canRegister)) return;
    active.current = true;
    setStatus(operation === 'register' ? 'registering' : 'verifying');
    try {
      const response = await fetch(endpoint, {
        method: 'POST', cache: 'no-store', credentials: 'same-origin', redirect: 'error',
        referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(25_000),
        headers: { 'x-calmer-stripe-test-operation': operation },
      });
      const result: unknown = await response.json();
      const expected = operation === 'register' ? 'recorded' : 'verified_test_result';
      if (!result || typeof result !== 'object' || Object.keys(result).length !== 2
        || !('result' in result) || !('payment' in result) || result.payment !== 'not_collected') {
        setStatus('unverified');
      } else if (response.status === 200 && result.result === expected) {
        setStatus(operation === 'register' ? 'recorded' : 'verified');
      } else {
        setStatus(response.status === 404 && result.result === 'unavailable' ? 'unavailable' : 'unverified');
      }
    } catch {
      setStatus('unverified');
    } finally {
      active.current = false;
    }
  }

  return <section aria-label="Test payment controls">
    <p>Use these controls to check an existing test payment. They never collect a payment.</p>
    {canRegister && <button type="button" className="pf-button" disabled={busy}
      onClick={() => void run('register')}>Register existing test payment</button>}
    {' '}
    <button type="button" className="pf-button" disabled={busy}
      onClick={() => void run('verify')}>Verify saved test payment</button>
    {status === 'registering' && <p role="status">Registering the existing test payment…</p>}
    {status === 'verifying' && <p role="status">Checking the saved test payment…</p>}
    {status === 'recorded' && <p role="status">Test payment link saved. No payment was collected.</p>}
    {status === 'verified' && <p role="status">Saved test payment verified. No payment was collected.</p>}
    {status === 'unavailable' && <p role="alert">This test payment isn’t available for this visit.</p>}
    {status === 'unverified' && <p role="alert">Could not confirm the test payment. Nothing was retried automatically.</p>}
  </section>;
}
