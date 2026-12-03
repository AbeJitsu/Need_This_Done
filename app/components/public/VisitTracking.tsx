"use client";
import { useEffect, useState } from 'react';
import Link from 'next/link';
const labels: Record<string, string> = { received: 'Request received', under_review: 'Under review', declined: 'Declined', accepted: 'Accepted (test)', card_ready: 'Ready for visit (test)', in_progress: 'In progress (test)', completed: 'Completed (test)' };
export default function VisitTracking() {
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    const [reference, token] = window.location.hash.slice(1).split('.');
    window.history.replaceState(null, '', window.location.pathname);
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
