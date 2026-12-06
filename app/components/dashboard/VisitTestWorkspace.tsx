"use client";

import TestMeteredSummary, { type TestMeteredSummaryDetails } from '@/components/public/TestMeteredSummary';
import ManualVisitProposal from '@/components/dashboard/ManualVisitProposal';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { visitRatingLabels, type VisitRating } from '@/lib/visit-feedback';
import { visitPanelId, visitReference } from '@/lib/visit-link';
import type { readTimeSuggestion, SuggestedVisitEstimate } from '@/lib/visit-time-suggestion';
import type { VisitChangeKind } from '@/lib/visit-change-request';
import { testMeteredQuoteMinutes, type readTestMeteredOffer } from '@/lib/visit-billing-consent';
import { estimateMeteredVisit, formatVisitPrice, visitEstimateSettings } from '@/lib/visit-pricing';
import { visitMeterDisplay, type VisitMeterAction, type VisitMeterSample } from '@/lib/visit-meter';
import { visitStates, type VisitAction, type VisitWorkflow } from '@/lib/visit-workflow';
import { citrusDaylightWindow, easternVisitDate, formatVisitStart, MAX_DRIVE_MINUTES, VISIT_BREAK_MINUTES, visitTravelWindow } from '@/lib/visit-scheduling';

const labels: Record<Exclude<VisitAction, 'accept_test' | 'reschedule_test' | 'cancel_test'>, string> = {
  review: 'Review', decline: 'Decline', card_ready_test: 'Simulate saved card',
  arrive_test: 'Arrive (test)', checkout_test: 'Check out (test)',
};
type Visit = {
  reference: string;
  name: string;
  goals: string;
  estimatedLaborCents: number | null;
  requestOnly?: boolean;
  estimatedMinutes?: number;
  canRecordManualFollowUp?: boolean;
  manualFollowUpAt?: string | null;
  replyEmail?: string;
  metered?: boolean;
  bookedByCustomer?: boolean;
  checkoutSummary?: TestMeteredSummaryDetails | null;
  bookedTermsEstimate?: SuggestedVisitEstimate;
  meter?: VisitMeterSample | null;
  canQuoteMetered?: boolean;
  meteredOffer?: ReturnType<typeof readTestMeteredOffer>;
  preferredDate: string | null;
  preferredBlock: string;
  serviceZip: string;
  serviceAddress: string | null;
  scheduledStart: string | null;
  scheduledEnd: string | null;
  workflow: VisitWorkflow;
  feedback?: VisitRating | null;
  sandboxPayment?: boolean;
  canRevokeTracking?: boolean;
  canReissueClaim?: boolean;
  canSuggestTime?: boolean;
  suggestedTime?: ReturnType<typeof readTimeSuggestion>;
  pendingChange?: { id: string; kind: VisitChangeKind } | null;
  actions: VisitAction[];
};
type MeteredQuote = Parameters<typeof import('@/lib/visit-billing-consent').prepareTestMeteredOffer>[0];
const meterLabels: Record<VisitMeterAction, string> = {
  depart: 'On my way', arrive: 'Arrived', with_customer: 'With customer',
  pause: 'Pause', resume: 'Resume', checkout: 'Check out', no_answer: 'No answer',
};
const meterStatus: Record<VisitMeterSample['stage'], string> = {
  ready: 'Ready to leave', travel: 'On the way', waiting: 'Waiting for the customer',
  with_customer: 'With customer', checked_out: 'Checked out', no_answer: 'Visit ended: no answer',
};
const clockText = (seconds: number) => Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');

const money = (value: number) => (value / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });

