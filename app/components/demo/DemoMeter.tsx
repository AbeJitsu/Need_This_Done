'use client';

import { useState } from 'react';
import { readVisitMeter, visitCustomerMeterLabels, visitCustomerMeterStatus, type VisitMeterAction } from '@/lib/visit-meter';
import { calculateMeteredVisit, formatVisitPrice, visitMeteredRates } from '@/lib/visit-pricing';

import type {DemoVisitSnapshot} from './demoJourney';
const minute = 60_000;
const events: readonly { action: VisitMeterAction; atMs: number }[] = [
  { action: 'depart', atMs: 0 },
  { action: 'arrive', atMs: 15 * minute },
  { action: 'with_customer', atMs: 15 * minute },
  { action: 'pause', atMs: 25 * minute },
  { action: 'resume', atMs: 30 * minute },
  { action: 'checkout', atMs: 50 * minute },
];

const frames = [
  { through: 0, now: 0, note: 'You’re booked. This is where you can check your visit’s progress.', next: 'Show departure' },
  { through: 1, now: 0, note: 'Abe is on the way. Estimated drive: 15 minutes.', next: 'Show arrival' },
  { through: 2, now: 15 * minute, note: 'Abe has arrived. Your arrival notice would link to this page.', next: 'Show visit in progress' },
  { through: 3, now: 20 * minute, note: 'Abe is with you. The visit timer now includes time on site.', next: 'Show a pause' },
  { through: 4, now: 27 * minute, note: 'The timer isn’t adding minutes while paused.', next: 'Show the timer resume' },
  { through: 5, now: 33 * minute, note: 'The timer is running again. Paused time isn’t included.', next: 'Show completed visit' },
  { through: 6, now: 50 * minute, note: 'The timer stopped at checkout. You can review the breakdown next.', next: 'Review sample checkout' },
] as const;

export default function DemoMeter({ onNext, snapshot, shared, onCancel }: { onNext: () => void; snapshot?: DemoVisitSnapshot; shared?: boolean; onCancel?: () => void }) {
  const [step, setStep] = useState(0);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const frame = frames[step];
  const meter = readVisitMeter(shared ? (snapshot?.events ?? []) : events.slice(0, frame.through), shared ? (snapshot?.now ?? 0) : frame.now);
  const status = visitCustomerMeterStatus(meter);
  const price = meter && calculateMeteredVisit(snapshot?.rates ?? visitMeteredRates, snapshot?.limits ?? { travel: 15, work: 30 }, {
    travelSeconds: meter.travelSeconds, workSeconds: meter.onSiteSeconds,
  });

  return <section className="calmer-request-panel space-y-5" aria-labelledby="demo-meter-heading">
    <header>
      <p className="pf-eyebrow">Customer view · sample visit</p>
      <h2 id="demo-meter-heading">Visit status</h2>
    </header>
    <div className="space-y-3" role="status" aria-atomic="true">
      <p className="text-2xl font-semibold">{meter?.stage === 'checked_out' ? 'Visit complete'
        : status ? visitCustomerMeterLabels[status] : 'Appointment confirmed'}</p>
      <p>{shared ? 'This view follows the owner’s sample timer. Paused time is not billed.' : frame.note}</p>
      {price && meter && meter.stage !== 'ready' && <div className="rounded-xl border p-4">
        <p className="text-2xl font-semibold tabular-nums">{price.minutes.travel + price.minutes.work} min</p>
        <dl className="mt-2 space-y-1">
          <div className="flex justify-between gap-3"><dt>Travel · {price.minutes.travel} min</dt><dd>{formatVisitPrice(price.travelCents)}</dd></div>
          <div className="flex justify-between gap-3"><dt>On site · {price.minutes.work} min</dt><dd>{formatVisitPrice(price.workCents)}</dd></div>
          <div className="flex justify-between gap-3 border-t pt-2 font-semibold"><dt>{meter.stage === 'checked_out' ? 'Sample total' : 'Sample total so far'}</dt><dd>{formatVisitPrice(price.totalCents)}</dd></div>
        </dl>
      </div>}
    </div>
    <div className="space-y-2">
      {shared && onCancel && (!meter || meter.stage === 'ready' || meter.stage === 'travel') && <div className="space-y-2">
        {!confirmCancel ? <button type="button" className="pf-button" onClick={() => setConfirmCancel(true)}>Cancel visit</button> : <>
          <h3>Cancel this sample visit?</h3>
          <p>{price?.minutes.travel ?? 0} completed travel minutes so far. The sample travel amount at your agreed rate and limit is {formatVisitPrice(price?.travelCents ?? 0)}. No real charge will be made.</p>
          <button type="button" className="pf-button pf-button--green" onClick={onCancel}>Confirm cancellation</button>
          <button type="button" className="pf-button" onClick={() => setConfirmCancel(false)}>Keep my visit</button>
        </>}
      </div>}
      <p className="text-sm">Walkthrough controls only. No notice sent and no payment taken.</p>
      {(!shared || meter?.stage === 'checked_out' || meter?.stage === 'no_answer') && <button type="button" className="pf-button pf-button--green" onClick={() => {
        if (shared || step === frames.length - 1) onNext();
        else setStep(step + 1);
      }}>{shared ? 'Review sample checkout' : frame.next}</button>}
    </div>
  </section>;
}
