'use client';

import { useEffect, useRef, useState } from 'react';

const endpoint = '/api/visit-billing/operational-test-card-setup';

type Checkout = { checkout: 'not_rehearsed' | 'test_checkout_staged' | 'simulated_checkout_verified'; totalCents: number };
type CheckoutStep = 'stage' | 'verify';
type TerminalResult = { terminal: 'nothing_due' | 'no_answer' };
type SavedResult =
  | TerminalResult
  | { setup: 'not_verified' }
  | ({ setup: 'test_setup_verified' } & (Checkout | { checkout?: undefined }));
type State = SavedResult | 'loading' | 'saving_setup' | 'staging_checkout' | 'saving_checkout' | 'unavailable';

const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

async function readSetup(method: 'GET' | 'POST', signal?: AbortSignal, step?: CheckoutStep): Promise<SavedResult> {
  const response = await fetch(endpoint, {
    method, signal: signal ?? AbortSignal.timeout(25_000), cache: 'no-store',
    credentials: 'same-origin', redirect: 'error', referrerPolicy: 'no-referrer',
    ...(step ? { headers: { 'x-calmer-local-checkout-step': step } } : {}),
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
    || (result.checkout !== 'not_rehearsed' && result.checkout !== 'test_checkout_staged' && result.checkout !== 'simulated_checkout_verified')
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
    const checkout = state.setup === 'test_setup_verified'
      && (state.checkout === 'not_rehearsed' || state.checkout === 'test_checkout_staged') ? state : null;
    if (state.setup !== 'not_verified' && !checkout) return;
    const step = checkout && (checkout.checkout === 'not_rehearsed' ? 'stage' : 'verify');
    pending.current = true;
    setState(step === 'stage' ? 'staging_checkout' : step === 'verify' ? 'saving_checkout' : 'saving_setup');
    try {
      const result = await readSetup('POST', undefined, step || undefined);
      if ('terminal' in result) {
        setState(result);
        return;
      }
      const verified = result.setup === 'test_setup_verified'
        && (checkout
          ? result.checkout === (step === 'stage' ? 'test_checkout_staged' : 'simulated_checkout_verified')
            && checkout.totalCents === result.totalCents
          : result.checkout === undefined);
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
    {state === 'staging_checkout' && <p role="status">Saving the test checkout attempt…</p>}
    {state === 'saving_checkout' && <p role="status">Verifying the simulated checkout…</p>}
    {saved?.setup === 'test_setup_verified' && saved.checkout === undefined
      && <p role="status">Simulated card setup verified for this visit. No payment was collected.</p>}
    {saved?.setup === 'test_setup_verified' && saved.checkout === 'not_rehearsed' && <>
      <p role="status">Simulated checkout total: {dollars.format(saved.totalCents / 100)}. No payment will be collected.</p>
      <button type="button" className="pf-button pf-button--green" onClick={() => void simulate()}>Prepare test checkout</button>
    </>}
    {saved?.setup === 'test_setup_verified' && saved.checkout === 'test_checkout_staged' && <>
      <p role="status">Test checkout attempt saved: {dollars.format(saved.totalCents / 100)}. No payment was collected.</p>
      <button type="button" className="pf-button pf-button--green" onClick={() => void simulate()}>Simulate test checkout</button>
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
