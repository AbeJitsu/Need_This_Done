'use client';

import { useEffect, useRef, useState } from 'react';
import { estimateMeteredVisit, formatVisitPrice, visitMeteredRates, visitEstimateSettings } from '@/lib/visit-pricing';

import { CALMER_OUTCOMES } from '@/lib/calmer-public';
import { defaultVisitHelperPreference, isVisitHelperPreference, visitHelperPreferences, type VisitHelperPreference } from '@/lib/visit-helper-preference';

const example = {
  name: 'Jamie Morgan',
  email: 'jamie@example.invalid',
  task: 'Help me organize my pantry.',
  zip: '34442',
  preference: 'Tuesday morning',
  proposal: 'Tuesday at 10:30 a.m. Eastern',
  travel: 15,
  work: 30,
  travelCap: 15,
  workCap: 60,
} as const;

const defaultEstimate = estimateMeteredVisit(visitMeteredRates, { travel: example.travel, work: example.work });
const defaultLimit = estimateMeteredVisit(visitMeteredRates, { travel: example.travelCap, work: example.workCap });
const button = 'pf-button pf-button--green w-full';

type Stage = 'request' | 'contact' | 'review' | 'received' | 'quote' | 'change' | 'card' | 'confirmed';

const titles: Record<Stage, string> = {
  request: 'Request a visit',
  contact: 'How can we reach you?',
  review: 'Review your request',
  received: 'Request received',
  quote: 'Your proposed visit',
  change: 'Suggest another time',
  card: 'Payment method preview',
  confirmed: 'Your visit is confirmed',
};

