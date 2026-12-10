'use client';

import { useEffect, useRef, useState } from 'react';

const endpoint = '/api/visit-billing/operational-test-card-setup';

type State = 'loading' | 'not_verified' | 'test_setup_verified' | 'saving' | 'unavailable';

async function readSetup(method: 'GET' | 'POST', signal?: AbortSignal) {
  const response = await fetch(endpoint, {
    method, signal: signal ?? AbortSignal.timeout(25_000), cache: 'no-store',
    credentials: 'same-origin', redirect: 'error', referrerPolicy: 'no-referrer',
  });
  if (!response.ok) throw new Error('Test card setup unavailable');
  const result: unknown = await response.json();
  if (!result || typeof result !== 'object' || !('setup' in result) || !('payment' in result)
    || result.payment !== 'not_collected' || (result.setup !== 'not_verified' && result.setup !== 'test_setup_verified')) {
    throw new Error('Unexpected test card setup result');
  }
  return result.setup;
}

export default function OperationalTestCardSetup() {
  const [state, setState] = useState<State>('loading');
  const [check, setCheck] = useState(0);
  const pending = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    void readSetup('GET', controller.signal).then(
      result => { if (!controller.signal.aborted) setState(result); },
      () => { if (!controller.signal.aborted) setState('unavailable'); },
    );
    return () => controller.abort();
  }, [check]);

  async function simulate() {
    if (pending.current || state !== 'not_verified') return;
    pending.current = true;
    setState('saving');
    try {
      const result = await readSetup('POST');
      setState(result === 'test_setup_verified' ? result : 'unavailable');
    } catch {
      setState('unavailable');
    } finally {
      pending.current = false;
    }
  }

  function recheck() {
    setState('loading');
    setCheck(value => value + 1);
  }

  return <section aria-label="Test card status">
    {state === 'loading' && <p role="status">Checking the saved test result…</p>}
    {state === 'saving' && <p role="status">Verifying the simulated setup…</p>}
    {state === 'test_setup_verified' && <p role="status">Simulated card setup verified for this visit. No payment was collected.</p>}
    {state === 'not_verified' && <>
      <p role="status">Test card setup is not verified for this visit.</p>
      <button type="button" className="pf-button pf-button--green" onClick={() => void simulate()}>Simulate test card setup</button>
    </>}
    {state === 'unavailable' && <>
      <p role="alert">Could not confirm the test result. Check the saved status before trying again.</p>
      <button type="button" className="pf-button" onClick={recheck}>Check saved status</button>
    </>}
  </section>;
}