export default function VisitTestWorkspace({ requestOnlyQueue = false }: { requestOnlyQueue?: boolean }) {
  const [visits, setVisits] = useState<Visit[]>([]);
  const [statusFilter, setStatusFilter] = useState('');
  const [dayFilter, setDayFilter] = useState('');
  const [followUpFilter, setFollowUpFilter] = useState('');
  const [error, setError] = useState('');
  const [visitError, setVisitError] = useState<{ reference: string; message: string } | null>(null);
  const [reissued, setReissued] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dates, setDates] = useState<Record<string, string>>({});
  const [drives, setDrives] = useState<Record<string, string>>({});
  const [now, setNow] = useState(Date.now());
  const [meterLoadedAt, setMeterLoadedAt] = useState(0);
  const openedVisit = useRef<string | null>(null);
  const load = useCallback(async () => {
    const result = await fetch('/api/visit-requests/owner', { cache: 'no-store' });
    if (!result.ok) throw new Error('Could not load test visits.');
    const body = await result.json();
    setMeterLoadedAt(Date.now());
    setVisits(body.visits);
  }, []);

  useEffect(() => { void load().catch(() => setError('Could not load test visits.')); }, [load]);
  useEffect(() => {
    // The hash is only a shortcut into the already authorized result set.
    // Native hash scrolling can run before the private list finishes loading.
    const jump = () => {
      const hash = window.location.hash;
      if (!hash.startsWith('#visit-') || !visitReference.test(hash.slice(7)) || openedVisit.current === hash) return;
      const panel = document.getElementById(hash.slice(1));
      if (!panel) return;
      openedVisit.current = hash;
      panel.scrollIntoView({ block: 'start' });
    };
    jump();
    window.addEventListener('hashchange', jump);
    return () => window.removeEventListener('hashchange', jump);
  }, [visits]);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  async function action(visit: Visit, next: VisitAction | 'revoke_tracking_test' | 'reissue_claim_test' | 'dismiss_change_test' | 'suggest_time_test' | 'meter_step_test' | 'record_manual_follow_up_test' | 'offer_booked_terms_test', details?: { date?: string; time?: string; driveMinutes?: number; changeId?: string; meteredQuote?: MeteredQuote; meterStep?: VisitMeterAction; quotedTravelMinutes?: number; bookedTermsCaps?: MeteredQuote['capMinutes'] }) {
    setBusy(true);
    setVisitError(null);
    setReissued(null);
    try {
      const result = await fetch('/api/visit-requests/owner', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reference: visit.reference, revision: visit.workflow.revision, action: next, ...details }),
      });
      if (!result.ok) {
        const body = await result.json();
        setVisitError({
          reference: visit.reference,
          message: typeof body.error === 'string' ? body.error : 'Action unavailable. Review the refreshed record.',
        });
      } else if (next === 'reissue_claim_test') {
        setReissued(visit.reference);
      } else if (next === 'meter_step_test' && (details?.meterStep === 'arrive' || details?.meterStep === 'depart')) {
        const body = await result.json();
        if (body.notificationTest === 'failed') setVisitError({
          reference: visit.reference, message: details.meterStep === 'arrive'
            ? 'Arrival saved, but the test timer notice failed.'
            : 'Departure saved, but the test on-the-way notice failed.',
        });
      } else if (next === 'suggest_time_test') {
        const body = await result.json();
        if (body.notificationTest === 'failed') setVisitError({
          reference: visit.reference,
          message: 'Suggested time saved, but the test notification failed. Do not assume it arrived.',
        });
      }
      await load();
    } catch {
      setVisitError({ reference: visit.reference, message: 'Could not verify action. Refresh before retrying.' });
    } finally {
      setBusy(false);
    }
  }

  type SlotAction = 'accept_test' | 'reschedule_test' | 'suggest_time_test';
  function saveTime(event: FormEvent<HTMLFormElement>, visit: Visit, slotAction: SlotAction) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const drive = values.get('drive');
    const quotedTravel = values.get('quotedTravel');
    let meteredQuote: MeteredQuote | undefined;
    if (slotAction !== 'suggest_time_test' && visit.canQuoteMetered && (slotAction === 'accept_test' || visit.metered)) {
      const mins = (name: string) => {
        const value = values.get(name);
        return typeof value === 'string' && value.trim() !== '' ? Number(value) : undefined;
      };
      const travel = mins('meteredTravel');
      const work = mins('meteredWork');
      const parsed = testMeteredQuoteMinutes.safeParse({
        estimateMinutes: { travel, work },
        capMinutes: { travel: mins('meteredTravelCap') ?? travel, work: mins('meteredWorkCap') ?? work },
      });
      if (!parsed.success || parsed.data.capMinutes.travel < parsed.data.estimateMinutes.travel || parsed.data.capMinutes.work < parsed.data.estimateMinutes.work) {
        setVisitError({ reference: visit.reference, message: 'Enter travel and on-site minutes. Each maximum must cover its estimate.' });
        return;
      }
      meteredQuote = parsed.data;
    }
    void action(visit, slotAction, {
      date: String(values.get('date') ?? ''), time: String(values.get('time') ?? ''),
      driveMinutes: typeof drive === 'string' && drive !== '' ? Number(drive) : undefined, meteredQuote,
      quotedTravelMinutes: typeof quotedTravel === 'string' && quotedTravel !== '' ? Number(quotedTravel) : undefined,
    });
  }

  function slotForm(visit: Visit, slotAction: SlotAction) {
    const suggesting = slotAction === 'suggest_time_test';
    const reschedule = slotAction === 'reschedule_test';
    const key = visit.reference + ':' + slotAction;
    const date = dates[key] ?? (reschedule ? '' : visit.preferredDate ?? '');
    const meteredQuote = !suggesting && visit.canQuoteMetered && (!reschedule || visit.metered);
    const fixed = meteredQuote && !reschedule && visit.suggestedTime?.reply === 'works' ? visit.suggestedTime : null;
    const chosenDay = fixed?.date ?? date;
    const daylight = chosenDay ? citrusDaylightWindow(chosenDay) : null;
    const neighbors = chosenDay ? visits.flatMap(other => other.reference !== visit.reference && other.scheduledStart
      && other.scheduledEnd && easternVisitDate(other.scheduledStart) === chosenDay
      ? [{ start: other.scheduledStart, end: other.scheduledEnd }] : []) : [];
    const drive = drives[key] ?? (fixed?.driveMinutes?.toString() ?? '');
    const travel = neighbors.length === 1 && drive !== '' ? visitTravelWindow(neighbors[0], Number(drive)) : null;
    return (
      <form onSubmit={event => saveTime(event, visit, slotAction)} className="my-4">
        <fieldset disabled={busy} className="min-w-0 space-y-3">
          <legend className="font-semibold">{suggesting ? 'Suggest a time (Eastern)' : reschedule ? 'Choose the new time (Eastern)' : meteredQuote ? 'Offer a time (Eastern)' : 'Confirm the agreed time (Eastern)'}</legend>
          <p>Choose a time at least 24 hours ahead. The estimated visit must finish in daylight. No real confirmation is sent.</p>
          {daylight && <p>Estimated daylight booking window: {formatVisitStart(daylight.start)} to {formatVisitStart(daylight.end)}</p>}
          {fixed ? <p>Time accepted by the customer: {formatVisitStart(fixed.start)}
            <input type="hidden" name="date" value={fixed.date} /><input type="hidden" name="time" value={fixed.time} />
          </p> : <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block min-w-0">
              Visit date
              <input name="date" type="date" value={date} onChange={event => {
                setDates(current => ({ ...current, [key]: event.target.value }));
                setDrives(current => ({ ...current, [key]: '' }));
              }} required className="block min-h-11 w-full min-w-0 rounded border p-2" />
            </label>
            <label className="block min-w-0">
              Start time (Eastern)
              <input name="time" type="time" required className="block min-h-11 w-full min-w-0 rounded border p-2" />
            </label>
          </div>}
          <label className="block min-w-0">
            Drive minutes (when another visit is booked)
            <input name="drive" type="number" min={0} max={MAX_DRIVE_MINUTES} step={1} inputMode="numeric" value={drive}
              onChange={event => setDrives(current => ({ ...current, [key]: event.target.value }))}
              className="block min-h-11 w-full min-w-0 rounded border p-2" />
          </label>
          <p>Enter just the estimated drive between stops. The scheduler adds a separate {VISIT_BREAK_MINUTES}-minute break. The break is not billed; the visit quote uses its own travel estimate.</p>
          {neighbors.length > 1 && <p>The loaded calendar already has two visits on this date. Choose another day.</p>}
          {neighbors.length === 1 && <div className="rounded border p-3">
            <p>Already booked: {formatVisitStart(neighbors[0].start)} to {formatVisitStart(neighbors[0].end)}.</p>
            {travel ? <>
              <p>{drive} min driving + {VISIT_BREAK_MINUTES} min break = {travel.totalMinutes} min between visits.</p>
              <p>If booking before: finish by {formatVisitStart(travel.latestFinishBefore)}.</p>
              <p>If booking after: start from {formatVisitStart(travel.earliestStartAfter)}.</p>
              <p>These times only account for the gap. The server rechecks the calendar, daylight and notice before saving.</p>
            </> : <p>Enter a drive estimate to see the time needed around this visit.</p>}
          </div>}
          {suggesting && <label className="block min-w-0">
            Estimated drive to customer (minutes)
            <input name="quotedTravel" type="number" min={0} max={visitEstimateSettings.maxTravelMinutes} step={1} inputMode="numeric"
              className="block min-h-11 w-full min-w-0 rounded border p-2" />
            <span>Enter the drive to this customer to include its cost in their estimate. Don’t include the break.</span>
          </label>}
          {meteredQuote && <fieldset className="rounded border p-3">
            <legend>Metered quote (test)</legend>
            <p>Use the expected drive to this customer, not the calendar gap. Leave a maximum blank to match its estimate. Changing the slot requires fresh consent.</p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label>Travel estimate (minutes)<input required name="meteredTravel" type="number" min={0} max={visitEstimateSettings.maxTravelMinutes}
                defaultValue={visit.meteredOffer?.estimateMinutes.travel} className="block min-h-11 w-full rounded border p-2" /></label>
              <label>On-site estimate (minutes)<input required name="meteredWork" type="number" min={1} max={visitEstimateSettings.maxWorkMinutes}
                defaultValue={visit.meteredOffer?.estimateMinutes.work ?? visitEstimateSettings.defaultWorkMinutes} className="block min-h-11 w-full rounded border p-2" /></label>
              <label>Travel maximum (minutes)<input name="meteredTravelCap" type="number" min={0} max={visitEstimateSettings.maxTravelMinutes}
                defaultValue={visit.meteredOffer?.capMinutes.travel} className="block min-h-11 w-full rounded border p-2" /></label>
              <label>On-site maximum (minutes)<input name="meteredWorkCap" type="number" min={1} max={visitEstimateSettings.maxWorkMinutes}
                defaultValue={visit.meteredOffer?.capMinutes.work} className="block min-h-11 w-full rounded border p-2" /></label>
            </div>
          </fieldset>}
          <button type="submit" className="pf-button pf-button--green">{suggesting ? 'Save suggestion (test)' : reschedule ? 'Save new time (test)' : meteredQuote ? 'Offer visit (test)' : 'Confirm visit (test)'}</button>
        </fieldset>
      </form>
    );
  }

  function bookedTermsForm(visit: Visit) {
    const estimate = visit.bookedTermsEstimate;
    if (!estimate) return null;
    const inputSpecs = [
      { name: 'travel', label: 'Travel limit (minutes)', minimum: estimate.travelMinutes, maximum: visitEstimateSettings.maxTravelMinutes },
      { name: 'work', label: 'On-site limit (minutes)', minimum: estimate.workMinutes, maximum: visitEstimateSettings.maxWorkMinutes },
    ] as const;
    return <form className="my-4 rounded border p-3" onSubmit={event => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      const travel = Number(data.get('travel'));
      const work = Number(data.get('work'));
      void action(visit, 'offer_booked_terms_test', { bookedTermsCaps: { travel, work } });
    }}>
      <fieldset disabled={busy}>
        <legend className="font-semibold">Separate test payment terms</legend>
        <p>The visit is booked. The customer still needs to agree to these limits before the test timer can start.</p>
        <p>Saved estimate: {estimate.travelMinutes} travel min · {formatVisitPrice(estimate.travelCents)}; {estimate.workMinutes} on-site min · {formatVisitPrice(estimate.workCents)}.</p>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {inputSpecs.map(spec => <label key={spec.name}>{spec.label}
            <input className="block w-full rounded border p-2" name={spec.name} type="number" inputMode="numeric"
              min={spec.minimum} max={spec.maximum} step={1} required defaultValue={spec.minimum} />
          </label>)}
        </div>
        <button type="submit" className="pf-button pf-button--green mt-2">Save test terms</button>
      </fieldset>
    </form>;
  }

  function meterPanel(visit: Visit) {
    const sample = visit.meter;
    if (!sample) return null;
    const display = visitMeterDisplay(sample, now - meterLoadedAt);
    return <fieldset className="my-4 rounded border p-3" disabled={busy}>
      <legend className="font-semibold">Visit timer (test)</legend>
      <p role="status">{meterStatus[sample.stage]}{sample.paused ? ' · Paused' : ''}</p>
      <p>Elapsed visit time: {clockText(display.elapsedSeconds)}</p>
      {display.contactRemainingSeconds !== null && (
        <p>{display.contactRemainingSeconds === 0 ? 'Contact window ended.' : 'Contact window: ' + clockText(display.contactRemainingSeconds) + ' remaining.'}</p>
      )}
      <p>No card or charge. Departure and arrival may record simulated notices.</p>
      <div className="flex flex-wrap gap-2">
        {display.actions.map(next => <button key={next} type="button" className="pf-button pf-button--green"
          onClick={() => { void action(visit, 'meter_step_test', { meterStep: next }); }}>{meterLabels[next]}</button>)}
      </div>
    </fieldset>;
  }

  const visibleVisits = requestOnlyQueue
    ? visits.filter(visit => visit.requestOnly && (followUpFilter === ''
      || (followUpFilter === 'needs-reply' ? !visit.manualFollowUpAt : Boolean(visit.manualFollowUpAt))))
    : visits.filter(visit =>
      (!statusFilter || visit.workflow.state === statusFilter)
      && (!dayFilter || (visit.scheduledStart && easternVisitDate(visit.scheduledStart) === dayFilter)),
    );

  return (
    <section className="pf-wrap pf-feature-section">
      <h1>{requestOnlyQueue ? 'Visit requests (local test)' : 'Visit operations (local test)'}</h1>
      <p>{requestOnlyQueue
        ? 'Review fictional requests and track who needs a reply. Nothing here books a visit or sends a message.'
        : 'Fictional records only. Metered quotes reserve a slot and wait for the customer to agree. No real charges or messages.'}</p>
      {error && <p role="alert">{error}</p>}
      <button type="button" disabled={busy} onClick={() => { void load().catch(() => setError('Could not refresh.')); }}>Refresh</button>
      {requestOnlyQueue ? (
        <fieldset className="my-4 max-w-sm">
          <legend className="font-semibold">Filter requests</legend>
          <label htmlFor="visit-request-follow-up">Follow-up status</label>
          <select id="visit-request-follow-up" value={followUpFilter} onChange={event => setFollowUpFilter(event.target.value)} className="block min-h-11 w-full rounded border p-2">
            <option value="">All requests</option>
            <option value="needs-reply">Needs a reply</option>
            <option value="recorded">Follow-up recorded</option>
          </select>
        </fieldset>
      ) : (
        <fieldset className="my-4 grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
          <legend className="font-semibold">Filter test visits</legend>
          <div className="min-w-0">
            <label htmlFor="visit-test-status">Visit status</label>
            <select id="visit-test-status" value={statusFilter} onChange={event => setStatusFilter(event.target.value)} className="block min-h-11 w-full rounded border p-2">
              <option value="">All statuses</option>
              {visitStates.map(state => <option key={state} value={state}>{state.replace(/_/g, ' ')}</option>)}
            </select>
          </div>
          <div className="min-w-0">
            <label htmlFor="visit-test-date">Confirmed date (Eastern)</label>
            <input id="visit-test-date" type="date" value={dayFilter} onChange={event => setDayFilter(event.target.value)} className="block min-h-11 w-full min-w-0 rounded border p-2" />
          </div>
          {(statusFilter || dayFilter) && <button type="button" className="pf-button" onClick={() => { setStatusFilter(''); setDayFilter(''); }}>Clear filters</button>}
        </fieldset>
      )}
      {visibleVisits.length === 0 && <p role="status">{statusFilter || dayFilter || followUpFilter ? 'No loaded requests match this filter.' : 'No test requests.'}</p>}
      {visibleVisits.map(visit => (
        <article className="calmer-request-panel scroll-mt-20" key={visit.reference} id={visitPanelId(visit.reference)}>
          <h2>{visit.name}</h2>
          <p>{visit.goals}</p>
          {visit.requestOnly && <>
            <p>Request received, not booked. Manual follow-up: {visit.replyEmail}</p>
            <ManualVisitProposal customerName={visit.name} requestedMinutes={visit.estimatedMinutes} />
            {visit.manualFollowUpAt ? <p>Manual follow-up recorded (test). Still not booked.</p>
              : visit.canRecordManualFollowUp && <button type="button" className="pf-button" disabled={busy}
                onClick={() => void action(visit, 'record_manual_follow_up_test')}>Record manual follow-up (test)</button>}
          </>}
          <p>Service location: {visit.serviceAddress ? visit.serviceAddress + ' · ' : ''}{visit.serviceZip}</p>
          <p>Requested: {visit.preferredDate || 'Flexible'} · {visit.preferredBlock}</p>
          <p>{visit.estimatedLaborCents !== null && <>Estimate: {money(visit.estimatedLaborCents)} · </>}{visit.workflow.state.replace(/_/g, ' ')}</p>
          {bookedTermsForm(visit)}
          {visit.meteredOffer && <p>Saved metered quote: {formatVisitPrice(estimateMeteredVisit(visit.meteredOffer.rates, visit.meteredOffer.estimateMinutes)?.totalCents ?? 0)}
            {' estimated · '}{formatVisitPrice(estimateMeteredVisit(visit.meteredOffer.rates, visit.meteredOffer.capMinutes)?.totalCents ?? 0)} maximum.</p>}
          {visit.scheduledStart && visit.scheduledEnd && (
            <p>{visit.metered && !visit.bookedByCustomer && !visit.meter ? 'Proposed' : 'Confirmed'} window (test): {formatVisitStart(visit.scheduledStart)} to {formatVisitStart(visit.scheduledEnd)}</p>
          )}
          {meterPanel(visit)}
          {visit.checkoutSummary && <TestMeteredSummary id={'owner-checkout-' + visit.reference} details={visit.checkoutSummary} />}
          {visit.workflow.events.length > 0 && (
            <details className="my-3">
              <summary className="cursor-pointer font-semibold">Visit history</summary>
              <ol className="ml-5 list-decimal">
                {visit.workflow.events.map((event, index) => (
                  <li key={index}>{event.state.replace(/_/g, ' ')} · {Number.isFinite(Date.parse(event.at)) ? formatVisitStart(event.at) : 'Time unavailable'}</li>
                ))}
              </ol>
            </details>
          )}
          {visit.workflow.startedAt && <p>Elapsed: {Math.max(0, Math.floor(((visit.workflow.endedAt ? Date.parse(visit.workflow.endedAt) : now) - Date.parse(visit.workflow.startedAt)) / 1000))} seconds</p>}
          {visit.workflow.state === 'in_progress' && visit.workflow.endedAt && <p>Timer stopped. Checkout is awaiting verification (test).</p>}
          {visit.workflow.simulatedArrivalCents !== undefined && <p>Simulated arrival: {money(visit.workflow.simulatedArrivalCents)}</p>}
          {visit.workflow.simulatedFinalCents !== undefined && <p>Simulated final balance: {money(visit.workflow.simulatedFinalCents)}</p>}
          {visitError?.reference === visit.reference && <p role="alert">{visitError.message}</p>}
          {visit.feedback && <p>Test visit feedback: {visitRatingLabels[visit.feedback]}.</p>}
          {visit.pendingChange && (
            <div className="my-4 rounded border p-3">
              <p><strong>Customer requested {visit.pendingChange.kind === 'cancel' ? 'cancellation' : 'a new time'} (test).</strong> The visit has not changed.</p>
              <button type="button" className="pf-button" disabled={busy} onClick={() => { void action(visit, 'dismiss_change_test', { changeId: visit.pendingChange?.id }); }}>Dismiss change request (test)</button>
            </div>
          )}
          {visit.suggestedTime && (
            <div className="my-4 rounded border p-3">
              <p>Suggested: {formatVisitStart(visit.suggestedTime.start)}. {visit.suggestedTime.reply === 'works' ? 'Customer says this works.' : visit.suggestedTime.reply === 'different' ? 'Customer needs a different time.' : 'Waiting for customer reply.'} Not confirmed yet.</p>
              {visit.suggestedTime.reply === 'works' && !visit.suggestedTime.priceEstimate && (visit.canQuoteMetered ? slotForm(visit, 'accept_test') : <button type="button" className="pf-button pf-button--green" disabled={busy}
                onClick={() => { const slot = visit.suggestedTime; if (slot) void action(visit, 'accept_test', { date: slot.date, time: slot.time, driveMinutes: slot.driveMinutes }); }}>Confirm suggested time (test)</button>)}
            </div>
          )}
          {visit.canSuggestTime && <details className="my-3">
            <summary className="cursor-pointer font-semibold">Suggest a different time</summary>
            <p>The linked customer can respond in My Appointments. This does not reserve the time or send a real email.</p>
            {slotForm(visit, 'suggest_time_test')}
          </details>}
          {visit.actions.includes('accept_test') && !visit.suggestedTime && slotForm(visit, 'accept_test')}
          {visit.actions.includes('reschedule_test') && (
            <details className="my-3">
              <summary className="cursor-pointer font-semibold">Reschedule visit</summary>
              {slotForm(visit, 'reschedule_test')}
            </details>
          )}
          {visit.actions.includes('cancel_test') && (
            <details className="my-3">
              <summary className="cursor-pointer font-semibold">Cancel visit</summary>
              <p>This releases the reserved time. No real message or payment is sent.</p>
              <button type="button" className="pf-button pf-button--green" disabled={busy} onClick={() => { void action(visit, 'cancel_test'); }}>
                Confirm cancellation (test)
              </button>
            </details>
          )}
          {visit.canRevokeTracking && (
            <details className="my-3">
              <summary className="cursor-pointer font-semibold">Manage tracking links</summary>
              <p>Disable the status and timer links already issued. This does not cancel the visit or change account access.</p>
              <button type="button" className="pf-button pf-button--green" disabled={busy} onClick={() => { void action(visit, 'revoke_tracking_test'); }}>
                Revoke existing links (test)
              </button>
            </details>
          )}
          {reissued === visit.reference && <p role="status">Replacement delivered to the simulated inbox.</p>}
          {visit.canReissueClaim && (
            <details className="my-3">
              <summary className="cursor-pointer font-semibold">Expired account invitation</summary>
              <p>This replaces the expired invitation in the simulated inbox only. It does not change tracking links or send a real email.</p>
              <button type="button" className="pf-button pf-button--green" disabled={busy} onClick={() => { void action(visit, 'reissue_claim_test'); }}>
                Reissue account invitation (test)
              </button>
            </details>
          )}
          <div className="pf-actions">
            {visit.actions.map(next => next === 'accept_test' || next === 'reschedule_test' || next === 'cancel_test' ? null : (
              <button key={next} type="button" disabled={busy} className="pf-button pf-button--green" onClick={() => { void action(visit, next); }}>
                {visit.sandboxPayment && next === 'card_ready_test' ? 'Verify sandbox card' : labels[next]}
              </button>
            ))}
          </div>
        </article>
      ))}
    </section>
  );
}
