"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { visitPanelId, visitReference } from '@/lib/visit-link';
import type { readTimeSuggestion } from '@/lib/visit-time-suggestion';
import type { VisitChangeKind } from '@/lib/visit-change-request';
import { visitStates, type VisitAction, type VisitWorkflow } from '@/lib/visit-workflow';
import { citrusDaylightWindow, easternVisitDate, formatVisitStart, MAX_DRIVE_MINUTES } from '@/lib/visit-scheduling';

const labels: Record<Exclude<VisitAction, 'accept_test' | 'reschedule_test' | 'cancel_test'>, string> = {
  review: 'Review', decline: 'Decline', card_ready_test: 'Simulate saved card',
  arrive_test: 'Arrive (test)', checkout_test: 'Check out (test)',
};
type Visit = {
  reference: string;
  name: string;
  goals: string;
  estimatedLaborCents: number;
  preferredDate: string | null;
  preferredBlock: string;
  serviceZip: string;
  serviceAddress: string | null;
  scheduledStart: string | null;
  scheduledEnd: string | null;
  workflow: VisitWorkflow;
  sandboxPayment?: boolean;
  canRevokeTracking?: boolean;
  canReissueClaim?: boolean;
  canSuggestTime?: boolean;
  suggestedTime?: ReturnType<typeof readTimeSuggestion>;
  pendingChange?: { id: string; kind: VisitChangeKind } | null;
  actions: VisitAction[];
};
const money = (value: number) => (value / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });

