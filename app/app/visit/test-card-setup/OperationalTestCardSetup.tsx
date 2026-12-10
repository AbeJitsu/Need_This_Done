'use client';

import { useEffect, useRef, useState } from 'react';

const endpoint = '/api/visit-billing/operational-test-card-setup';

type Checkout = { checkout: 'not_rehearsed' | 'simulated_checkout_verified'; totalCents: number };
type TerminalResult = { terminal: 'nothing_due' | 'no_answer' };
type SavedResult =
  | TerminalResult
  | { setup: 'not_verified' }
  | ({ setup: 'test_setup_verified' } & (Checkout | { checkout?: undefined }));
type State = SavedResult | 'loading' | 'saving_setup' | 'saving_checkout' | 'unavailable';

const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

async function readSetup(method: 'GET' | 'POST', signal?: AbortSignal): Promise<SavedResult> {
  const response = await fetch(endpoint, {
    method, signal: signal ?? AbortSignal.timeout(25_000), cache: 'no-store',
    credentials: 'same-origin', redirect: 'error', referrerPolicy: 'no-referrer',
  });
  if (!response.ok) throw new Error('Test card setup unavailable');
  const result: unknown = await response.json();
  if (!result || typeof result !== 'object' || !('payment' in result) || result.payment !== 'not_collected') {
    throw new Error('Unexpected test card setup result');
  }
  if ('checkout' in result && (result.checkout === 'nothing_due' || result.checkout === 'no_answer')) {
    if (Object.keys(result).length !== 2) throw new Error('Unexpected terminal checkout result');
    return { terminal: result.checkout };
  }
  if (!('setup' in result) || (result.setup !== 'not_verified' && result.setup !== 'test_setup_verified')) {
    throw new Error('Unexpected test card setup result');
  }
  if (!('checkout' in result) && !('totalCents' in result)) {
    if (Object.keys(result).length !== 2) throw new Error('Unexpected test card setup result');
    return result.setup === 'not_verified' ? { setup: 'not_verified' } : { setup: 'test_setup_verified' };
  }
  if (Object.keys(result).length !== 4 || result.setup !== 'test_setup_verified'
    || !('checkout' in result) || !('totalCents' in result)
    || (result.checkout !== 'not_rehearsed' && result.checkout !== 'simulated_checkout_verified')
    || typeof result.totalCents !== 'number' || !Number.isSafeInteger(result.totalCents) || result.totalCents <= 0) {
    throw new Error('Unexpected simulated checkout result');
  }
  return { setup: result.setup, checkout: result.checkout, totalCents: result.totalCents };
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
    if (pending.current || typeof state !== 'object' || 'terminal' in state) return;
    const checkout = state.setup === 'test_setup_verified' && state.checkout === 'not_rehearsed' ? state : null;
    if (state.setup !== 'not_verified' && !checkout) return;
    pending.current = true;
    setState(checkout ? 'saving_checkout' : 'saving_setup');
    try {
      const result = await readSetup('POST');
      if ('terminal' in result) {
        setState(result);
        return;
      }
      const verified = result.setup === 'test_setup_verified'
        && (!checkout || (result.checkout === 'simulated_checkout_verified' && checkout.totalCents === result.totalCents));
      setState(verified ? result : 'unavailable');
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

  const terminal = typeof state === 'object' && 'terminal' in state ? state.terminal : null;
  const saved = typeof state === 'object' && !('terminal' in state) ? state : null;
  return <section aria-label="Test card status">
    {state === 'loading' && <p role="status">Checking the saved test result…</p>}
    {state === 'saving_setup' && <p role="status">Verifying the simulated setup…</p>}
    {state === 'saving_checkout' && <p role="status">Verifying the simulated checkout…</p>}
    {saved?.setup === 'test_setup_verified' && saved.checkout === undefined
      && <p role="status">Simulated card setup verified for this visit. No payment was collected.</p>}
    {saved?.setup === 'test_setup_verified' && saved.checkout === 'not_rehearsed' && <>
      <p role="status">Simulated checkout total: {dollars.format(saved.totalCents / 100)}. No payment will be collected.</p>
      <button type="button" className="pf-button pf-button--green" onClick={() => void simulate()}>Run simulated checkout</button>
    </>}
    {saved?.setup === 'test_setup_verified' && saved.checkout === 'simulated_checkout_verified'
      && <p role="status">Simulated checkout verified: {dollars.format(saved.totalCents / 100)}. No payment was collected.</p>}
    {saved?.setup === 'not_verified' && <>
      <p role="status">Test card setup is not verified for this visit.</p>
      <button type="button" className="pf-button pf-button--green" onClick={() => void simulate()}>Simulate test card setup</button>
    </>}
    {terminal === 'nothing_due' && <p role="status">Nothing is due for this visit. No payment was collected.</p>}
    {terminal === 'no_answer' && <p role="status">We couldn’t connect for this visit. No payment was collected.</p>}
    {state === 'unavailable' && <>
      <p role="alert">Could not confirm the test result. Check the saved status before trying again.</p>
      <button type="button" className="pf-button" onClick={recheck}>Check saved status</button>
    </>}
  </section>;
}
