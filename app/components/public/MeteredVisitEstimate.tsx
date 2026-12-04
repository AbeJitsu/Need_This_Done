"use client";

import { estimateMeteredVisit, formatVisitPrice, visitEstimateSettings, visitMeteredRates } from "@/lib/visit-pricing";

export default function MeteredVisitEstimate({ id, work, travel, onWork, onTravel }: {
  id: string; work: number; travel: number;
  onWork: (minutes: number) => void; onTravel: (minutes: number) => void;
}) {
  const estimate = estimateMeteredVisit(visitMeteredRates, { travel, work });
  return <>
    <div className="calmer-quick-times" role="group" aria-label="Quick work estimates">
      {visitEstimateSettings.quickWorkMinutes.map(minutes => (
        <button type="button" key={minutes} className="calmer-duration-option"
          aria-pressed={work === minutes} onClick={() => onWork(minutes)}>{minutes} min work</button>
      ))}
    </div>
    <label htmlFor={id + '-work'}>Estimated work: {work} minutes</label>
    <input id={id + '-work'} type="range" min={1} max={visitEstimateSettings.maxWorkMinutes}
      value={work} aria-valuetext={work + ' minutes'} onChange={event => onWork(Number(event.target.value))} />
    <label htmlFor={id + '-travel'}>Example drive time</label>
    <input id={id + '-travel'} type="number" min={0} max={visitEstimateSettings.maxTravelMinutes} step={1}
      inputMode="numeric" value={travel} onChange={event => {
        const minutes = Number(event.target.value);
        if (Number.isInteger(minutes) && minutes >= 0 && minutes <= visitEstimateSettings.maxTravelMinutes) onTravel(minutes);
      }} />
    <p>This is a sample drive time, not a route lookup. We’ll agree on the actual travel estimate and its price cap before booking.</p>
    {estimate && <div aria-live="polite" aria-atomic="true">
      <dl>
        <dt>Estimated travel ({travel} min)</dt><dd>{formatVisitPrice(estimate.travelCents)}</dd>
        <dt>Estimated work ({work} min)</dt><dd>{formatVisitPrice(estimate.workCents)}</dd>
      </dl>
      <div className="calmer-estimate-total"><span>Estimated total</span><strong>{formatVisitPrice(estimate.totalCents)}</strong></div>
    </div>}
  </>;
}
