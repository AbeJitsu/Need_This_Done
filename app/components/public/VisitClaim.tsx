'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { operationalClaimRehearsalQuery, operationalClaimRehearsalValue, visitReferenceAndToken } from '@/lib/visit-link';

type State = 'missing' | 'ready' | 'working' | 'sign-in' | 'unavailable' | 'retry' | 'linked';

export default function VisitClaim({ testMode = true }: { testMode?: boolean }) {
  const [state, setState] = useState<State>('missing');
  const capability = useRef<{ reference: string; token: string; rehearsal?: typeof operationalClaimRehearsalValue } | null>(null);
  const pending = useRef<AbortController | null>(null);

  useEffect(() => {
    function readInvitation() {
      const fragment = window.location.hash.slice(1);
      if (!fragment) return;
      const operational = testMode && new URLSearchParams(window.location.search)
        .get(operationalClaimRehearsalQuery) === operationalClaimRehearsalValue;
      History.prototype.replaceState.call(window.history, window.history.state, '', window.location.pathname);
      pending.current?.abort();
      pending.current = null;
      const match = visitReferenceAndToken.exec(fragment);
      capability.current = match ? { reference: match[1], token: match[2], ...(operational ? { rehearsal: operationalClaimRehearsalValue } : {}) } : null;
      setState(match ? 'ready' : 'missing');
    }
    // Keep the capability in memory only. Opening another email link in this
    // tab can change just the fragment and leave this component mounted.
    window.addEventListener('hashchange', readInvitation);
    readInvitation();
    return () => {
      window.removeEventListener('hashchange', readInvitation);
      pending.current?.abort();
    };
  }, [testMode]);

  async function linkVisit() {
    if (pending.current || !capability.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setState('working');
    try {
      const result = await fetch('/api/visit-claims', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(capability.current),
        cache: 'no-store',
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (result.ok) {
        capability.current = null;
        setState('linked');
      } else if (result.status === 401) setState('sign-in');
      else if (result.status === 404) setState('unavailable');
      else setState('retry');
    } catch {
      if (!controller.signal.aborted) setState('retry');
    } finally {
      if (pending.current === controller) pending.current = null;
    }
  }

  const messages: Record<State, string> = {
    missing: testMode ? 'Open the private invitation link from the simulated email.' : 'Open the private invitation link from your email.',
    ready: 'Use the same email address you used to request the visit.',
    working: 'Linking your visit…',
    'sign-in': 'Sign in in a new tab, then come back here and select Link my visit.',
    unavailable: 'This invitation isn’t available. It may have expired, already been used, or belong to a different account.',
    retry: 'We couldn’t check your invitation. Try again.',
    linked: 'Your visit is linked.',
  };
  return (
    <section className="pf-wrap pf-feature-section">
      <h1>Link your appointment</h1>
      {testMode && <p>Local fictional-data test. No real email or appointment.</p>}
      <p role="status">{messages[state]}</p>
      {state === 'linked' ? (
        <Link href="/my-visits">See my appointments</Link>
      ) : state !== 'missing' && (
        <>
          <button type="button" className="pf-button pf-button--green" disabled={state === 'working'} onClick={() => { void linkVisit(); }}>Link my visit</button>
          <p><Link href="/login?next=/my-visits" target="_blank" rel="noopener noreferrer" prefetch={false}>Sign in in a new tab</Link></p>
        </>
      )}
      <Link href="/visit">I only want to check my visit status</Link>
    </section>
  );
}
