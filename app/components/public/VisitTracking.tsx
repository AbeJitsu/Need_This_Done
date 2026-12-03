"use client";
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
const labels: Record<string, string> = { received: 'Request received', under_review: 'Under review', declined: 'Declined', accepted: 'Accepted (test)', card_ready: 'Ready for visit (test)', in_progress: 'In progress (test)', completed: 'Completed (test)' };
export default function VisitTracking() {
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const capability = useRef<string | null>(null);
  useEffect(() => {
    let active = true;
    // Preserve the capability in component memory through Strict Mode's
    // effect replay, while removing it from the address bar immediately.
    capability.current ??= window.location.hash.slice(1);
    const [reference, token] = capability.current.split('.');
    window.history.replaceState(window.history.state, '', window.location.pathname);
    if (!reference || !token) { setError('This tracking link is unavailable.'); return; }
    fetch('/api/visit-status', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reference, token }), cache: 'no-store' })
      .then(async result => {
        const body = await result.json();
        if (!active) return;
        if (result.ok && labels[body.status]) setStatus(labels[body.status]);
        else setError('This tracking link is unavailable.');
      }).catch(() => { if (active) setError('This tracking link is unavailable.'); });
    return () => { active = false; };
  }, []);
  return <section className="pf-wrap pf-feature-section"><h1>Your appointment status</h1><p>Local fictional-data test. No actual appointment or payment.</p><p role="status">{status || error || 'Checking status...'}</p><p>Sign in to see appointment details associated with your verified account.</p><Link href="/login?next=/my-visits" className="pf-button pf-button--green">Sign in to see details</Link></section>;
}
