'use client';

import { useEffect, useState, type ReactNode } from 'react';
import type { ProtectedVisitMeter as Meter } from '@/hooks/useProtectedVisitReceipt';
import {
  visitCustomerMeterLabels, visitMeterActionLabels, visitMeterDisplay, type VisitMeterAction,
} from '@/lib/visit-meter';
import TestMeteredSummary from '@/components/public/TestMeteredSummary';
import { formatVisitPrice } from '@/lib/visit-pricing';

const easternTime = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
});

export default function ProtectedVisitMeter({ meter, onStep, disabled = false, children }: {
  meter: Meter; onStep?: (step: VisitMeterAction) => void; disabled?: boolean; children?: ReactNode;
}) {
  const [reviewCheckout, setReviewCheckout] = useState(false);
  const [tick, setTick] = useState<{ sampleAt: number; sinceSampleMs: number }>();
  const sample = meter.operator;
  useEffect(() => {
    if (!sample || sample.stage === 'ready' || sample.stage === 'checked_out' || sample.stage === 'no_answer') return;
    const loaded = performance.now();
    const timer = window.setInterval(() => setTick({ sampleAt: sample.sampledAtMs, sinceSampleMs: performance.now() - loaded }), 1000);
    return () => window.clearInterval(timer);
  }, [sample]);
  const display = sample ? visitMeterDisplay(sample, tick?.sampleAt === sample.sampledAtMs ? tick.sinceSampleMs : 0) : null;
  const elapsed = display?.elapsedSeconds ?? meter.elapsedSeconds;
  return <section aria-label="Test visit progress" className="my-4 space-y-3">
    <h3>Visit progress (test)</h3>
    <p role="status">{meter.status ? visitCustomerMeterLabels[meter.status] : (onStep ? 'Ready to start.' : 'Waiting for Abe to head out.')}</p>
    {meter.status === 'on_my_way' && meter.eta && (meter.eta.past
      ? <p>The original arrival estimate has passed. This page will update when Abe arrives.</p>
      : <p>Estimated arrival: around <time dateTime={meter.eta.around}>{easternTime.format(new Date(meter.eta.around))}</time>.</p>)}
    {meter.status && !meter.checkout && <p>Elapsed: {Math.floor(elapsed / 60)} min {elapsed % 60} sec.</p>}
    {meter.runningEstimate && <div>
      <p>Test total so far: <strong>{formatVisitPrice(meter.runningEstimate.totalCents)}</strong></p>
      <p>Travel {formatVisitPrice(meter.runningEstimate.travelCents)} · On site {formatVisitPrice(meter.runningEstimate.onSiteCents)}. No payment is taken.</p>
      {meter.runningEstimate.travelAtLimit && <p>The agreed travel limit has been reached.</p>}
      {meter.runningEstimate.onSiteAtLimit && <p>The agreed on-site limit has been reached.</p>}
    </div>}
    {display?.contactRemainingSeconds != null && <p>Time to connect: {Math.ceil(display.contactRemainingSeconds / 60)} min.</p>}
    {onStep && display?.actions.length ? <>
      <div className="pf-actions">
        {display.actions.map(step => <button type="button" key={step} className="pf-button" disabled={disabled}
          aria-expanded={step === 'checkout' ? reviewCheckout : undefined}
          onClick={() => {
            if (step === 'checkout') setReviewCheckout(value => !value);
            else { setReviewCheckout(false); onStep(step); }
          }}>{visitMeterActionLabels[step]}</button>)}
      </div>
      {reviewCheckout && display.actions.includes('checkout') && <div role="group" aria-label="Review test checkout">
        <p>{meter.runningEstimate && <>Test total so far: {formatVisitPrice(meter.runningEstimate.totalCents)}. </>}
          Confirm to stop the timer and save the final summary. No payment will be taken.</p>
        <div className="pf-actions">
          <button type="button" className="pf-button" disabled={disabled} onClick={() => setReviewCheckout(false)}>Keep visit open</button>
          <button type="button" className="pf-button pf-button--green" disabled={disabled}
            onClick={() => { setReviewCheckout(false); onStep('checkout'); }}>Confirm test checkout</button>
        </div>
      </div>}
    </> : null}
    {meter.checkout && <TestMeteredSummary id="protected-checkout-heading" details={meter.checkout}>{children}</TestMeteredSummary>}
  </section>;
}
