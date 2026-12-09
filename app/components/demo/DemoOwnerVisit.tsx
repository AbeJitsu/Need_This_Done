'use client';

import { useEffect, useState } from 'react';
import { readVisitMeter, visitMeterDisplay, visitMeterActionLabels, visitCustomerMeterLabels, visitCustomerMeterStatus, type VisitMeterAction } from '@/lib/visit-meter';
import { calculateMeteredVisit, formatVisitPrice } from '@/lib/visit-pricing';

import type { DemoVisitSnapshot } from './demoJourney';
type Event = { action: VisitMeterAction; atMs: number };
type Receipt = { name: string; description: string; cents: number; job: string };
const jobRef = 'DEMO-0001';
const minute = 60_000;

export default function DemoOwnerVisit({ rates, limits, onRestart, onSnapshot }: {
  rates: Parameters<typeof calculateMeteredVisit>[0];
  limits: { travel: number; work: number };
  onRestart: () => void;
  onSnapshot?: (snapshot: DemoVisitSnapshot) => void;
}) {
  const [events, setEvents] = useState<Event[]>([]);
  const [now, setNow] = useState(0);
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  const [file, setFile] = useState<File | null>(null);
  const [description, setDescription] = useState('');
  const [amount, setAmount] = useState('');
  const [job, setJob] = useState(jobRef);
  const [notice, setNotice] = useState('');
  const [filter, setFilter] = useState('all');
  useEffect(() => { onSnapshot?.({events,now,rates,limits}); }, [events,now,onSnapshot,rates,limits]);
  const meter = readVisitMeter(events, now);
  if (!meter) return <p>Sample meter unavailable.</p>;
  const display = visitMeterDisplay({ ...meter, sampledAtMs: now }, 0);
  const status = visitCustomerMeterStatus(meter);
  const cost = calculateMeteredVisit(rates, limits, { travelSeconds: meter.travelSeconds, workSeconds: meter.onSiteSeconds });
  const finished = meter.stage === 'checked_out' || meter.stage === 'no_answer';
  const amountCents = Math.round(Number(amount) * 100);

  function addReceipt() {
    if (!file || !file.type.startsWith('image/') || file.size > 5 * 1024 * 1024 || !amount.trim() || !Number.isSafeInteger(amountCents) || amountCents < 0) {
      setNotice('Choose a sample image under 5 MB and a valid amount.'); return;
    }
    setReceipts(previous => [...previous, { name: file.name, description: description.trim(), cents: amountCents, job }]);
    setFile(null); setDescription(''); setAmount(''); setNotice('Sample receipt added to this preview only.');
  }

  return <div className="space-y-4">
    <p><strong>Job {jobRef}</strong> · Fictional visit</p>
    <div role="status" className="rounded border p-3 space-y-2">
      <p className="font-semibold">{status ? visitCustomerMeterLabels[status] : 'Confirmed · Not started'}</p>
      {display.contactRemainingSeconds !== null && <p>Contact window: {Math.ceil(display.contactRemainingSeconds / 60)} minutes remaining</p>}
      {cost && <dl className="grid grid-cols-2 gap-2">
        <dt>Travel · {cost.minutes.travel} min</dt><dd>{formatVisitPrice(cost.travelCents)}</dd>
        <dt>On site · {cost.minutes.work} min</dt><dd>{formatVisitPrice(cost.workCents)}</dd>
        <dt>Sample total</dt><dd>{formatVisitPrice(cost.totalCents)}</dd>
      </dl>}
      {cost && (cost.travelOverCap || cost.workOverCap) && <p>Agreed limit reached. Additional time would require customer approval.</p>}
    </div>
    {!finished && <>
      <div className="pf-actions">{display.actions.map(action => <button key={action} type="button" className="pf-button pf-button--green" onClick={() => setEvents(previous => [...previous, { action, atMs: now }])}>{visitMeterActionLabels[action]}</button>)}</div>
      {meter.stage !== 'ready' && <div className="pf-actions">
        {[5, 15, 20].map(minutes => <button key={minutes} type="button" className="pf-button" onClick={() => setNow(value => value + minutes * minute)}>Advance sample {minutes} min</button>)}
      </div>}
      <p className="text-sm">Sample time advances only with these controls. Pauses are unpaid. No real charge or notification.</p>
    </>}
    {finished && <>
      <p>Visit ended. Sample itemized summary only; no payment collected.</p>
      <h3>Private expense receipts</h3>
      <form className="grid gap-3" onSubmit={event => { event.preventDefault(); addReceipt(); }}>
        <label className="grid gap-1">Link to<select className="min-h-11 rounded border p-2" value={job} onChange={event => setJob(event.target.value)}><option value={jobRef}>Job {jobRef}</option><option value="overhead">General business expense</option></select></label>
        <label className="grid gap-1">Sample receipt photo<input key={receipts.length} type="file" accept="image/*" capture="environment" onChange={event => setFile(event.target.files?.[0] ?? null)} /></label>
        <label className="grid gap-1">Expense amount ($)<input type="number" min="0" step="0.01" required className="min-h-11 rounded border p-2" value={amount} onChange={event => setAmount(event.target.value)} /></label>
        <label className="grid gap-1">Description (optional)<input maxLength={120} className="min-h-11 rounded border p-2" value={description} onChange={event => setDescription(event.target.value)} /></label>
        <button type="submit" className="pf-button pf-button--green">Add sample receipt</button>
      </form>
      {notice && <p role="status">{notice}</p>}
      <label className="grid gap-1">Filter receipts<select className="min-h-11 rounded border p-2" value={filter} onChange={event => setFilter(event.target.value)}><option value="all">All sample receipts</option><option value={jobRef}>This job</option><option value="overhead">General expenses</option></select></label>
      <ul className="space-y-2">{receipts.filter(receipt => filter === 'all' || receipt.job === filter).map((receipt, index) => <li key={index} className="rounded border p-3"><strong>{receipt.job}</strong> · {formatVisitPrice(receipt.cents)}<br />{receipt.description || 'Receipt'} · {receipt.name}</li>)}</ul>
      <p className="text-sm">Use fictional receipt images only. Nothing is uploaded, persisted, shared with customers or used for tax records.</p>
      {!onSnapshot && <button type="button" className="pf-button" onClick={onRestart}>Restart walkthrough</button>}
    </>}
  </div>;
}
