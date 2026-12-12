'use client';

import { useEffect, useRef, useState } from 'react';
import { previewVisitTip, suggestedVisitTipPercent, visitRatingLabels, visitRatings, visitTipOptionalMessage, visitTipRates, visitTipThankYou, type VisitRating } from '@/lib/visit-feedback';
import { estimateMeteredVisit, formatVisitPrice, visitMeteredRates } from '@/lib/visit-pricing';

import type {DemoVisitCost} from './demoJourney';
const defaultMinutes = { travel: 15, work: 30 };
const defaultEstimate = estimateMeteredVisit(visitMeteredRates, defaultMinutes);
const faces: Record<VisitRating, string> = { happy: '🙂', okay: '😐', unhappy: '🙁' };
type Tip = typeof visitTipRates[number];
type Screen = 'checkout' | 'rating' | 'tip' | 'thanks' | 'another' | 'requested' | 'done';

export default function DemoReceipt({ onRestart, cost }: { onRestart: () => void; cost?: DemoVisitCost }) {
  const estimate = cost ?? defaultEstimate;
  const minutes = cost?.minutes ?? defaultMinutes;
  const [screen, setScreen] = useState<Screen>('checkout');
  const [rating, setRating] = useState<VisitRating | null>(null);
  const [comment, setComment] = useState('');
  const [shareReview, setShareReview] = useState(false);
  const [named, setNamed] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [tip, setTip] = useState<Tip | null>(null);
  const [date, setDate] = useState('');
  const [time, setTime] = useState('Flexible');
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, [screen]);

  if (!estimate) return <p>The sample checkout is unavailable.</p>;
  const selectedTip = tip ?? suggestedVisitTipPercent(estimate.workCents);
  const tipCents = previewVisitTip(estimate.workCents, selectedTip);
  const title: Record<Screen, string> = {
    checkout: 'Your visit is complete',
    rating: 'How did your visit go?',
    tip: 'Leave an optional tip',
    thanks: 'Thanks for choosing CALMER',
    another: 'Plan your next visit',
    requested: 'Next visit request preview',
    done: 'You’re all set',
  };

  return <section className="calmer-request-panel space-y-4" aria-labelledby="demo-receipt-heading">
    <p className="pf-eyebrow">Fictional preview · No payment</p>
    <h2 id="demo-receipt-heading" tabIndex={-1} ref={heading}>{title[screen]}</h2>
    {screen === 'checkout' && <>
      <p>Here’s the breakdown for this sample visit. Pauses and scheduling buffers are not billed.</p>
      <dl className="space-y-2">
        <div className="flex flex-wrap justify-between gap-2"><dt>Travel · {minutes.travel} min</dt><dd>{formatVisitPrice(estimate.travelCents)}</dd></div>
        <div className="flex flex-wrap justify-between gap-2"><dt>On-site time · {minutes.work} min</dt><dd>{formatVisitPrice(estimate.workCents)}</dd></div>
      </dl>
      <div className="calmer-estimate-total"><span>Sample total</span><strong>{formatVisitPrice(estimate.totalCents)}</strong></div>
      <p>No payment was taken.</p>
      <button type="button" className="pf-button pf-button--green" onClick={() => setScreen('rating')}>Continue to feedback</button>
    </>}
    {screen === 'rating' && <>
      <p>One tap is enough. You can also skip this.</p>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Visit rating">
        {visitRatings.map(value => <button key={value} type="button" className="pf-button"
          aria-pressed={rating === value} onClick={() => setRating(value)}>
          <span aria-hidden="true">{faces[value]} </span>{visitRatingLabels[value]}
        </button>)}
      </div>
      <label className="grid gap-1">Anything you’d like us to know? (Optional)
        <textarea className="rounded border p-2" rows={3} maxLength={500} value={comment} onChange={event => { setComment(event.target.value); if (!event.target.value.trim()) { setShareReview(false); setNamed(false); setDisplayName(''); } }} />
      </label>
      {comment.trim() && <>
        <label className="flex items-start gap-2"><input type="checkbox" checked={shareReview} onChange={event => { setShareReview(event.target.checked); if (!event.target.checked) { setNamed(false); setDisplayName(''); } }} />You may share my comment on your website or social media. (Optional)</label>
        {shareReview && <>
          <label className="flex items-center gap-2"><input type="radio" name="demo-review-name" checked={!named} onChange={() => setNamed(false)} />Keep me anonymous</label>
          <label className="flex items-center gap-2"><input type="radio" name="demo-review-name" checked={named} onChange={() => setNamed(true)} />Use a public display name</label>
          {named && <label className="grid gap-1">Public display name<input className="min-h-11 rounded border p-2" maxLength={60} value={displayName} onChange={event => setDisplayName(event.target.value)} /></label>}
        </>}
      </>}
      <button type="button" className="pf-button pf-button--green" disabled={shareReview && named && !displayName.trim()} onClick={() => setScreen('tip')}>Continue to optional tip</button>
      <button type="button" className="pf-text-link" onClick={() => { setRating(null); setComment(''); setShareReview(false); setNamed(false); setDisplayName(''); setScreen('tip'); }}>Skip feedback</button>
      <p className="text-sm">This preview saves nothing and publishes nothing.</p>
    </>}
    {screen === 'tip' && <>
      <p>{visitTipThankYou}</p>
      <p>{visitTipOptionalMessage}</p>
      <p>These choices are based on the {formatVisitPrice(estimate.workCents)} on-site work, not travel.</p>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Optional tip choices">
        {visitTipRates.filter(value => value !== 0).map(value => <button key={value} type="button"
          className="pf-button" aria-pressed={selectedTip === value} onClick={() => setTip(value)}>
          {value}% · {formatVisitPrice(previewVisitTip(estimate.workCents, value))}
        </button>)}
      </div>
      <p role="status">Sample total with tip: {formatVisitPrice(estimate.totalCents + tipCents)}. No payment will be taken.</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="pf-button pf-button--green" onClick={() => { setTip(selectedTip); setScreen('thanks'); }}>Confirm sample tip</button>
        <button type="button" className="pf-button" onClick={() => { setTip(0); setScreen('thanks'); }}>No tip</button>
      </div>
    </>}
    {screen === 'thanks' && <>
      <p>{tipCents > 0 ? `Thank you for choosing a ${formatVisitPrice(tipCents)} sample tip. Nothing was charged.` : rating ? 'Thanks for sharing your feedback.' : 'Thanks for trying the preview.'}</p>
      <p>Would you like to choose a date and time for another visit?</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="pf-button pf-button--green" onClick={() => setScreen('another')}>Book another visit</button>
        <button type="button" className="pf-button" onClick={() => setScreen('done')}>Not for now</button>
      </div>
    </>}
    {screen === 'another' && <form className="grid gap-4" onSubmit={event => { event.preventDefault(); if (date) setScreen('requested'); }}>
      <p>Choose an example date and time preference. This will not reserve a visit.</p>
      <label className="grid gap-1" htmlFor="demo-next-date">Preferred date
        <input className="min-h-11 rounded border p-2" id="demo-next-date" type="date" required value={date} onChange={event => setDate(event.target.value)} />
      </label>
      <label className="grid gap-1" htmlFor="demo-next-time">Preferred time
        <select className="min-h-11 rounded border p-2" id="demo-next-time" value={time} onChange={event => setTime(event.target.value)}>
          <option>Flexible</option><option>Morning</option><option>Afternoon</option>
        </select>
      </label>
      <button type="submit" className="pf-button pf-button--green">Preview next request</button>
      <button type="button" className="pf-text-link" onClick={() => setScreen('thanks')}>Go back</button>
    </form>}
    {screen === 'requested' && <>
      <p>{new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(`${date}T12:00:00Z`))} · {time}</p>
      <p>In the real flow, Abe would confirm an available time. Nothing was submitted or reserved in this preview.</p>
      <button type="button" className="pf-text-link" onClick={() => setScreen('thanks')}>Back to next-visit choices</button>
    </>}
    {screen === 'done' && <p>No new visit was requested. Thanks for walking through the preview.</p>}
    {(screen === 'done' || screen === 'requested') && <button type="button" className="pf-button" onClick={onRestart}>Restart walkthrough</button>}
  </section>;
}