export default function VisitTestWorkspace() {
  const [visits, setVisits] = useState<Visit[]>([]);
  const [statusFilter, setStatusFilter] = useState('');
  const [dayFilter, setDayFilter] = useState('');
  const [error, setError] = useState('');
  const [visitError, setVisitError] = useState<{ reference: string; message: string } | null>(null);
  const [reissued, setReissued] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dates, setDates] = useState<Record<string, string>>({});
  const [now, setNow] = useState(Date.now());
  const openedVisit = useRef<string | null>(null);
  const load = useCallback(async () => {
    const result = await fetch('/api/visit-requests/owner', { cache: 'no-store' });
    if (!result.ok) throw new Error('Could not load test visits.');
    setVisits((await result.json()).visits);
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

  async function action(visit: Visit, next: VisitAction | 'revoke_tracking_test' | 'reissue_claim_test' | 'dismiss_change_test' | 'suggest_time_test', details?: { date?: string; time?: string; driveMinutes?: number; changeId?: string }) {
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
    void action(visit, slotAction, {
      date: String(values.get('date') ?? ''), time: String(values.get('time') ?? ''),
      driveMinutes: typeof drive === 'string' && drive !== '' ? Number(drive) : undefined,
    });
  }

  function slotForm(visit: Visit, slotAction: SlotAction) {
    const suggesting = slotAction === 'suggest_time_test';
    const reschedule = slotAction === 'reschedule_test';
    const key = visit.reference + ':' + slotAction;
    const date = dates[key] ?? (reschedule ? '' : visit.preferredDate ?? '');
    const daylight = date ? citrusDaylightWindow(date) : null;
    return (
      <form onSubmit={event => saveTime(event, visit, slotAction)} className="my-4">
        <fieldset disabled={busy} className="min-w-0 space-y-3">
          <legend className="font-semibold">{suggesting ? 'Suggest a time (Eastern)' : reschedule ? 'Choose the new time (Eastern)' : 'Confirm the agreed time (Eastern)'}</legend>
          <p>Choose a time at least 24 hours ahead. The estimated visit must finish in daylight. No real confirmation is sent.</p>
          {daylight && <p>Estimated daylight booking window: {formatVisitStart(daylight.start)} to {formatVisitStart(daylight.end)}</p>}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block min-w-0">
              Visit date
              <input name="date" type="date" value={date} onChange={event => setDates(current => ({ ...current, [key]: event.target.value }))} required className="block min-h-11 w-full min-w-0 rounded border p-2" />
            </label>
            <label className="block min-w-0">
              Start time (Eastern)
              <input name="time" type="time" required className="block min-h-11 w-full min-w-0 rounded border p-2" />
            </label>
          </div>
          <label className="block min-w-0">
            Drive minutes (when another visit is booked)
            <input name="drive" type="number" min={0} max={MAX_DRIVE_MINUTES} step={1} inputMode="numeric" className="block min-h-11 w-full min-w-0 rounded border p-2" />
          </label>
          <p>Check the drive between this and the other stop. Add only the driving minutes; the scheduler adds 30 more minutes for your break.</p>
          <button type="submit" className="pf-button pf-button--green">{suggesting ? 'Save suggestion (test)' : reschedule ? 'Save new time (test)' : 'Confirm visit (test)'}</button>
        </fieldset>
      </form>
    );
  }

  const visibleVisits = visits.filter(visit =>
    (!statusFilter || visit.workflow.state === statusFilter)
    && (!dayFilter || (visit.scheduledStart && easternVisitDate(visit.scheduledStart) === dayFilter)),
  );

  return (
    <section className="pf-wrap pf-feature-section">
      <h1>Visit operations (local test)</h1>
      <p>Fictional records only. Arrive verifies the first test payment and starts the timer. Check out stops the timer and verifies the test balance. No real charges or messages.</p>
      {error && <p role="alert">{error}</p>}
      <button type="button" disabled={busy} onClick={() => { void load().catch(() => setError('Could not refresh.')); }}>Refresh</button>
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
      {visibleVisits.length === 0 && <p>{statusFilter || dayFilter ? 'No loaded test visits match these filters.' : 'No test requests.'}</p>}
      {visibleVisits.map(visit => (
        <article className="calmer-request-panel scroll-mt-20" key={visit.reference} id={visitPanelId(visit.reference)}>
          <h2>{visit.name}</h2>
          <p>{visit.goals}</p>
          <p>Service location: {visit.serviceAddress ? visit.serviceAddress + ' · ' : ''}{visit.serviceZip}</p>
          <p>Requested: {visit.preferredDate || 'Flexible'} · {visit.preferredBlock}</p>
          <p>Estimate: {money(visit.estimatedLaborCents)} · {visit.workflow.state.replace(/_/g, ' ')}</p>
          {visit.scheduledStart && visit.scheduledEnd && (
            <p>Confirmed window (test): {formatVisitStart(visit.scheduledStart)} to {formatVisitStart(visit.scheduledEnd)}</p>
          )}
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
          {visit.pendingChange && (
            <div className="my-4 rounded border p-3">
              <p><strong>Customer requested {visit.pendingChange.kind === 'cancel' ? 'cancellation' : 'a new time'} (test).</strong> The visit has not changed.</p>
              <button type="button" className="pf-button" disabled={busy} onClick={() => { void action(visit, 'dismiss_change_test', { changeId: visit.pendingChange?.id }); }}>Dismiss change request (test)</button>
            </div>
          )}
          {visit.suggestedTime && (
            <div className="my-4 rounded border p-3">
              <p>Suggested: {formatVisitStart(visit.suggestedTime.start)}. {visit.suggestedTime.reply === 'works' ? 'Customer says this works.' : visit.suggestedTime.reply === 'different' ? 'Customer needs a different time.' : 'Waiting for customer reply.'} Not confirmed yet.</p>
              {visit.suggestedTime.reply === 'works' && <button type="button" className="pf-button pf-button--green" disabled={busy}
                onClick={() => { const slot = visit.suggestedTime; if (slot) void action(visit, 'accept_test', { date: slot.date, time: slot.time, driveMinutes: slot.driveMinutes }); }}>Confirm suggested time (test)</button>}
            </div>
          )}
          {visit.canSuggestTime && <details className="my-3">
            <summary className="cursor-pointer font-semibold">Suggest a different time</summary>
            <p>The customer can respond in My Appointments. This does not reserve the time or send an email.</p>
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
