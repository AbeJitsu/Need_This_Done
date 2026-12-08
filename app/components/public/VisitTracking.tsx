"use client";

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { visitCustomerMeterLabels } from '@/lib/visit-meter';
import { visitReferenceAndToken } from '@/lib/visit-link';

const labels: Record<string, string> = {
  ...visitCustomerMeterLabels,
  received: 'Request received',
  under_review: 'Under review',
  declined: 'Declined',
  accepted: 'Accepted (test)',
  quote_ready: 'Quote ready. Waiting for approval.',
  card_ready: 'Ready for visit (test)',
  in_progress: 'In progress (test)',
  completed: 'Completed (test)',
  canceled: 'Canceled (test)',
};

export default function VisitTracking({ testMode = true }: { testMode?: boolean }) {
  const [message, setMessage] = useState('Checking status...');
  const [elapsedMinutes, setElapsedMinutes] = useState<number | null>(null);
  const [checking, setChecking] = useState(true);
  const [hasLink, setHasLink] = useState(false);
  const [linkUnavailable, setLinkUnavailable] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const capability = useRef<string | null>(null);

  useEffect(() => {
    // Opening a second email link to the same path can change only the URL
    // fragment. The router may keep this component mounted.
    function readEmailLink() {
      const fragment = window.location.hash.slice(1);
      if (!fragment) return;
      capability.current = fragment;
      setElapsedMinutes(null);
      setLinkUnavailable(false);
      setChecking(true);
      setRefresh(previous => previous + 1);
    }
    window.addEventListener('hashchange', readEmailLink);
    return () => window.removeEventListener('hashchange', readEmailLink);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Keep the capability only in this tab's component memory, including
    // through Strict Mode's effect replay; a reload requires reopening the link.
    const fragment = window.location.hash.slice(1);
    if (fragment || capability.current === null) capability.current = fragment;
    const match = visitReferenceAndToken.exec(capability.current);
    if (fragment) {
      // Strip the capability without asking Next's patched history method
      // to navigate/remount this screen and discard its in-memory token.
      History.prototype.replaceState.call(window.history, window.history.state, '', window.location.pathname);
    }
    if (!match) {
      setHasLink(false);
      setElapsedMinutes(null);
      setLinkUnavailable(Boolean(capability.current));
      setMessage(capability.current ? 'This tracking link is unavailable.'
        : 'Open the private link from your email to check your appointment status.');
      setChecking(false);
      return;
    }
    const [, reference, token] = match;
    setHasLink(true);
    async function check() {
      try {
        const result = await fetch('/api/visit-status', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ reference, token }),
          cache: 'no-store',
          signal: controller.signal,
        });
        const body = await result.json();
        if (controller.signal.aborted) return;
        if (result.ok && typeof body.status === 'string' && Object.prototype.hasOwnProperty.call(labels, body.status)) {
          setLinkUnavailable(false);
          setMessage(testMode ? labels[body.status] : labels[body.status].replace(/ \(test\)$/, ''));
          const minutes = Number.isInteger(body.elapsedMinutes) && body.elapsedMinutes >= 0 ? body.elapsedMinutes : null;
          setElapsedMinutes(minutes);
          if (['in_progress', 'on_my_way', 'arrived', 'with_customer', 'paused'].includes(body.status) && minutes !== null) timer = setTimeout(() => { void check(); }, 30_000);
        } else {
          setElapsedMinutes(null);
          const unavailable = result.status === 404;
          setLinkUnavailable(unavailable);
          if (unavailable) setHasLink(false);
          setMessage(unavailable ? 'This tracking link is unavailable.' : 'Status could not be checked. Try again.');
        }
      } catch {
        if (!controller.signal.aborted) {
          setElapsedMinutes(null);
          setMessage('Status could not be checked. Try again.');
        }
      } finally {
        if (!controller.signal.aborted) setChecking(false);
      }
    }
    void check();
    return () => {
      controller.abort();
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [refresh, testMode]);

  return (
    <section className="pf-wrap pf-feature-section">
      <h1>Your appointment status</h1>
      {testMode && <p>Local fictional-data test. No actual appointment or payment.</p>}
      <p role="status">{checking ? 'Checking status...' : message}</p>
      {elapsedMinutes !== null && (
        <p><strong>{['Completed (test)', visitCustomerMeterLabels.visit_ended, visitCustomerMeterLabels.no_answer].includes(message) ? 'Total time:' : 'Time so far:'}</strong> {elapsedMinutes === 0 ? 'Less than a minute' : elapsedMinutes + (elapsedMinutes === 1 ? ' minute' : ' minutes')}</p>
      )}
      {hasLink && (
        <button
          type="button"
          className="pf-button pf-button--green"
          disabled={checking}
          onClick={() => {
            setChecking(true);
            setRefresh(previous => previous + 1);
          }}
        >
          Check status again
        </button>
      )}
      <p>{linkUnavailable ? (testMode ? 'If you already linked this test visit, sign in to My Appointments to get a new status link.' : 'If you already linked this visit, sign in to My Appointments to check for updates.')
        : 'Sign in to see appointment details associated with your verified account.'}</p>
      <Link href="/login?next=/my-visits" className="pf-button pf-button--green">Sign in to see details</Link>
    </section>
  );
}