import type { DemoRequest, DemoQuote, DemoReply } from './demoJourney';
export default function DemoBooking({ onNext, onRequest, quote, onReply }: { onNext: () => void; onRequest?: (request: DemoRequest) => void; quote?: DemoQuote; onReply?: (reply: DemoReply, preferredTime?: string) => void }) {
  const estimate = quote?.estimate ?? defaultEstimate;
  const limit = quote?.limit ?? defaultLimit;
  const [category, setCategory] = useState('home');
  const [task, setTask] = useState<string>(example.task);
  const [preference, setPreference] = useState<string>(example.preference);
  const [zip, setZip] = useState<string>(example.zip);
  const [workMinutes, setWorkMinutes] = useState<number>(example.work);
  const categoryName = CALMER_OUTCOMES.find(item => item.id === category)?.name ?? '';
  const validRequest = !!task.trim() && !!preference.trim() && /^\d{5}$/.test(zip) && Number.isSafeInteger(workMinutes) && workMinutes > 0 && workMinutes <= visitEstimateSettings.maxWorkMinutes;
  const [stage, setStage] = useState<Stage>('request');
  const [preferredTime, setPreferredTime] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [provider, setProvider] = useState<VisitHelperPreference>(defaultVisitHelperPreference);
  const [name, setName] = useState<string>(example.name);
  const [email, setEmail] = useState<string>(example.email);
  const [address, setAddress] = useState('Sample service address');
  const [phone, setPhone] = useState('555-0100');
  const [textOkay, setTextOkay] = useState(false);
  const [marketingOkay, setMarketingOkay] = useState(false);
  useEffect(() => { if (quote) { setAgreed(false); setStage('quote'); } }, [quote]);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (stage !== 'request') heading.current?.focus();
  }, [stage]);

  return (
    <section className="calmer-request-panel" aria-labelledby="demo-booking-heading">
      <p className="pf-eyebrow">Fictional walkthrough</p>
      <h2 id="demo-booking-heading" ref={heading} tabIndex={-1}>{titles[stage]}</h2>
      {stage === 'request' && <>
        <p>Start with what you need and when you’re free. These sample details stay in this demo.</p>
        <form className="grid gap-3" onSubmit={event => { event.preventDefault(); if (validRequest) setStage('contact'); }}>
          <label className="grid gap-1">Service<select className="min-h-11 rounded border p-2" value={category} onChange={event => setCategory(event.target.value)}>{CALMER_OUTCOMES.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
          <label className="grid gap-1">What you need<textarea className="min-h-11 rounded border p-2" required maxLength={500} value={task} onChange={event => setTask(event.target.value)} /></label>
          <label className="grid gap-1">Preferred day and time<input className="min-h-11 rounded border p-2" required maxLength={120} value={preference} onChange={event => setPreference(event.target.value)} /></label>
          <label className="grid gap-1">Service ZIP<input className="min-h-11 rounded border p-2" inputMode="numeric" pattern="[0-9]{5}" required value={zip} onChange={event => setZip(event.target.value)} /></label>
          <label className="grid gap-1">Estimated work minutes<input className="min-h-11 rounded border p-2" type="number" required min={1} max={visitEstimateSettings.maxWorkMinutes} value={workMinutes || ''} onChange={event => setWorkMinutes(Number(event.target.value))} /></label>
          <button type="submit" className={button} disabled={!validRequest}>Continue</button>
        </form>
      </>}
      {stage === 'contact' && <>
        <p>Enter sample contact information and choose a helper, if you have a preference.</p>
        <form className="grid gap-3" onSubmit={event => { event.preventDefault(); if (validRequest) setStage('review'); }}>
          <label className="grid gap-1">Name<input className="min-h-11 rounded border p-2" required value={name} onChange={event => setName(event.target.value)} /></label>
          <label className="grid gap-1">Service address<input className="min-h-11 rounded border p-2" required value={address} onChange={event => setAddress(event.target.value)} /></label>
          <label className="grid gap-1">Phone number<input className="min-h-11 rounded border p-2" type="tel" required value={phone} onChange={event => setPhone(event.target.value)} /></label>
          <label className="grid gap-1">Email<input className="min-h-11 rounded border p-2" type="email" required value={email} onChange={event => setEmail(event.target.value)} /><small>Use an email you check regularly so we can keep you updated.</small></label>
          <label className="flex items-start gap-2"><input type="checkbox" checked={textOkay} onChange={event => setTextOkay(event.target.checked)} />It’s okay to text this number about my appointment (optional).</label>
          <label className="flex items-start gap-2"><input type="checkbox" checked={marketingOkay} onChange={event => setMarketingOkay(event.target.checked)} />Send me occasional business news and updates (optional).</label>
          <label className="grid gap-1">Preferred helper (optional)
            <select className="min-h-11 rounded border p-2" value={provider} onChange={event => { const option = event.target.value; if (isVisitHelperPreference(option)) setProvider(option); }}>
              {visitHelperPreferences.map(helper => <option key={helper}>{helper}</option>)}
            </select>
          </label>
          <details className="demo-helper-profiles"><summary>Meet the helpers</summary><div className="grid gap-2" aria-label="Sample helper profiles">
            <article className="rounded border p-3"><strong>Abe</strong><p>Everyday help, home organization and technology. We’ll agree on the task together.</p></article>
            <article className="rounded border p-3"><strong>Andrea</strong><p>Organization and practical home support, subject to availability and agreement.</p></article>
            <p className="text-sm">Request both for tasks where two helpers would be useful.</p>
          </div></details>
          <p className="text-sm">Preferences are not guaranteed. Your quote will confirm who is available and what it costs. Use sample contact details only.</p>
          <button type="submit" className={button} disabled={!validRequest}>Review request</button>
          <button type="button" className="pf-text-link" onClick={() => setStage('request')}>Back to visit details</button>
        </form>
      </>}
      {(stage === 'review' || stage === 'quote') && estimate && limit && <>
        {stage === 'review'
          ? <p>{categoryName}: {task} You asked for {preference}. Your appointment isn’t booked yet.</p>
          : <p><strong>{quote?.appointment ?? example.proposal}</strong><br />{task}<br />Proposed helper: {quote?.helper ?? 'Abe (one-helper sample)'}</p>}
        <dl className="my-4 grid grid-cols-2 gap-2 text-sm">
          {stage === 'review' ? <><dt>Estimated travel</dt><dd>To be determined by owner</dd><dt>Estimated work</dt><dd>{workMinutes} minutes</dd></> : <>
          <dt>Estimated travel</dt><dd>{quote?.travel ?? example.travel} min · {formatVisitPrice(estimate.travelCents)}</dd>
          <dt>Estimated work</dt><dd>{quote?.work ?? example.work} min · {formatVisitPrice(estimate.workCents)}</dd>
          <dt><strong>Estimated total</strong></dt><dd><strong>{formatVisitPrice(estimate.totalCents)}</strong></dd>
          {stage === 'quote' && <>
            <dt>Agreed time limits</dt><dd>{quote?.travelCap ?? example.travelCap} min travel, {quote?.workCap ?? example.workCap} min on site</dd>
            <dt>Quote limit</dt><dd>{formatVisitPrice(limit.totalCents)}</dd>
          </>}
          </>}
        </dl>
        {stage === 'review' ? <>
          <dl className="grid grid-cols-2 gap-2 text-sm"><dt>Contact</dt><dd>{name}<br />{email}<br />{phone}</dd><dt>Address</dt><dd>{address}</dd><dt>Helper preference</dt><dd>{provider}</dd><dt>Text permission</dt><dd>{textOkay ? 'Yes' : 'No'}</dd><dt>News permission</dt><dd>{marketingOkay ? 'Yes' : 'No'}</dd></dl>
          <p className="mb-4">Abe reviews your request and sends a travel estimate and proposed price before you agree.</p>
          <button type="button" className={button} onClick={() => { setStage('received'); onRequest?.({category:categoryName,task:task.trim(),preference:preference.trim(),workMinutes,zip,name,email,address,phone,provider,textOkay,marketingOkay}); }}>Send sample request</button>
          <button type="button" className="pf-text-link mt-3" onClick={() => setStage('contact')}>Back to contact details</button>
        </> : <>
          <label className="my-4 flex min-h-11 items-start gap-3">
            <input className="mt-1" type="checkbox" checked={agreed} onChange={event => setAgreed(event.target.checked)} />
            <span>I agree to this time and the travel and work limits.</span>
          </label>
          <button type="button" className={button} disabled={!agreed} onClick={() => setStage('card')}>Accept sample quote</button>
          {onReply && <div className="pf-actions"><button type="button" className="pf-button" onClick={() => {setPreferredTime(''); setStage('change');}}>Request another time</button><button type="button" className="pf-button" onClick={() => {setStage('request'); onReply('declined');}}>Decline quote</button></div>}
        </>}
      </>}
      {stage === 'change' && <>
        <p>No appointment is reserved. Tell Abe when you'd prefer to meet.</p>
        <form className="grid gap-3" onSubmit={event => {event.preventDefault(); if (!preferredTime.trim()) return; setStage('received'); onReply?.('change', preferredTime.trim());}}>
          <label className="grid gap-1">Preferred day and time<input className="min-h-11 rounded border p-2" required maxLength={120} value={preferredTime} onChange={event => setPreferredTime(event.target.value)} placeholder="Wednesday after 2 p.m." /></label>
          <button type="submit" className={button} disabled={!preferredTime.trim()}>Send preferred time</button>
          <button type="button" className="pf-button" onClick={() => setStage('quote')}>Back to quote</button>
        </form>
      </>}
      {stage === 'received' && <>
        <p className="mb-4">Abe will review your request and suggest a time. You’re not booked or charged. Your quote appears here after the owner prepares it.</p>
        {!onRequest && <button type="button" className={button} onClick={() => setStage('quote')}>Open sample quote</button>}
      </>}
      {stage === 'card' && <>
        <p>In the real booking, a secure payment provider will collect a card before the visit. No card information is needed here.</p>
        <div className="rounded-xl border p-4 my-4"><strong>Sample card ···· 4242</strong><p>Fictional only. No authorization or payment.</p></div>
        <button type="button" className={button} onClick={() => {setStage('confirmed'); onReply?.('accepted');}}>Use sample card</button>
      </>}
      {stage === 'confirmed' && <>
        <p className="mb-4"><strong>{quote?.appointment ?? example.proposal}</strong><br />This appointment exists only in the walkthrough. No payment was taken.</p>
        <button type="button" className={button} onClick={onNext}>View visit status</button>
      </>}
    </section>
  );
}
