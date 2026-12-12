'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { z } from 'zod';
import { estimateMeteredVisit, formatVisitPrice, visitBookingHoldPolicy, visitMeteredRateVersion } from '@/lib/visit-pricing';
import { visitSandboxCheckoutUrl } from '@/lib/visit-sandbox-checkout-url';
import { stripeLiveHoldIssuerVerificationResult, stripeTestHoldIssuerVerificationResult, visitTotalReviewTermsVersion } from '@/lib/visit-payment-review';
import { formatVisitStart } from '@/lib/visit-scheduling';

const minutes = z.object({ travel: z.number().int().nonnegative(), work: z.number().int().positive() }).strict();
const quoteSchema = z.object({
  suggestionId: z.uuid(), revision: z.number().int().positive(),
  start: z.iso.datetime(), end: z.iso.datetime(), scope: z.string().min(3).max(1000),
  estimateMinutes: minutes, capMinutes: minutes,
  rates: z.object({ version: z.literal(visitMeteredRateVersion),
    travelRateCentsPerMinute: z.number().int().nonnegative(), workRateCentsPerMinute: z.number().int().nonnegative() }).strict(),
  charge: z.literal('disabled'), cardSetup: z.enum(['required', 'test_verified', 'verified']).optional(),
  cardSetupUnavailable: z.literal(true).optional(),
  simulateCardSetup: z.boolean().optional(),
  fictionalBookingHold: z.object({ amountCents: z.literal(visitBookingHoldPolicy.amountCents),
    version: z.literal(visitBookingHoldPolicy.version) }).strict().optional(),
  stripeTestCardSetup: z.boolean().optional(), stripeTestCardStarted: z.boolean().optional(),
  ordinaryStripeTestCardSetup: z.literal(true).optional(), ordinaryStripeTestCardStarted: z.literal(true).optional(),
  ordinaryStripeTestAccepted: z.literal(true).optional(),
  ordinaryStripeTestBookingHold: z.object({
    amountCents: z.literal(visitBookingHoldPolicy.amountCents), version: z.literal(visitBookingHoldPolicy.version),
    consentSaved: z.boolean(), attemptRecorded: z.boolean(),
  }).strict().refine(hold => !hold.attemptRecorded || hold.consentSaved).optional(),
  ordinaryLiveCardSetup: z.literal(true).optional(), ordinaryLiveCardStarted: z.literal(true).optional(),
  ordinaryLiveReservation: z.literal(true).optional(),
  ordinaryLiveBookingHold: z.object({
    amountCents: z.literal(visitBookingHoldPolicy.amountCents), version: z.literal(visitBookingHoldPolicy.version),
    attemptRecorded: z.boolean(),
  }).strict().optional(),
  reviewTermsVersion: z.literal(visitTotalReviewTermsVersion).optional(),
}).strict().refine(q => Date.parse(q.start) < Date.parse(q.end) && q.estimateMinutes.travel <= q.capMinutes.travel
  && q.estimateMinutes.work <= q.capMinutes.work
  && (!q.cardSetupUnavailable || (q.cardSetup === 'required' && q.simulateCardSetup !== true
    && q.stripeTestCardSetup !== true && q.stripeTestCardStarted !== true && !q.ordinaryStripeTestCardSetup))
  && (!(q.ordinaryLiveCardStarted || q.ordinaryLiveReservation || q.cardSetup === 'verified') || q.ordinaryLiveCardSetup)
  && (!q.fictionalBookingHold || (q.simulateCardSetup === true && (q.cardSetup === 'required' || q.cardSetup === 'test_verified')
    && !q.ordinaryLiveCardSetup && !q.ordinaryStripeTestCardSetup && !q.stripeTestCardSetup))
  && (!q.reviewTermsVersion || (q.ordinaryLiveCardSetup && q.ordinaryLiveReservation))
  && (!q.ordinaryLiveBookingHold || Boolean(q.reviewTermsVersion))
  && (!q.ordinaryLiveCardSetup || ((q.cardSetup === 'required' || q.cardSetup === 'verified') && !q.cardSetupUnavailable
    && !q.ordinaryStripeTestCardSetup && !q.ordinaryStripeTestCardStarted && !q.ordinaryStripeTestAccepted
    && !q.simulateCardSetup && !q.stripeTestCardSetup && !q.stripeTestCardStarted))
  && (!q.ordinaryStripeTestCardStarted || q.ordinaryStripeTestCardSetup)
  && (!q.ordinaryStripeTestBookingHold || (q.ordinaryStripeTestCardSetup && (!q.ordinaryStripeTestBookingHold.consentSaved || q.cardSetup === 'test_verified')))
  && (!q.ordinaryStripeTestAccepted || (q.ordinaryStripeTestCardSetup && q.cardSetup === 'test_verified'))
  && (!q.ordinaryStripeTestCardSetup || (Boolean(q.cardSetup) && !q.cardSetupUnavailable
    && q.simulateCardSetup !== true && q.stripeTestCardSetup !== true && q.stripeTestCardStarted !== true)));
