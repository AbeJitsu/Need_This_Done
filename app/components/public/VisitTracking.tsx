"use client";

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';

const labels: Record<string, string> = {
  received: 'Request received',
  under_review: 'Under review',
  declined: 'Declined',
  accepted: 'Accepted (test)',
  card_ready: 'Ready for visit (test)',
  in_progress: 'In progress (test)',
  completed: 'Completed (test)',
  canceled: 'Canceled (test)',
};

export default function VisitTracking() {
  const [message, setMessage] = useState('Checking status...');
  const [checking, setChecking] = useState(true);
  const [hasLink, setHasLink] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const capability = useRef<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    // Keep the capability only in this tab's component memory, including
    // through Strict Mode's effect replay; a reload requires reopening the link.
    capability.current ??= window.location.hash.slice(1);
    const [reference, token] = capability.current.split('.');
    window.history.replaceState(window.history.state, '', window.location.pathname);
    if (!reference || !token) {
      setMessage('Open the private link from your message to check your appointment status.');
      setChecking(false);
      return;
    }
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
          setMessage(labels[body.status]);
        } else {
          setMessage('This tracking link is unavailable.');
        }
      } catch {
        if (!controller.signal.aborted) setMessage('Status could not be checked. Try again.');
      } finally {
        if (!controller.signal.aborted) setChecking(false);
      }
    }
    void check();
    return () => controller.abort();
  }, [refresh]);

  return (
    <section className="pf-wrap pf-feature-section">
      <h1>Your appointment status</h1>
      <p>Local fictional-data test. No actual appointment or payment.</p>
      <p role="status">{checking ? 'Checking status...' : message}</p>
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
      <p>Sign in to see appointment details associated with your verified account.</p>
      <Link href="/login?next=/my-visits" className="pf-button pf-button--green">Sign in to see details</Link>
    </section>
  );
}
