'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { CALMER_RATES } from '@/lib/calmer-public';
import { visitBillingTermsVersion } from '@/lib/visit-billing-consent';

export default function VisitBillingConsent({ reference, approvalRevision, maximumLaborCents }: {
  reference: string; approvalRevision: number; maximumLaborCents: number;
}) {
  const router = useRouter();
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  const limit = (maximumLaborCents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!agreed || busy || saved) return;
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/visit-billing/consent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify({ reference, approvalRevision, termsVersion: visitBillingTermsVersion, accepted: true }),
      });
      if (!response.ok) {
        setError(response.status === 409 ? 'The visit changed. Refresh to review the current terms.' : 'Consent was not saved. Try again.');
        return;
      }
      const body = await response.json();
      if (body.recorded !== true) { setError('Consent was not confirmed. Try again.'); return; }
      setSaved(true);
      router.refresh();
    } catch { setError('Consent was not confirmed. Try again.'); }
    finally { setBusy(false); }
  }

  if (saved) return <p role="status">Test payment consent saved. No card or payment was collected.</p>;
  return (
    <form aria-label="Test payment consent" onSubmit={submit}>
      <h3>Review test payment terms</h3>
      <p>Saving a card would not charge it. For this visit, the first ${CALMER_RATES.firstHour} would be charged on arrival.
        At checkout, extra labor would cost ${CALMER_RATES.additionalMinute} per completed minute after the first hour,
        up to {limit} total without another agreement. There would be no second charge if nothing is owed.</p>
      <label><input type="checkbox" checked={agreed} disabled={busy} onChange={event => setAgreed(event.target.checked)} /> I agree to these test payment terms.</label>
      <p><button type="submit" className="pf-button pf-button--green" disabled={!agreed || busy}>{busy ? 'Saving…' : 'Save test payment consent'}</button></p>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}
