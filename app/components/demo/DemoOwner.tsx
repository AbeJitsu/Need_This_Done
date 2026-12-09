import DemoOwnerVisit from './DemoOwnerVisit';
import { useEffect, useMemo, useRef, useState } from 'react';
import { estimateMeteredVisit, formatVisitPrice, visitMeteredRates, visitEstimateSettings } from '@/lib/visit-pricing';

type Screen = 'email' | 'queue' | 'request' | 'proposal' | 'waiting' | 'reply' | 'schedule' | 'timer';
const title: Record<Screen, string> = {
  email: 'New visit request', queue: 'Visit requests', request: 'Visit request',
  proposal: 'Propose a time', waiting: 'Waiting for customer', reply: 'Customer replied to your quote',
  schedule: 'Visit schedule', timer: 'Visit timer',
};

const sampleDetails = 'Help me organize my pantry.';
const green = 'pf-button pf-button--green';
const sampleAppointment = 'Tuesday at 10:30 a.m. Eastern';

import type { DemoRequest, DemoQuote, DemoReply, DemoVisitSnapshot } from './demoJourney';
export default function DemoOwner({request, onQuote, customerReply, preferredTime, onSnapshot}: {request?: DemoRequest; onQuote?: (quote: DemoQuote) => void; customerReply?: DemoReply; preferredTime?: string; onSnapshot?: (snapshot: DemoVisitSnapshot) => void} = {}) {
  const details = request?.task ?? sampleDetails;
  const category = request?.category ?? 'Home & Organization';
  const customer = request?.name ?? 'Jamie Morgan';
  const [screen, setScreen] = useState<Screen>('email');
  const [appointment, setAppointment] = useState(sampleAppointment);
  const [helper, setHelper] = useState('Abe');
  const [travel, setTravel] = useState('15');
  const [work, setWork] = useState(String(request?.workMinutes ?? 30));
  const [travelCap, setTravelCap] = useState('15');
  const [workCap, setWorkCap] = useState(String(Math.max(60, request?.workMinutes ?? 30)));
  const [travelRate, setTravelRate] = useState('1');
  const [agreedHelpers, setAgreedHelpers] = useState(false);
  const [reply, setReply] = useState<'accepted' | 'change' | 'declined'>('accepted');
  const rates = useMemo(() => ({ ...visitMeteredRates, travelRateCentsPerMinute: Math.round(Number(travelRate) * 100), workRateCentsPerMinute: visitMeteredRates.workRateCentsPerMinute * (helper === 'Both' ? 2 : 1) }), [travelRate, helper]);
  const limits = useMemo(() => ({travel:Number(travelCap),work:Number(workCap)}),[travelCap,workCap]);
  const valid = [travel, work, travelCap, workCap].every(value => value.trim() !== '' && Number.isSafeInteger(Number(value)) && Number(value) >= 0)
    && Number(work) > 0 && Number(travelCap) >= Number(travel) && Number(workCap) >= Number(work)
    && Number(travelCap) <= visitEstimateSettings.maxTravelMinutes && Number(workCap) <= visitEstimateSettings.maxWorkMinutes
    && travelRate.trim() !== '' && Number.isFinite(Number(travelRate)) && Number(travelRate) >= 0;
  const estimated = valid ? estimateMeteredVisit(rates, { travel: Number(travel), work: Number(work) }) : null;
  const cap = valid ? estimateMeteredVisit(rates, { travel: Number(travelCap), work: Number(workCap) }) : null;
  useEffect(() => { if (customerReply) { setReply(customerReply); setScreen('reply'); } }, [customerReply]);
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
        <p>ZIP {request?.zip ?? '34442'} · {request?.preference ?? 'Tuesday morning'} preferred</p>
        <button type="button" className={green} onClick={() => setScreen('request')}>Review request</button>
      </article>
    </>}
    {screen === 'request' && <>
      <p><strong>{customer}</strong><br />{request?.email ?? 'jamie@example.invalid'}</p>
      <p>{details}</p>
      <dl className="grid grid-cols-2 gap-2">
        <dt>Preferred time</dt><dd>{request?.preference ?? 'Tuesday morning'}</dd>
        <dt>Service ZIP</dt><dd>{request?.zip ?? '34442'}</dd>
        <dt>Preferred helper</dt><dd>{request?.provider ?? 'Both'} (not guaranteed)</dd>
        <dt>Service</dt><dd>{category}</dd><dt>Estimated work</dt><dd>{request?.workMinutes ?? 30} minutes</dd>
        <dt>Status</dt><dd>Not booked</dd>
      </dl>
      <button type="button" className={green} onClick={() => setScreen('proposal')}>Prepare sample quote</button>
    </>}
    {screen === 'proposal' && <>
      <form className="grid gap-3" onSubmit={event => { event.preventDefault(); if (estimated && cap && agreedHelpers && appointment.trim()) { setScreen('waiting'); onQuote?.({appointment,helper,travel:Number(travel),work:Number(work),travelCap:Number(travelCap),workCap:Number(workCap),estimate:estimated,limit:cap}); } }}>
        <label className="grid gap-1">Proposed visit time<input className="min-h-11 rounded border p-2" required value={appointment} onChange={event => setAppointment(event.target.value)} /></label>
        <label className="grid gap-1">Available helper(s)<select className="min-h-11 rounded border p-2" value={helper} onChange={event => { setHelper(event.target.value); setAgreedHelpers(false); }}><option>Abe</option><option>Andrea</option><option>Both</option></select></label>
        <label className="flex items-start gap-2"><input type="checkbox" checked={agreedHelpers} onChange={event => setAgreedHelpers(event.target.checked)} />Selected helper(s) agreed to the task and time.</label>
        <label className="grid gap-1">Estimated travel minutes<input className="min-h-11 rounded border p-2" type="number" min="0" max={visitEstimateSettings.maxTravelMinutes} required value={travel} onChange={event => setTravel(event.target.value)} /></label>
        <label className="grid gap-1">Sample travel rate ($/minute)<input className="min-h-11 rounded border p-2" type="number" min="0" step="0.01" required value={travelRate} onChange={event => setTravelRate(event.target.value)} /><small>Illustration only. Joint travel pricing is not finalized.</small></label>
        <label className="grid gap-1">Estimated work minutes<input className="min-h-11 rounded border p-2" type="number" min="1" max={visitEstimateSettings.maxWorkMinutes} required value={work} onChange={event => setWork(event.target.value)} /></label>
        <label className="grid gap-1">Travel limit (minutes)<input className="min-h-11 rounded border p-2" type="number" min="0" required value={travelCap} onChange={event => setTravelCap(event.target.value)} /></label>
        <label className="grid gap-1">Work limit (minutes)<input className="min-h-11 rounded border p-2" type="number" min="1" required value={workCap} onChange={event => setWorkCap(event.target.value)} /></label>
        {estimated && cap ? <>
      <p><strong>{appointment}</strong><br />{customer} · {details}</p>
      <dl className="grid grid-cols-2 gap-2">
        <dt>Estimated drive</dt><dd>{travel} min · {formatVisitPrice(estimated.travelCents)}</dd>
        <dt>Estimated work</dt><dd>{work} min · {formatVisitPrice(estimated.workCents)}</dd>
        <dt>Estimated total</dt><dd>{formatVisitPrice(estimated.totalCents)}</dd>
        <dt>Proposed limit</dt><dd>{formatVisitPrice(cap.totalCents)}</dd>
      </dl>
      <p className="text-sm">Keep the unpaid 30-minute break separate. A quote does not reserve time until the customer accepts.</p>
      </> : <p role="status">Enter valid estimates and limits before saving.</p>}
      <button type="submit" className={green} disabled={!estimated || !cap || !agreedHelpers || !appointment.trim()}>Save sample proposal</button>
      </form>
    </>}
    {screen === 'waiting' && <>
      <p>The sample quote is ready for {customer}. Nothing is booked or emailed by this preview.</p>
      <p>Proposed: {appointment} · {helper}. No real messages are sent.</p>
      <div className="pf-actions" hidden={!!onQuote}>
        <button type="button" className={green} onClick={() => { setReply('accepted'); setScreen('reply'); }}>Preview acceptance</button>
        <button type="button" className="pf-button" onClick={() => { setReply('change'); setScreen('reply'); }}>Preview request for another time</button>
        <button type="button" className="pf-button" onClick={() => { setReply('declined'); setScreen('reply'); }}>Preview decline</button>
      </div>
    </>}
    {screen === 'reply' && <>
      <p><strong>CALMER Home Services</strong><br />To: Abe (sample inbox)</p>
      {reply === 'accepted' ? <><p>{customer} accepted the sample proposal.</p><button type="button" className={green} onClick={() => setScreen('schedule')}>Open visit schedule</button></> : reply === 'change' ? <><p>{customer} requested another time. No appointment is reserved.</p>{preferredTime && <p><strong>Customer preference:</strong> {preferredTime}</p>}<button type="button" className={green} onClick={() => setScreen('proposal')}>Revise sample proposal</button></> : <><p>{customer} declined. No appointment is booked. They are welcome to request another visit.</p><button type="button" className="pf-button" onClick={() => setScreen('queue')}>Return to sample requests</button></>}
    </>}
    {screen === 'schedule' && <>
      <article className="rounded-xl border p-4 space-y-2">
        <p className="font-semibold">Confirmed · {appointment}</p>
        <p>{customer}<br />{details}</p>
        <p>Helper(s): {helper}. Drive estimate: {travel} min. Keep a separate 30-minute break after the visit.</p>
        <button type="button" className={green} onClick={() => setScreen('timer')}>Open owner timer</button>
      </article>
    </>}
    {screen === 'timer' && <>
      <p>{customer} · {appointment} · {helper}</p>
      <DemoOwnerVisit rates={rates} limits={limits} onSnapshot={onSnapshot} onRestart={() => setScreen('email')} />
    </>}
  </section>;
}
