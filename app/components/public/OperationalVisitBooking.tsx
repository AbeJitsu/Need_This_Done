'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { z } from 'zod';
import { estimateMeteredVisit, formatVisitPrice, visitMeteredRateVersion } from '@/lib/visit-pricing';
import { visitSandboxCheckoutUrl } from '@/lib/visit-sandbox-checkout-url';
import { formatVisitStart } from '@/lib/visit-scheduling';

const minutes = z.object({ travel: z.number().int().nonnegative(), work: z.number().int().positive() }).strict();
const quoteSchema = z.object({
  suggestionId: z.uuid(), revision: z.number().int().positive(),
  start: z.iso.datetime(), end: z.iso.datetime(), scope: z.string().min(3).max(1000),
  estimateMinutes: minutes, capMinutes: minutes,
  rates: z.object({ version: z.literal(visitMeteredRateVersion),
    travelRateCentsPerMinute: z.number().int().nonnegative(), workRateCentsPerMinute: z.number().int().nonnegative() }).strict(),
  charge: z.literal('disabled'), cardSetup: z.enum(['required', 'test_verified']).optional(),
  cardSetupUnavailable: z.literal(true).optional(),
  simulateCardSetup: z.boolean().optional(),
  stripeTestCardSetup: z.boolean().optional(), stripeTestCardStarted: z.boolean().optional(),
}).strict().refine(q => Date.parse(q.start) < Date.parse(q.end) && q.estimateMinutes.travel <= q.capMinutes.travel
  && q.estimateMinutes.work <= q.capMinutes.work
  && (!q.cardSetupUnavailable || (q.cardSetup === 'required' && q.simulateCardSetup !== true
    && q.stripeTestCardSetup !== true && q.stripeTestCardStarted !== true)));
const simulatedCardResponse = z.object({
  cardSetup: z.literal('test_verified'), revision: z.number().int().positive(), charge: z.literal('disabled'),
}).strict();
const startedStripeCard = z.object({ outcome: z.literal('card_setup_started'), checkoutUrl: z.string() }).strict();
const verifiedStripeCard = z.object({
  outcome: z.literal('card_setup_verified'), cardSetup: z.object({ status: z.literal('test_verified') }).strict(),
}).strict();
type StripeCardAction = 'start_stripe_test_card_setup' | 'verify_stripe_test_card_setup';
type Quote = z.infer<typeof quoteSchema>;
type Alternate = { date: string; time: string };
const cardUnavailableCopy = 'This time isn’t reserved. You can ask for another time while secure card setup is unavailable.';

