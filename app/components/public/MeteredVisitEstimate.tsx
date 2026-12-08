"use client";

import { CALMER_VISIT_SPACING_MESSAGE } from "@/lib/calmer-public";
import { VISIT_BREAK_MINUTES } from "@/lib/visit-scheduling";
import { estimateMeteredVisit, formatVisitPrice, visitEstimateSettings, visitMeteredRates } from "@/lib/visit-pricing";

export default function MeteredVisitEstimate({ id, work, travel, onWork, onTravel }: {
  id: string; work: number; travel: number;
  onWork: (minutes: number) => void; onTravel: (minutes: number) => void;
}) {
  const estimate = estimateMeteredVisit(visitMeteredRates, { travel, work });
  return <div className="grid min-w-0 gap-5">
    <div className="grid min-w-0 gap-3">
      <div className="calmer-quick-times grid grid-cols-2 gap-2 sm:grid-cols-4" role="group" aria-label="Quick work estimates">
        {visitEstimateSettings.quickWorkMinutes.map(minutes => (
          <button type="button" key={minutes} className="calmer-duration-option min-h-11"
            aria-pressed={work === minutes} onClick={() => onWork(minutes)}>{minutes} min work</button>
        ))}
      </div>
      <div className="grid min-w-0 gap-1">
        <label htmlFor={id + '-work'}>Estimated work: {work} minutes</label>
        <input className="block w-full min-w-0 accent-emerald-700" id={id + '-work'} type="range" min={1} max={visitEstimateSettings.maxWorkMinutes}
          value={work} aria-valuetext={work + ' minutes'} onChange={event => onWork(Number(event.target.value))} />
      </div>
    </div>
    <div className="grid min-w-0 gap-1">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <label htmlFor={id + '-travel'}>Example drive time</label>
        <div className="flex shrink-0 items-center gap-2">
          <input className="min-h-11 w-20 rounded-md border border-current bg-white px-2 text-right tabular-nums"
            id={id + '-travel'} type="number" min={0} max={visitEstimateSettings.maxTravelMinutes} step={1}
            inputMode="numeric" value={travel} onChange={event => {
              const minutes = Number(event.target.value);
              if (Number.isInteger(minutes) && minutes >= 0 && minutes <= visitEstimateSettings.maxTravelMinutes) onTravel(minutes);
            }} />
          <span aria-hidden="true">min</span>
        </div>
      </div>
      <p className="!my-0 text-sm leading-snug">Sample drive time, not a live route. We’ll confirm travel and its cap before booking.</p>
    </div>
    {estimate && <div className="grid min-w-0 gap-2" aria-live="polite" aria-atomic="true">
      <dl className="!m-0 grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 gap-y-2 text-sm">
        <dt>Example travel charge ({travel} min drive)</dt><dd className="!m-0 whitespace-nowrap text-right tabular-nums">{formatVisitPrice(estimate.travelCents)}</dd>
        <dt>Estimated work ({work} min)</dt><dd className="!m-0 whitespace-nowrap text-right tabular-nums">{formatVisitPrice(estimate.workCents)}</dd>
      </dl>
      <div className="calmer-estimate-total"><span>Estimated total</span><strong>{formatVisitPrice(estimate.totalCents)}</strong></div>
      <div className="grid gap-1 text-sm leading-snug">
        <p className="!my-0"><strong>Example gap between appointments</strong></p>
        <p className="!my-0">{travel + VISIT_BREAK_MINUTES} min total: {travel} min driving + a free {VISIT_BREAK_MINUTES}-min break</p>
        <p className="!my-0">{CALMER_VISIT_SPACING_MESSAGE}</p>
      </div>
    </div>}
  </div>;
}
