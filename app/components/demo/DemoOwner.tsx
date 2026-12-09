import { useEffect, useRef, useState } from 'react';
import { estimateMeteredVisit, formatVisitPrice, visitMeteredRates } from '@/lib/visit-pricing';

type Screen = 'email' | 'queue' | 'request' | 'proposal' | 'waiting' | 'reply' | 'schedule' | 'timer';
const title: Record<Screen, string> = {
  email: 'New visit request', queue: 'Visit requests', request: 'Pantry organization',
  proposal: 'Propose a time', waiting: 'Waiting for Jamie', reply: 'Jamie accepted your quote',
  schedule: 'Visit schedule', timer: 'Visit timer',
};
const customer = 'Jamie Morgan';
const details = 'Help me organize my pantry.';
const estimated = estimateMeteredVisit(visitMeteredRates, { travel: 15, work: 30 });
const cap = estimateMeteredVisit(visitMeteredRates, { travel: 15, work: 60 });
const green = 'pf-button pf-button--green';
const appointment = 'Tuesday at 10:30 a.m. Eastern';

export default function DemoOwner() {
  const [screen, setScreen] = useState<Screen>('email');
  const [departed, setDeparted] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, [screen]);

  return <section aria-labelledby="owner-demo-heading" className="calmer-request-panel space-y-4">
    <p className="pf-eyebrow">{screen === 'email' || screen === 'reply' ? 'Owner email preview · Not sent' : 'Private owner dashboard · Sample data'}</p>
    <h2 id="owner-demo-heading" tabIndex={-1} ref={heading}>{title[screen]}</h2>
    {screen === 'email' && <>
      <p><strong>CALMER Home Services</strong><br />To: Abe (sample inbox)</p>
      <p>A new request needs your review. Open the private dashboard to see the details and suggest a time.</p>
      <button type="button" className={green} onClick={() => setScreen('queue')}>Open owner dashboard</button>
      <p className="text-sm">On the real site, this link asks you to sign in if needed. No request details need to be in the email.</p>
    </>}
    {screen === 'queue' && <>
      <p>Review new requests and propose a time when your schedule allows.</p>
      <article className="rounded-xl border p-4 space-y-2">
        <p className="font-semibold">Needs your reply · 1 new request</p>
        <p><strong>{customer}</strong><br />{details}</p>
        <p>{'ZIP 34442 · Tuesday morning preferred'}</p>
        <button type="button" className={green} onClick={() => setScreen('request')}>Review Jamie’s request</button>
      </article>
    </>}
    {screen === 'request' && <>
      <p><strong>{customer}</strong><br />jamie@example.invalid</p>
      <p>{details}</p>
      <dl className="grid grid-cols-2 gap-2">
        <dt>Preferred time</dt><dd>Tuesday morning</dd>
        <dt>Service ZIP</dt><dd>34442</dd>
        <dt>Estimated work</dt><dd>30 minutes</dd>
        <dt>Status</dt><dd>Not booked</dd>
      </dl>
      <button type="button" className={green} onClick={() => setScreen('proposal')}>Prepare sample quote</button>
    </>}
    {screen === 'proposal' && estimated && cap && <>
      <p><strong>{appointment}</strong><br />{customer} · Pantry organization</p>
      <dl className="grid grid-cols-2 gap-2">
        <dt>Estimated drive</dt><dd>15 min · {formatVisitPrice(estimated.travelCents)}</dd>
        <dt>Estimated work</dt><dd>30 min · {formatVisitPrice(estimated.workCents)}</dd>
        <dt>Estimated total</dt><dd>{formatVisitPrice(estimated.totalCents)}</dd>
        <dt>Proposed limit</dt><dd>{formatVisitPrice(cap.totalCents)}</dd>
      </dl>
      <p className="text-sm">Keep the unpaid 30-minute break separate. A quote does not reserve time until the customer accepts.</p>
      <button type="button" className={green} onClick={() => setScreen('waiting')}>Save sample proposal</button>
    </>}
    {screen === 'waiting' && <>
      <p>The sample quote is ready for {customer}. Nothing is booked or emailed by this preview.</p>
      <button type="button" className={green} onClick={() => setScreen('reply')}>Show customer reply email</button>
    </>}
    {screen === 'reply' && <>
      <p><strong>CALMER Home Services</strong><br />To: Abe (sample inbox)</p>
      <p>{customer} accepted the proposed visit. Sign in to see the reserved time and next steps.</p>
      <button type="button" className={green} onClick={() => setScreen('schedule')}>Open visit schedule</button>
    </>}
    {screen === 'schedule' && <>
      <article className="rounded-xl border p-4 space-y-2">
        <p className="font-semibold">Confirmed · {appointment}</p>
        <p>{customer}<br />Pantry organization</p>
        <p>Drive estimate: 15 min. Keep a separate 30-minute break after the visit.</p>
        <button type="button" className={green} onClick={() => setScreen('timer')}>Open owner timer</button>
      </article>
    </>}
    {screen === 'timer' && <>
      <p>{customer} · {appointment}</p>
      <p role="status">{departed ? 'On the way · Sample meter running' : 'Confirmed · Not started'}</p>
      {!departed && <button type="button" className={green} onClick={() => setDeparted(true)}>Show departure</button>}
      <p className="text-sm">The real dashboard also has arrival, pause, resume and checkout controls. Nothing is charged in this demo.</p>
      <button type="button" className="pf-button" onClick={() => { setDeparted(false); setScreen('email'); }}>Restart walkthrough</button>
    </>}
  </section>;
}