const simulatedCardResponse = z.object({
  cardSetup: z.literal('test_verified'), revision: z.number().int().positive(), charge: z.literal('disabled'),
}).strict();
const startedStripeCard = z.object({ outcome: z.literal('card_setup_started'), checkoutUrl: z.string() }).strict();
const startedLiveCard = startedStripeCard.extend({ charge: z.literal('disabled') });
const verifiedLiveCard = z.object({
  outcome: z.literal('card_setup_verified'), cardSetup: z.object({ status: z.literal('verified') }).strict(),
  charge: z.literal('disabled'),
}).strict();
const verifiedStripeCard = z.object({
  outcome: z.literal('card_setup_verified'), cardSetup: z.object({ status: z.literal('test_verified') }).strict(),
}).strict();
const testAvailabilityResponse = z.object({
  outcome: z.enum(['test_availability_checked', 'test_quote_accepted']), revision: z.number().int().positive(),
  reserved: z.literal(false), charge: z.literal('disabled'),
}).strict();
const testHoldResponse = z.object({
  outcome: z.enum(['test_hold_consent_saved', 'test_hold_verified', 'test_hold_bank_verification_required', 'test_hold_needs_review', 'test_hold_expired']),
  revision: z.number().int().positive(), amountCents: z.literal(visitBookingHoldPolicy.amountCents),
  reserved: z.literal(false), charge: z.literal('disabled'),
  expiredGeneration: z.number().int().positive().max(Number.MAX_SAFE_INTEGER - 1).optional(),
}).strict().refine(result => (result.outcome === 'test_hold_expired') === (result.expiredGeneration !== undefined));
const liveHoldResponse = z.object({
  outcome: z.enum(['live_hold_verified', 'live_hold_bank_verification_required', 'live_hold_needs_review',
    'live_hold_expired', 'live_hold_awaiting_authorization']),
  revision: z.number().int().positive(), amountCents: z.literal(visitBookingHoldPolicy.amountCents),
  reserved: z.literal(false),
}).strict();
type Quote = z.infer<typeof quoteSchema>;
type Alternate = { date: string; time: string };
async function requestHold(endpoint: string, quote: Quote, action: string, extra: object = {}) {
  const response = await fetch(endpoint, { method: 'POST', cache: 'no-store', credentials: 'same-origin',
    redirect: 'error', referrerPolicy: 'no-referrer', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, revision: quote.revision, suggestionId: quote.suggestionId, ...extra }),
  });
  return response.ok ? await response.json() : null;
}
const cardUnavailableCopy = 'This time isn’t reserved. You can ask for another time while secure card setup is unavailable.';

