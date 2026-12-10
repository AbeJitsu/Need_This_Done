'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { z } from 'zod';
import { estimateMeteredVisit, formatVisitPrice, visitMeteredRateVersion } from '@/lib/visit-pricing';
import { formatVisitStart } from '@/lib/visit-scheduling';

const minutes = z.object({ travel: z.number().int().nonnegative(), work: z.number().int().positive() }).strict();
const quoteSchema = z.object({
  suggestionId: z.uuid(), revision: z.number().int().positive(),
  start: z.iso.datetime(), end: z.iso.datetime(), scope: z.string().min(3).max(1000),
  estimateMinutes: minutes, capMinutes: minutes,
  rates: z.object({ version: z.literal(visitMeteredRateVersion),
    travelRateCentsPerMinute: z.number().int().nonnegative(), workRateCentsPerMinute: z.number().int().nonnegative() }).strict(),
  charge: z.literal('disabled'), cardSetup: z.enum(['required', 'test_verified']).optional(),
}).strict().refine(q => Date.parse(q.start) < Date.parse(q.end) && q.estimateMinutes.travel <= q.capMinutes.travel
  && q.estimateMinutes.work <= q.capMinutes.work);
type Quote = z.infer<typeof quoteSchema>;
type Alternate = { date: string; time: string };

export default function OperationalVisitBooking({ reference }: { reference: string }) {
  const router = useRouter();
  const endpoint = `/api/visit-requests/operational/booking/${encodeURIComponent(reference)}`;
  const [quote, setQuote] = useState<Quote>();
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<{ text: string; error: boolean }>();
  const [accepted, setAccepted] = useState(false);
  const [showAlternate, setShowAlternate] = useState(false);
  const [alternate, setAlternate] = useState<Alternate>({ date: '', time: '' });
  const [busy, setBusy] = useState(false);
  const active = useRef(false);
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(endpoint, { cache: 'no-store', signal: controller.signal });
        if (response.status === 404) return;
        if (!response.ok) throw new Error('Quote unavailable');
        const parsed = quoteSchema.safeParse(await response.json());
        if (!parsed.success) throw new Error('Quote unavailable');
        if (!controller.signal.aborted) setQuote(parsed.data);
      } catch {
        if (!controller.signal.aborted) setMessage({ text: 'Could not load the visit proposal.', error: true });
      } finally { if (!controller.signal.aborted) setLoading(false); }
    }
    void load();
    return () => controller.abort();
  }, [endpoint]);

  async function decide(action: 'accept' | 'decline', requestedTime?: Alternate) {
    if (!quote || active.current || (action === 'accept' && (!accepted || quote.cardSetup === 'required'))
      || (requestedTime && (!requestedTime.date || !requestedTime.time))) return;
    active.current = true;
    setBusy(true);
    setMessage(undefined);
    let keepQuote = false;
    try {
      const response = await fetch(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, revision: quote.revision, suggestionId: quote.suggestionId,
          ...(action === 'accept' ? { termsVersion: quote.rates.version, acceptNoChargeTerms: true } : {}),
          ...(requestedTime ? { alternate: requestedTime } : {}) }),
      });
      if (action === 'accept' && response.status === 428) {
        setQuote({ ...quote, cardSetup: 'required' });
        keepQuote = true;
        setMessage({ text: 'A verified card is required. This time has not been reserved.', error: true });
        return;
      }
      if (requestedTime && response.status === 400) {
        keepQuote = true;
        setMessage({ text: 'Choose a valid future date and time (Eastern).', error: true });
        return;
      }
      const body = await response.json();
      if (!response.ok || body?.booked !== (action === 'accept')
        || body?.revision !== quote.revision + 1 || body?.charge !== 'disabled'
        || (requestedTime && body?.alternateRequested !== true)) throw new Error('Decision unverified');
      const text = requestedTime ? 'Your preferred time was saved for review. No appointment was booked.'
        : action === 'accept' ? 'Visit reserved. No payment was taken.' : 'Time declined. No appointment was booked.';
      setMessage({ text, error: false });
      router.refresh();
    } catch {
      setMessage({ text: 'Could not verify your choice. Refresh before trying again.', error: true });
    } finally {
      if (!keepQuote) setQuote(undefined);
      setAccepted(false);
      active.current = false;
      setBusy(false);
    }
  }
  const result = quote && estimateMeteredVisit(quote.rates, quote.estimateMinutes);
  const cap = quote && estimateMeteredVisit(quote.rates, quote.capMinutes);
  if (loading) return <p role="status">Loading your proposed time…</p>;
  return <>
    {message && <p role={message.error ? 'alert' : 'status'}>{message.text}</p>}
    {quote && result && cap ? <fieldset disabled={busy}>
      <legend>Review your proposed visit</legend>
      <p>{formatVisitStart(quote.start)} to {formatVisitStart(quote.end)} (Eastern).</p>
      <p>Travel estimate: {quote.estimateMinutes.travel} min, {formatVisitPrice(result.travelCents)}. Work estimate: {quote.estimateMinutes.work} min, {formatVisitPrice(result.workCents)}.</p>
      <p>Estimated total {formatVisitPrice(result.totalCents)}. Agreed limit {formatVisitPrice(cap.totalCents)} ({quote.capMinutes.travel} min travel and {quote.capMinutes.work} min work). This booking does not authorize a charge.</p>
      <p className="whitespace-pre-wrap break-words">Visit scope: {quote.scope}</p>
      <label className="block"><input type="checkbox" checked={accepted} onChange={event => setAccepted(event.target.checked)} /> I agree to this time and quote without payment authorization.</label>
      {quote.cardSetup === 'required' && <p>A verified card is required before booking. This time is not reserved.</p>}
      {quote.cardSetup === 'test_verified' && <p>Test card setup verified. You won’t be charged.</p>}
      <button className="pf-button" type="button" disabled={!accepted || quote.cardSetup === 'required'} onClick={() => { void decide('accept'); }}>Reserve this time</button>{' '}
      <button className="pf-button" type="button" onClick={() => { void decide('decline'); }}>Decline this time</button>{' '}
      {!showAlternate ? <button className="pf-button" type="button" onClick={() => setShowAlternate(true)}>Request another time</button>
        : <fieldset>
          <legend>Choose a preferred date and time</legend>
          <p>This is a request, not an appointment.</p>
          <label className="block">Preferred date (Eastern)
            <input type="date" required value={alternate.date} onChange={event => setAlternate({ ...alternate, date: event.target.value })} />
          </label>
          <label className="block">Preferred time (Eastern)
            <input type="time" required value={alternate.time} onChange={event => setAlternate({ ...alternate, time: event.target.value })} />
          </label>
          <button className="pf-button" type="button" disabled={!alternate.date || !alternate.time}
            onClick={() => { void decide('decline', alternate); }}>Send preferred time</button>
        </fieldset>}
    </fieldset> : !message && <p>No active proposal. Check back after Abe reviews your request.</p>}
  </>;
}