export default function OperationalVisitBooking({ reference, hostedTestCard = false }: { reference: string; hostedTestCard?: boolean }) {
  const router = useRouter();
  const endpoint = `/api/visit-requests/operational/booking/${encodeURIComponent(reference)}`;
  const [quote, setQuote] = useState<Quote>();
  const [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);
  const [message, setMessage] = useState<{ text: string; error: boolean }>();
  const [stripeCheckout, setStripeCheckout] = useState<{ quoteId: string; url: string }>();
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
        if (hostedTestCard && (parsed.data.stripeTestCardSetup !== true || !parsed.data.cardSetup
          || parsed.data.simulateCardSetup === true)) return;
        if (!controller.signal.aborted) setQuote(parsed.data);
      } catch {
        if (!controller.signal.aborted) setMessage({ text: 'Could not load the visit proposal.', error: true });
      } finally { if (!controller.signal.aborted) setLoading(false); }
    }
    void load();
    return () => controller.abort();
  }, [endpoint, hostedTestCard, reload]);

  async function verifyFictionalCard() {
    if (hostedTestCard || !quote || quote.cardSetupUnavailable || quote.cardSetup !== 'required' || quote.simulateCardSetup !== true || quote.stripeTestCardSetup === true || active.current) return;
    active.current = true;
    setBusy(true);
    setAccepted(false);
    setMessage(undefined);
    try {
      const response = await fetch(endpoint, {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'simulate_card_setup', revision: quote.revision, suggestionId: quote.suggestionId }),
      });
      const result = simulatedCardResponse.safeParse(await response.json());
      if (response.status !== 200 || !result.success || result.data.revision !== quote.revision) throw new Error('Setup unverified');
      setQuote({ ...quote, cardSetup: 'test_verified', simulateCardSetup: false });
      setMessage({ text: 'Fictional card verified. This time has not been reserved.', error: false });
    } catch {
      setQuote({ ...quote, simulateCardSetup: false });
      setMessage({ text: 'Could not verify the fictional card. Refresh to check the saved result. This time has not been reserved.', error: true });
    } finally {
      active.current = false;
      setBusy(false);
    }
  }

  async function manageStripeTestCard(action: StripeCardAction) {
    const starting = action === 'start_stripe_test_card_setup';
    if (!quote || quote.cardSetupUnavailable || quote.cardSetup !== 'required' || quote.stripeTestCardSetup !== true || active.current
      || (!starting && quote.stripeTestCardStarted !== true)) return;
    active.current = true;
    setBusy(true);
    setAccepted(false);
    setMessage(undefined);
    try {
      const response = await fetch(endpoint, {
        method: 'POST', cache: 'no-store', credentials: 'same-origin', redirect: 'error',
        referrerPolicy: 'no-referrer', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, revision: quote.revision, suggestionId: quote.suggestionId }),
      });
      if (response.status !== 200) throw new Error('Setup unavailable');
      const payload: unknown = await response.json();
      if (starting) {
        const parsed = startedStripeCard.safeParse(payload);
        const url = parsed.success ? visitSandboxCheckoutUrl(parsed.data.checkoutUrl) : null;
        if (!url) throw new Error('Setup link unverified');
        setStripeCheckout({ quoteId: quote.suggestionId, url });
        setQuote({ ...quote, stripeTestCardStarted: true });
        return;
      }
      if (!verifiedStripeCard.safeParse(payload).success) throw new Error('Setup unverified');
      setStripeCheckout(undefined);
      setQuote({ ...quote, cardSetup: 'test_verified' });
      setMessage({ text: 'Stripe test card verified. This time has not been reserved.', error: false });
    } catch {
      if (starting) {
        setStripeCheckout(undefined);
        if (quote.stripeTestCardStarted !== true) setQuote({ ...quote, stripeTestCardSetup: false });
      }
      setMessage({ text: starting
        ? 'Could not prepare Stripe test setup. Refresh before trying again. This time has not been reserved.'
        : hostedTestCard ? 'Could not verify Stripe test setup. Finish card setup and return here, or refresh to reload the quote.'
          : 'Could not verify Stripe test setup. Finish test checkout first or refresh to check for a changed quote. This time has not been reserved.',
      error: true });
    } finally {
      active.current = false;
      setBusy(false);
    }
  }

  async function decide(action: 'accept' | 'decline', requestedTime?: Alternate) {
    if (!quote || active.current
      || (hostedTestCard && (action !== 'accept' || quote.cardSetup !== 'test_verified' || quote.stripeTestCardSetup !== true))
      || (action === 'accept' && (!accepted || quote.cardSetup === 'required' || quote.cardSetupUnavailable))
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
        const rejection = await response.json().catch(() => null);
        const unavailable = !hostedTestCard && rejection?.code === 'card_setup_unavailable';
        setStripeCheckout(undefined);
        setQuote({ ...quote, cardSetup: 'required', simulateCardSetup: false, stripeTestCardSetup: false, stripeTestCardStarted: false,
          ...(unavailable ? { cardSetupUnavailable: true as const } : {}),
        });
        keepQuote = true;
        setMessage({ text: unavailable ? cardUnavailableCopy : 'A verified card is required. This time has not been reserved.', error: true });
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
        : action === 'accept' ? (hostedTestCard ? 'Test visit reserved. No payment was taken.' : 'Visit reserved. No payment was taken.') : 'Time declined. No appointment was booked.';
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
  function reloadQuote() {
    setQuote(undefined);
    setMessage(undefined);
    setAccepted(false);
    setStripeCheckout(undefined);
    setShowAlternate(false);
    setAlternate({ date: '', time: '' });
    setLoading(true);
    setReload(previous => previous + 1);
  }

  const result = quote && estimateMeteredVisit(quote.rates, quote.estimateMinutes);
  const cap = quote && estimateMeteredVisit(quote.rates, quote.capMinutes);
  if (loading) return <p role="status">Loading your proposed time…</p>;
  return <>
    {message && <p role={message.error ? 'alert' : 'status'}>{message.text}</p>}
    {quote && result && cap ? <fieldset disabled={busy}>
      <legend>{hostedTestCard ? 'Test card setup for this quote' : 'Review your proposed visit'}</legend>
      <p>{formatVisitStart(quote.start)} to {formatVisitStart(quote.end)} (Eastern).</p>
      <p>Travel estimate: {quote.estimateMinutes.travel} min, {formatVisitPrice(result.travelCents)}. Work estimate: {quote.estimateMinutes.work} min, {formatVisitPrice(result.workCents)}.</p>
      <p>Estimated total {formatVisitPrice(result.totalCents)}. Agreed limit {formatVisitPrice(cap.totalCents)} ({quote.capMinutes.travel} min travel and {quote.capMinutes.work} min work). {quote.cardSetupUnavailable ? 'This quote does not authorize a charge.' : 'This booking does not authorize a charge.'}</p>
      <p className="whitespace-pre-wrap break-words">Visit scope: {quote.scope}</p>
      {(!hostedTestCard || quote.cardSetup === 'test_verified') && !quote.cardSetupUnavailable && <label className="block"><input type="checkbox" disabled={quote.cardSetup === 'required'} checked={accepted} onChange={event => setAccepted(event.target.checked)} /> {hostedTestCard ? 'I agree to reserve this test time and quote without authorizing payment.' : 'I agree to this time and quote without payment authorization.'}</label>}
      {quote.cardSetupUnavailable && <>
        {!message && <p role="status">{cardUnavailableCopy}</p>}
        <button className="pf-button" type="button" onClick={reloadQuote}>Reload quote</button>
      </>}
      {!hostedTestCard && quote.cardSetup === 'required' && !quote.cardSetupUnavailable && <p>A verified card is required before booking. This time is not reserved.</p>}
      {!hostedTestCard && quote.cardSetup === 'required' && quote.simulateCardSetup === true && quote.stripeTestCardSetup !== true && <>
        <p>This is a test only. No card details are needed and this will not reserve the time.</p>
        <button className="pf-button" type="button" onClick={() => { void verifyFictionalCard(); }}>Verify fictional card</button>
      </>}
      {quote.cardSetup === 'required' && quote.stripeTestCardSetup === true && <>
        <p>Use only Stripe test card details on Stripe’s page. No payment will be taken, and this will not reserve the time.</p>
        {quote.stripeTestCardStarted === true ? <>
          {stripeCheckout?.quoteId === quote.suggestionId ? (!busy && <p>
            <a className="pf-text-link" href={stripeCheckout.url} rel="noreferrer">{hostedTestCard ? 'Open Stripe test card setup' : 'Open Stripe test checkout'}</a>
          </p>) : <button className="pf-button" type="button"
            onClick={() => { void manageStripeTestCard('start_stripe_test_card_setup'); }}>{hostedTestCard ? 'Reopen Stripe test card setup' : 'Reopen Stripe test checkout'}</button>}
          <p>{hostedTestCard ? 'Return here after Stripe and check that test card setup was completed.' : 'After returning from Stripe, check card setup before reserving your visit.'}</p>
          <button className="pf-button" type="button" onClick={() => { void manageStripeTestCard('verify_stripe_test_card_setup'); }}>Check card setup</button>
        </> : <button className="pf-button" type="button"
          onClick={() => { void manageStripeTestCard('start_stripe_test_card_setup'); }}>Prepare Stripe test card setup</button>}
      </>}
      {quote.cardSetup === 'test_verified' && <p>Test card setup verified. You won’t be charged.</p>}
      {(!hostedTestCard || quote.cardSetup === 'test_verified') && !quote.cardSetupUnavailable
        && <button className="pf-button" type="button" disabled={!accepted || quote.cardSetup === 'required'}
          onClick={() => { void decide('accept'); }}>{hostedTestCard ? 'Reserve this test time' : 'Reserve this time'}</button>}{' '}
      {!hostedTestCard && <><button className="pf-button" type="button" onClick={() => { void decide('decline'); }}>Decline this time</button>{' '}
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
        </fieldset>}</>}
    </fieldset> : !message && <p>{hostedTestCard ? 'No eligible test quote is available.' : 'No active proposal. Check back after Abe reviews your request.'}</p>}
  </>;
}