export default function OperationalVisitBooking({ reference, hostedTestCard = false }: { reference: string; hostedTestCard?: boolean }) {
  const router = useRouter();
  const endpoint = `/api/visit-requests/operational/booking/${encodeURIComponent(reference)}`;
  const [quote, setQuote] = useState<Quote>();
  const [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);
  const [message, setMessage] = useState<{ text: string; error: boolean }>();
  const [stripeCheckout, setStripeCheckout] = useState<{ quoteId: string; url: string }>();
  const [agreeToHold, setAgreeToHold] = useState(false);
  const [testHoldStatus, setTestHoldStatus] = useState<z.infer<typeof testHoldResponse>['outcome']>();
  const [liveHoldStatus, setLiveHoldStatus] = useState<z.infer<typeof liveHoldResponse>['outcome']>();
  const [expiredGeneration, setExpiredGeneration] = useState<number>();
  const [ordinarySetupNeedsReload, setOrdinarySetupNeedsReload] = useState(false);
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

  async function checkTestAvailability(acceptTest = false) {
    if (hostedTestCard || !quote?.ordinaryStripeTestCardSetup || quote.cardSetup !== 'test_verified' || (acceptTest && (quote.ordinaryStripeTestAccepted
      || (quote.ordinaryStripeTestBookingHold && testHoldStatus !== 'test_hold_verified'))) || active.current) return;
    active.current = true;
    setBusy(true);
    setMessage(undefined);
    try {
      const response = await fetch(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: acceptTest ? 'accept_ordinary_stripe_test_quote' : 'check_ordinary_stripe_test_availability',
          revision: quote.revision, suggestionId: quote.suggestionId,
          ...(acceptTest ? { acceptNoChargeTerms: true, termsVersion: quote.rates.version } : {}) }),
      });
      const result = response.ok ? testAvailabilityResponse.safeParse(await response.json()) : null;
      if (!result?.success || result.data.revision !== quote.revision
        || result.data.outcome !== (acceptTest ? 'test_quote_accepted' : 'test_availability_checked')) throw new Error('Test result unconfirmed');
      if (acceptTest) setQuote({ ...quote, ordinaryStripeTestAccepted: true });
      else setMessage({ text: 'This time passed the availability check. It was not reserved and no payment was taken.', error: false });
    } catch {
      setMessage({ text: 'Could not verify the test card and this time together. Refresh to check the current quote.', error: true });
    } finally {
      active.current = false;
      setBusy(false);
    }
  }

  async function checkTestHold(readOnly: boolean, verifyBank = false, renew = false) {
    const hold = quote?.ordinaryStripeTestBookingHold;
    if (!quote || !hold || hostedTestCard || quote.cardSetup !== 'test_verified' || active.current || (readOnly && !hold.consentSaved)
      || (verifyBank && (!readOnly || testHoldStatus !== 'test_hold_bank_verification_required'))
      || (renew && (!readOnly || !expiredGeneration || testHoldStatus !== 'test_hold_expired'))
      || (!readOnly && (hold.attemptRecorded || (!hold.consentSaved && !agreeToHold)))) return;
    active.current = true;
    setBusy(true);
    setMessage(undefined);
    const send = (action: string, extra?: object) => requestHold(endpoint, quote, action, extra);
    const readResult = async (action: string, extra: object = {}) => {
      const result = testHoldResponse.safeParse(await send(action, extra));
      if (!result.success || result.data.revision !== quote.revision || result.data.amountCents !== hold.amountCents) throw Error('Unverified test hold');
      return result.data;
    };
    try {
      if (!readOnly && !hold.consentSaved) {
        const consent = await readResult('authorize_ordinary_stripe_test_booking_hold', { amountCents: hold.amountCents,
          holdTermsVersion: hold.version, acceptTestBookingHold: true, renewAfterExpiry: true });
        if (consent.outcome !== 'test_hold_consent_saved') throw Error('Consent not verified');
        setQuote({ ...quote, ordinaryStripeTestBookingHold: { ...hold, consentSaved: true } });
      }
      if (verifyBank) {
        const handoff = stripeTestHoldIssuerVerificationResult.safeParse(await send('start_ordinary_stripe_test_hold_bank_verification'));
        if (!handoff.success || handoff.data.revision !== quote.revision || handoff.data.amountCents !== hold.amountCents) {
          throw Error('Bank verification unavailable');
        }
        const { runVisitBankVerification } = await import('@/lib/stripe-visit-bank-verification');
        // A closed or successful Stripe dialog is not proof. Always reread the saved hold.
        await runVisitBankVerification(handoff.data).catch(() => {});
      }
      const result = renew ? await readResult('renew_ordinary_stripe_test_booking_hold', { expiredGeneration })
        : await readResult(readOnly ? 'read_ordinary_stripe_test_booking_hold' : 'start_ordinary_stripe_test_booking_hold');
      if (result.outcome === 'test_hold_consent_saved') throw Error('Test hold not verified');
      setTestHoldStatus(result.outcome);
      setExpiredGeneration(result.expiredGeneration);
      setQuote({ ...quote, ordinaryStripeTestBookingHold: { ...hold, consentSaved: true, attemptRecorded: true } });
    } catch {
      setTestHoldStatus('test_hold_needs_review');
      setExpiredGeneration(undefined);
      setMessage({ text: 'Could not verify the test hold. Reload the quote to check its status. No appointment was reserved.', error: true });
    } finally {
      active.current = false;
      setBusy(false);
    }
  }

  async function checkLiveHold(action: 'place' | 'check' | 'bank') {
    const hold = quote?.ordinaryLiveBookingHold;
    if (!quote || !hold || hostedTestCard || quote.cardSetup !== 'verified' || active.current
      || (action === 'place' && (!agreeToHold || hold.attemptRecorded || liveHoldStatus))
      || (action === 'bank' && liveHoldStatus !== 'live_hold_bank_verification_required')) return;
    active.current = true;
    setBusy(true);
    setMessage(undefined);
    try {
      if (action === 'bank') {
        const handoff = stripeLiveHoldIssuerVerificationResult.safeParse(
          await requestHold(endpoint, quote, 'verify_ordinary_live_booking_hold_with_bank'));
        if (!handoff.success || handoff.data.revision !== quote.revision || handoff.data.amountCents !== hold.amountCents) {
          throw new Error('Unverified bank prompt');
        }
        const { runVisitBankVerification } = await import('@/lib/stripe-visit-bank-verification');
        await runVisitBankVerification(handoff.data).catch(() => {});
      }
      const result = liveHoldResponse.safeParse(await requestHold(endpoint, quote, action === 'place'
        ? 'authorize_ordinary_live_booking_hold' : 'read_ordinary_live_booking_hold',
      action === 'place' ? { holdConsent: { amountCents: hold.amountCents, policyVersion: hold.version, renewAfterExpiry: true } } : {}));
      if (!result.success || result.data.revision !== quote.revision || result.data.amountCents !== hold.amountCents) {
        throw new Error('Unverified hold');
      }
      setLiveHoldStatus(result.data.outcome);
      setQuote({ ...quote, ordinaryLiveBookingHold: { ...hold, attemptRecorded: true } });
    } catch {
      setLiveHoldStatus('live_hold_needs_review');
      setMessage({ text: 'Could not verify the hold. Check its status before you reserve. No appointment was booked.', error: true });
    } finally {
      active.current = false;
      setBusy(false);
    }
  }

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

  async function manageStripeCard(starting: boolean) {
    if (!quote || quote.cardSetupUnavailable || active.current) return;
    const live = !hostedTestCard && quote.ordinaryLiveCardSetup === true;
    if (quote.cardSetup !== 'required' && !(live && starting && quote.cardSetup === 'verified')) return;
    const ordinary = !hostedTestCard && quote.ordinaryStripeTestCardSetup === true;
    const started = live ? quote.ordinaryLiveCardStarted === true
      : ordinary ? quote.ordinaryStripeTestCardStarted === true : quote.stripeTestCardStarted === true;
    if ((!live && !ordinary && quote.stripeTestCardSetup !== true) || ((live || ordinary) && ordinarySetupNeedsReload)
      || (!starting && !started)) return;
    const action = live ? (starting ? 'start_ordinary_live_card_setup' : 'verify_ordinary_live_card_setup') : ordinary
      ? (starting ? 'start_ordinary_stripe_test_card_setup' : 'verify_ordinary_stripe_test_card_setup')
      : (starting ? 'start_stripe_test_card_setup' : 'verify_stripe_test_card_setup');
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
        const parsed = (live ? startedLiveCard : startedStripeCard).safeParse(payload);
        const url = parsed.success ? visitSandboxCheckoutUrl(parsed.data.checkoutUrl) : null;
        if (!url) throw new Error('Setup link unverified');
        setStripeCheckout({ quoteId: quote.suggestionId, url });
        setQuote({ ...quote, ...(live ? { ordinaryLiveCardStarted: true, cardSetup: 'required' as const }
          : ordinary ? { ordinaryStripeTestCardStarted: true } : { stripeTestCardStarted: true }) });
        return;
      }
      if (!(live ? verifiedLiveCard : verifiedStripeCard).safeParse(payload).success) throw new Error('Setup unverified');
      setStripeCheckout(undefined);
      setQuote({ ...quote, cardSetup: live ? 'verified' : 'test_verified' });
      setMessage({ text: live ? 'Card verified. No payment was taken and the time is not reserved yet.'
        : ordinary ? 'Stripe test card verified. No appointment was reserved and no payment was authorized.'
        : 'Stripe test card verified. This time has not been reserved.', error: false });
    } catch {
      if (ordinary || live) {
        setStripeCheckout(undefined);
        setOrdinarySetupNeedsReload(true);
      } else if (starting) {
        setStripeCheckout(undefined);
        if (quote.stripeTestCardStarted !== true) setQuote({ ...quote, stripeTestCardSetup: false });
      }
      setMessage({ text: live ? 'Could not finish card setup. Reload the quote to check your progress. This time has not been reserved.'
        : starting ? 'Could not prepare Stripe test setup. Refresh before trying again. This time has not been reserved.'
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
      || (action === 'accept' && (!accepted || quote.cardSetup === 'required' || quote.cardSetupUnavailable || quote.ordinaryStripeTestCardSetup
        || (quote.ordinaryLiveCardSetup && !quote.ordinaryLiveReservation)
        || (quote.ordinaryLiveBookingHold && liveHoldStatus !== 'live_hold_verified')))
      || (requestedTime && (!requestedTime.date || !requestedTime.time))) return;
    active.current = true;
    setBusy(true);
    setMessage(undefined);
    let keepQuote = false;
    try {
      const response = await fetch(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: action === 'accept' && quote.reviewTermsVersion ? 'accept_visit_total_review' : action,
          revision: quote.revision, suggestionId: quote.suggestionId,
          ...(action === 'accept' ? { termsVersion: quote.rates.version,
            ...(quote.reviewTermsVersion ? { acceptTotalReviewTerms: true, reviewTermsVersion: quote.reviewTermsVersion }
              : { acceptNoChargeTerms: true, ...(quote.fictionalBookingHold ? { fictionalHoldConsent: {
                amountCents: quote.fictionalBookingHold.amountCents, policyVersion: quote.fictionalBookingHold.version,
                renewAfterExpiry: true,
              } } : {}) }) } : {}),
          ...(requestedTime ? { alternate: requestedTime } : {}) }),
      });
      if (action === 'accept' && response.status === 428) {
        const rejection = await response.json().catch(() => null);
        if (rejection?.code === 'booking_hold_unverified') {
          keepQuote = true;
          setLiveHoldStatus('live_hold_needs_review');
          setMessage({ text: 'The card hold couldn’t be verified. This time hasn’t been reserved.', error: true });
          return;
        }
        const unavailable = !hostedTestCard && rejection?.code === 'card_setup_unavailable';
        setStripeCheckout(undefined);
        setQuote({ ...quote, cardSetup: 'required', simulateCardSetup: false, stripeTestCardSetup: false, stripeTestCardStarted: false,
          ...(unavailable ? { cardSetupUnavailable: true as const, ordinaryLiveCardSetup: undefined,
            ordinaryLiveCardStarted: undefined, ordinaryLiveReservation: undefined, reviewTermsVersion: undefined } : {}),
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
      if (action === 'decline' && response.status === 409 && body?.code === 'booking_hold_needs_review') {
        keepQuote = true;
        setMessage({ text: 'The earlier card hold needs review before this time can be changed. Your quote is unchanged.', error: true });
        return;
      }
      if (!response.ok || body?.booked !== (action === 'accept')
        || body?.revision !== quote.revision + 1 || body?.charge !== 'disabled'
        || (requestedTime && body?.alternateRequested !== true)) throw new Error('Decision unverified');
      const text = requestedTime ? 'Your preferred time was saved for review. No appointment was booked.'
        : action === 'accept' ? (hostedTestCard || quote.fictionalBookingHold ? 'Test visit reserved. No payment was taken.' : 'Visit reserved. No payment was taken.') : 'Time declined. No appointment was booked.';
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
    setOrdinarySetupNeedsReload(false);
    setMessage(undefined);
    setAccepted(false);
    setStripeCheckout(undefined);
    setShowAlternate(false);
    setAlternate({ date: '', time: '' });
    setLoading(true);
    setReload(previous => previous + 1);
    setAgreeToHold(false);
    setTestHoldStatus(undefined);
    setLiveHoldStatus(undefined);
    setExpiredGeneration(undefined);
  }

  const ordinaryCardSetup = !hostedTestCard && quote?.ordinaryStripeTestCardSetup === true;
  const liveCardSetup = !hostedTestCard && quote?.ordinaryLiveCardSetup === true;
  const mayReserve = !liveCardSetup || quote?.ordinaryLiveReservation === true;
  const stripeSetup = ordinaryCardSetup || quote?.stripeTestCardSetup === true;
  const stripeStarted = ordinaryCardSetup ? quote?.ordinaryStripeTestCardStarted === true : quote?.stripeTestCardStarted === true;
  const result = quote && estimateMeteredVisit(quote.rates, quote.estimateMinutes);
  const cap = quote && estimateMeteredVisit(quote.rates, quote.capMinutes);
  if (loading) return <p role="status">Loading your proposed time…</p>;
  return <>
    {message && <p role={message.error ? 'alert' : 'status'}>{message.text}</p>}
    {quote && result && cap ? <fieldset disabled={busy}>
      <legend>{hostedTestCard ? 'Test card setup for this quote' : 'Review your proposed visit'}</legend>
      <p>{formatVisitStart(quote.start)} to {formatVisitStart(quote.end)} (Eastern).</p>
      <p>Travel estimate: {quote.estimateMinutes.travel} min, {formatVisitPrice(result.travelCents)}. Work estimate: {quote.estimateMinutes.work} min, {formatVisitPrice(result.workCents)}.</p>
      <p>Estimated total {formatVisitPrice(result.totalCents)}. Agreed limit {formatVisitPrice(cap.totalCents)} ({quote.capMinutes.travel} min travel and {quote.capMinutes.work} min work). {(quote.cardSetupUnavailable || ordinaryCardSetup) ? 'This quote does not authorize a charge.' : 'This booking does not authorize a charge.'}</p>
      <p className="whitespace-pre-wrap break-words">Visit scope: {quote.scope}</p>
      {(!hostedTestCard || quote.cardSetup === 'test_verified') && !quote.cardSetupUnavailable && !ordinaryCardSetup && mayReserve && <label className="block"><input type="checkbox" disabled={quote.cardSetup === 'required'} checked={accepted} onChange={event => setAccepted(event.target.checked)} /> {hostedTestCard ? 'I agree to reserve this test time and quote without authorizing payment.'
        : quote.reviewTermsVersion ? 'I agree to this time and these rates. I’ll review the final total after the visit. Reserving does not authorize a charge.'
          : quote.fictionalBookingHold
            ? 'I agree to this time and the ' + formatVisitPrice(quote.fictionalBookingHold.amountCents) + ' fictional booking hold (renewed only if it expires). No real funds will be held or charged.'
            : 'I agree to this time and quote without payment authorization.'}</label>}
      {quote.cardSetupUnavailable && <>
        {!message && <p role="status">{cardUnavailableCopy}</p>}
        <button className="pf-button" type="button" onClick={reloadQuote}>Reload quote</button>
      </>}
      {!hostedTestCard && quote.cardSetup === 'required' && !quote.cardSetupUnavailable && !ordinaryCardSetup && <p>A verified card is required before booking. This time is not reserved.</p>}
      {!hostedTestCard && quote.cardSetup === 'required' && quote.simulateCardSetup === true && quote.stripeTestCardSetup !== true && <>
        <p>This is a test only. No card details are needed and this will not reserve the time.</p>
        <button className="pf-button" type="button" onClick={() => { void verifyFictionalCard(); }}>Verify fictional card</button>
      </>}
      {ordinaryCardSetup && <p>This is a Stripe test only. Card setup won’t reserve an appointment or authorize a payment.</p>}
      {ordinaryCardSetup && quote.cardSetup === 'test_verified' && <button className="pf-button" type="button"
        disabled={busy} onClick={() => { void checkTestAvailability(); }}>Check test availability</button>}
      {ordinaryCardSetup && quote.cardSetup === 'test_verified' && quote.ordinaryStripeTestBookingHold && <>
        <p>The {formatVisitPrice(quote.ordinaryStripeTestBookingHold.amountCents)} test hold is an authorization, not a payment. We only renew it after it expires. This preview does not reserve an appointment.</p>
        {!quote.ordinaryStripeTestBookingHold.consentSaved && <label className="block">
          <input type="checkbox" checked={agreeToHold} onChange={event => setAgreeToHold(event.target.checked)} />
          {' '}I agree to the {formatVisitPrice(quote.ordinaryStripeTestBookingHold.amountCents)} test hold and renewal only after expiration.
        </label>}
        {testHoldStatus === 'test_hold_verified' ? <p role="status">Test hold verified. No payment was taken.</p>
          : <>
            {testHoldStatus === 'test_hold_bank_verification_required' && <>
              <p role="status">Stripe needs bank verification. The test quote is not accepted.</p>
              <button type="button" className="pf-button" disabled={busy} onClick={() => { void checkTestHold(true, true); }}>
                Verify test hold with bank
              </button>
            </>}
            {testHoldStatus === 'test_hold_expired' && <>
              <p role="status">Stripe confirmed the old test hold expired. You can request a replacement without making a payment.</p>
              <button type="button" className="pf-button" disabled={busy} onClick={() => { void checkTestHold(true, false, true); }}>
                Renew expired test hold
              </button>
            </>}
            {testHoldStatus === 'test_hold_needs_review' && <>
              <p role="status">Hold not verified. No new hold will be submitted automatically.</p>
              <button type="button" className="pf-button" onClick={reloadQuote}>Reload quote</button>
            </>}
            <button type="button" className="pf-button"
              disabled={busy || (!quote.ordinaryStripeTestBookingHold.consentSaved && (!agreeToHold || Boolean(testHoldStatus)))}
              onClick={() => { void checkTestHold(quote.ordinaryStripeTestBookingHold?.attemptRecorded === true || Boolean(testHoldStatus)); }}>
              {quote.ordinaryStripeTestBookingHold.attemptRecorded || testHoldStatus ? 'Check test hold' : 'Place ' + formatVisitPrice(quote.ordinaryStripeTestBookingHold.amountCents) + ' test hold'}
            </button>
          </>}
      </>}
      {ordinaryCardSetup && quote.cardSetup === 'test_verified' && (quote.ordinaryStripeTestAccepted
        ? <p role="status">Test quote acceptance saved. No time was reserved and no payment was taken.</p>
        : <button className="pf-button" type="button"
          disabled={busy || (Boolean(quote.ordinaryStripeTestBookingHold) && testHoldStatus !== 'test_hold_verified')}
          onClick={() => { void checkTestAvailability(true); }}>
          Accept test quote without booking
        </button>)}
      {ordinaryCardSetup && ordinarySetupNeedsReload && <button type="button" className="pf-button" onClick={reloadQuote}>Reload quote</button>}
      {quote.cardSetup === 'required' && stripeSetup && !ordinarySetupNeedsReload && <>
        <p>Use only Stripe test card details on Stripe’s page. No payment will be taken, and this will not reserve the time.</p>
        {stripeStarted ? <>
          {stripeCheckout?.quoteId === quote.suggestionId ? (!busy && <p>
            <a className="pf-text-link" href={stripeCheckout.url} rel="noreferrer">{hostedTestCard || ordinaryCardSetup ? 'Open Stripe test card setup' : 'Open Stripe test checkout'}</a>
          </p>) : <button className="pf-button" type="button"
            onClick={() => { void manageStripeCard(true); }}>{hostedTestCard || ordinaryCardSetup ? 'Reopen Stripe test card setup' : 'Reopen Stripe test checkout'}</button>}
          <p>{hostedTestCard || ordinaryCardSetup ? 'Return here after Stripe and check that test card setup was completed.' : 'After returning from Stripe, check card setup before reserving your visit.'}</p>
          <button className="pf-button" type="button" onClick={() => { void manageStripeCard(false); }}>Check card setup</button>
        </> : <button className="pf-button" type="button"
          onClick={() => { void manageStripeCard(true); }}>Prepare Stripe test card setup</button>}
      </>}
      {liveCardSetup && <>
        <p>Save your card on Stripe. Card setup does not take a payment or reserve the time.</p>
        {!mayReserve && <p>Reservations aren’t open for this quote yet.</p>}
        {ordinarySetupNeedsReload ? <button className="pf-button" type="button" onClick={reloadQuote}>Reload quote</button>
          : quote.cardSetup === 'required' && <>
            {stripeCheckout?.quoteId === quote.suggestionId ? <p><a className="pf-text-link" href={stripeCheckout.url}
              rel="noreferrer">Open Stripe card setup</a></p>
              : <button className="pf-button" type="button" onClick={() => { void manageStripeCard(true); }}>
                {quote.ordinaryLiveCardStarted ? 'Reopen card setup' : 'Set up card'}
              </button>}
            {quote.ordinaryLiveCardStarted && <button className="pf-button" type="button"
              onClick={() => { void manageStripeCard(false); }}>Check card setup</button>}
          </>}
        {quote.cardSetup === 'verified' && <>
          <p>Card setup verified. No payment was taken.</p>
          {!ordinarySetupNeedsReload && !quote.ordinaryLiveBookingHold?.attemptRecorded && <button className="pf-button" type="button"
            onClick={() => { void manageStripeCard(true); }}>Replace an expired or removed card</button>}
          {quote.ordinaryLiveBookingHold && <>
            <p>A {formatVisitPrice(quote.ordinaryLiveBookingHold.amountCents)} temporary card hold is required to reserve. This is not a charge.</p>
            {!quote.ordinaryLiveBookingHold.attemptRecorded && !liveHoldStatus && <label className="block">
              <input type="checkbox" checked={agreeToHold} onChange={event => setAgreeToHold(event.target.checked)} />
              {' '}I agree to the hold and to renew it only if it expires.
            </label>}
            {liveHoldStatus === 'live_hold_verified' ? <p role="status">Card hold verified. You can now reserve this time.</p> : <>
              {liveHoldStatus === 'live_hold_bank_verification_required' && <button type="button" className="pf-button"
                onClick={() => { void checkLiveHold('bank'); }}>Verify hold with your bank</button>}
              {liveHoldStatus === 'live_hold_expired' && <p role="status">The hold expired. No payment was taken and the time isn’t reserved.</p>}
              {liveHoldStatus === 'live_hold_needs_review' && <p role="status">The hold needs to be checked. No new hold was submitted automatically.</p>}
              <button type="button" className="pf-button"
                disabled={!quote.ordinaryLiveBookingHold.attemptRecorded && !liveHoldStatus && !agreeToHold}
                onClick={() => { void checkLiveHold(quote.ordinaryLiveBookingHold?.attemptRecorded || liveHoldStatus ? 'check' : 'place'); }}>
                {quote.ordinaryLiveBookingHold.attemptRecorded || liveHoldStatus ? 'Check card hold' : 'Place temporary card hold'}
              </button>
            </>}
          </>}
        </>}
      </>}
      {quote.cardSetup === 'test_verified' && <p>Test card setup verified. You won’t be charged.</p>}
      {(!hostedTestCard || quote.cardSetup === 'test_verified') && !quote.cardSetupUnavailable && !ordinaryCardSetup && mayReserve
        && <button className="pf-button" type="button" disabled={!accepted || quote.cardSetup === 'required' || Boolean(quote.ordinaryLiveBookingHold && liveHoldStatus !== 'live_hold_verified')}
          onClick={() => { void decide('accept'); }}>{hostedTestCard || quote.fictionalBookingHold ? 'Reserve this test time' : 'Reserve this time'}</button>}{' '}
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
