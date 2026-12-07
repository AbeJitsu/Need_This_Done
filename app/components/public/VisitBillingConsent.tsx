'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { CALMER_RATES } from '@/lib/calmer-public';
import { visitBillingTermsVersion, type readTestMeteredOffer } from '@/lib/visit-billing-consent';

import { estimateMeteredVisit, formatVisitPrice } from '@/lib/visit-pricing';

type Props = { reference: string; approvalRevision: number } & (
  | { maximumLaborCents: number; meteredOffer?: never; recorded?: never }
  | { maximumLaborCents?: never; meteredOffer: Pick<NonNullable<ReturnType<typeof readTestMeteredOffer>>,
      'rates' | 'estimateMinutes' | 'capMinutes'>; recorded: boolean }
) & { rehearsal?: { revision: number; readOnly: boolean; onRecorded?: () => void }
};

export default function VisitBillingConsent({ reference, approvalRevision, maximumLaborCents, meteredOffer, recorded, rehearsal }: Props) {
  const router = useRouter();
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  const estimate = meteredOffer ? estimateMeteredVisit(meteredOffer.rates, meteredOffer.estimateMinutes) : null;
  const cap = meteredOffer ? estimateMeteredVisit(meteredOffer.rates, meteredOffer.capMinutes) : null;
  const limit = ((maximumLaborCents ?? 0) / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!agreed || busy || saved || rehearsal?.readOnly) return;
    setBusy(true);
    setError('');
    try {
      const response = await fetch(rehearsal ? '/api/visit-requests/existing-rehearsal/consent' : '/api/visit-billing/consent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify(rehearsal ? { revision: rehearsal.revision, approvalRevision, agreed: true }
          : { reference, approvalRevision, termsVersion: meteredOffer?.rates.version ?? visitBillingTermsVersion, accepted: true }),
      });
      if (!response.ok) {
        setError(response.status === 409 ? 'The visit changed. Refresh to review the current terms.' : 'Consent was not saved. Try again.');
        return;
      }
      const body = await response.json();
      if (body.recorded !== true || (rehearsal && body.testMode !== true)) { setError('Consent was not confirmed. Try again.'); return; }
      setSaved(true);
      if (rehearsal) rehearsal.onRecorded?.();
      else router.refresh();
    } catch { setError('Consent was not confirmed. Try again.'); }
    finally { setBusy(false); }
  }

  if (meteredOffer && (!estimate || !cap)) return <p role="alert">The test quote is unavailable.</p>;
  const summary = meteredOffer && estimate && cap && <>
    <dl>
      <div><dt>Estimated travel</dt><dd>{meteredOffer.estimateMinutes.travel} min · {formatVisitPrice(estimate.travelCents)}</dd></div>
      <div><dt>Estimated time on site</dt><dd>{meteredOffer.estimateMinutes.work} min · {formatVisitPrice(estimate.workCents)}</dd></div>
      <div><dt>Estimated total</dt><dd>{formatVisitPrice(estimate.totalCents)}</dd></div>
      <div><dt>Agreed maximum</dt><dd>{formatVisitPrice(cap.totalCents)} ({meteredOffer.capMinutes.travel} travel min + {meteredOffer.capMinutes.work} on-site min)</dd></div>
    </dl>
    <p>{formatVisitPrice(meteredOffer.rates.travelRateCentsPerMinute)}/min for travel and {formatVisitPrice(meteredOffer.rates.workRateCentsPerMinute)}/min on site. The scheduling buffer and pauses are free. This is a test; saving does not collect a card or charge you.</p>
  </>;
  if (saved || recorded) return <div>{summary}<p role="status">Test payment consent saved. No card or payment was collected.</p></div>;
  if (rehearsal?.readOnly) return <div>{summary}<p>Changes are disabled for this test.</p></div>;
  return (
    <form aria-label="Test payment consent" onSubmit={submit}>
      <h3>Review test payment terms</h3>
      {summary || <p>Saving a card would not charge it. For this visit, the first ${CALMER_RATES.firstHour} would be charged on arrival.
        At checkout, extra labor would cost ${CALMER_RATES.additionalMinute} per completed minute after the first hour,
        up to {limit} total without another agreement. There would be no second charge if nothing is owed.</p>}
      <label><input type="checkbox" checked={agreed} disabled={busy} onChange={event => setAgreed(event.target.checked)} /> I agree to these test payment terms.</label>
      <p><button type="submit" className="pf-button pf-button--green" disabled={!agreed || busy}>{busy ? 'Saving…' : 'Save test payment consent'}</button></p>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}
