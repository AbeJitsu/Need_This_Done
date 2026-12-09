'use client';

import { useEffect, useRef, useState } from 'react';
import { estimateMeteredVisit, formatVisitPrice, visitMeteredRates } from '@/lib/visit-pricing';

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

type Stage = 'request' | 'review' | 'received' | 'quote' | 'change' | 'card' | 'confirmed';

const titles: Record<Stage, string> = {
  request: 'Request a visit',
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
  const [stage, setStage] = useState<Stage>('request');
  const [preferredTime, setPreferredTime] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [provider, setProvider] = useState('No preference');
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
        <dl className="my-4 grid grid-cols-2 gap-2 text-sm">
          <dt>Service</dt><dd>Home &amp; Organization</dd>
          <dt>What you need</dt><dd>{example.task}</dd>
          <dt>Preferred time</dt><dd>{example.preference}</dd>
          <dt>Service ZIP</dt><dd>{example.zip}</dd>
          <dt>Contact</dt><dd className="break-words">Enter sample details below</dd>
          <dt>Work estimate</dt><dd>{example.work} minutes</dd>
        </dl>
        <form className="grid gap-3" onSubmit={event => { event.preventDefault(); setStage('review'); }}>
          <label className="grid gap-1">Name<input className="min-h-11 rounded border p-2" required value={name} onChange={event => setName(event.target.value)} /></label>
          <label className="grid gap-1">Service address<input className="min-h-11 rounded border p-2" required value={address} onChange={event => setAddress(event.target.value)} /></label>
          <label className="grid gap-1">Phone number<input className="min-h-11 rounded border p-2" type="tel" required value={phone} onChange={event => setPhone(event.target.value)} /></label>
          <label className="grid gap-1">Email<input className="min-h-11 rounded border p-2" type="email" required value={email} onChange={event => setEmail(event.target.value)} /><small>Use an email you check regularly so we can keep you updated.</small></label>
          <label className="flex items-start gap-2"><input type="checkbox" checked={textOkay} onChange={event => setTextOkay(event.target.checked)} />It’s okay to text this number about my appointment (optional).</label>
          <label className="flex items-start gap-2"><input type="checkbox" checked={marketingOkay} onChange={event => setMarketingOkay(event.target.checked)} />Send me occasional business news and updates (optional).</label>
          <label className="grid gap-1">Preferred helper (optional)
            <select className="min-h-11 rounded border p-2" value={provider} onChange={event => setProvider(event.target.value)}>
              <option>No preference</option><option>Abe</option><option>Andrea</option><option>Both</option>
            </select>
          </label>
          <div className="grid gap-2" aria-label="Sample helper profiles">
            <article className="rounded border p-3"><strong>Abe</strong><p>Everyday help, home organization and technology. We’ll agree on the task together.</p></article>
            <article className="rounded border p-3"><strong>Andrea</strong><p>Organization and practical home support, subject to availability and agreement.</p></article>
            <p className="text-sm">Request both for tasks where two helpers would be useful.</p>
          </div>
          <p className="text-sm">Preferences are not guaranteed. Your quote will confirm who is available and what it costs. Use sample contact details only.</p>
          <button type="submit" className={button}>Review request</button>
        </form>
      </>}
      {(stage === 'review' || stage === 'quote') && estimate && limit && <>
        {stage === 'review'
          ? <p>{example.task} You asked for {example.preference.toLowerCase()}. Your appointment isn’t booked yet.</p>
          : <p><strong>{quote?.appointment ?? example.proposal}</strong><br />{example.task}<br />Proposed helper: {quote?.helper ?? 'Abe (one-helper sample)'}</p>}
        <dl className="my-4 grid grid-cols-2 gap-2 text-sm">
          <dt>Estimated travel</dt><dd>{quote?.travel ?? example.travel} min · {formatVisitPrice(estimate.travelCents)}</dd>
          <dt>Estimated work</dt><dd>{quote?.work ?? example.work} min · {formatVisitPrice(estimate.workCents)}</dd>
          <dt><strong>Estimated total</strong></dt><dd><strong>{formatVisitPrice(estimate.totalCents)}</strong></dd>
          {stage === 'quote' && <>
            <dt>Agreed time limits</dt><dd>{quote?.travelCap ?? example.travelCap} min travel, {quote?.workCap ?? example.workCap} min on site</dd>
            <dt>Quote limit</dt><dd>{formatVisitPrice(limit.totalCents)}</dd>
          </>}
        </dl>
        {stage === 'review' ? <>
          <dl className="grid grid-cols-2 gap-2 text-sm"><dt>Contact</dt><dd>{name}<br />{email}<br />{phone}</dd><dt>Address</dt><dd>{address}</dd><dt>Helper preference</dt><dd>{provider}</dd><dt>Text permission</dt><dd>{textOkay ? 'Yes' : 'No'}</dd><dt>News permission</dt><dd>{marketingOkay ? 'Yes' : 'No'}</dd></dl>
          <p className="mb-4">This is a one-helper example, not a final estimate for your preference. This is an estimate. Abe reviews your request before you agree to a time or price.</p>
          <button type="button" className={button} onClick={() => { setStage('received'); onRequest?.({name,email,address,phone,provider,textOkay,marketingOkay}); }}>Send sample request</button>
          <button type="button" className="pf-text-link mt-3" onClick={() => setStage('request')}>Back to request</button>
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
