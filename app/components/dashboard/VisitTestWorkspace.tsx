"use client";

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { VisitAction, VisitWorkflow } from '@/lib/visit-workflow';
import { formatVisitStart } from '@/lib/visit-scheduling';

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
  scheduledStart: string | null;
  scheduledEnd: string | null;
  workflow: VisitWorkflow;
  actions: VisitAction[];
};
const money = (value: number) => (value / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });

export default function VisitTestWorkspace() {
  const [visits, setVisits] = useState<Visit[]>([]);
  const [error, setError] = useState('');
  const [visitError, setVisitError] = useState<{ reference: string; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  const load = useCallback(async () => {
    const result = await fetch('/api/visit-requests/owner', { cache: 'no-store' });
    if (!result.ok) throw new Error('Could not load test visits.');
    setVisits((await result.json()).visits);
  }, []);

  useEffect(() => { void load().catch(() => setError('Could not load test visits.')); }, [load]);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  async function action(visit: Visit, next: VisitAction, slot?: { date: string; time: string }) {
    setBusy(true);
    setVisitError(null);
    try {
      const result = await fetch('/api/visit-requests/owner', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reference: visit.reference, revision: visit.workflow.revision, action: next, ...slot }),
      });
      if (!result.ok) {
        const body = await result.json();
        setVisitError({
          reference: visit.reference,
          message: typeof body.error === 'string' ? body.error : 'Action unavailable. Review the refreshed record.',
        });
      }
      await load();
    } catch {
      setVisitError({ reference: visit.reference, message: 'Could not verify action. Refresh before retrying.' });
    } finally {
      setBusy(false);
    }
  }

  function saveTime(event: FormEvent<HTMLFormElement>, visit: Visit, reschedule: boolean) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    void action(visit, reschedule ? 'reschedule_test' : 'accept_test', { date: String(values.get('date') ?? ''), time: String(values.get('time') ?? '') });
  }

  function slotForm(visit: Visit, reschedule: boolean) {
    return (
      <form onSubmit={event => saveTime(event, visit, reschedule)} className="my-4">
        <fieldset disabled={busy} className="min-w-0 space-y-3">
          <legend className="font-semibold">{reschedule ? 'Choose the new time (Eastern)' : 'Confirm the agreed time (Eastern)'}</legend>
          <p>The visit window uses the estimated duration above. This does not send a real confirmation.</p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block min-w-0">
              Visit date
              <input name="date" type="date" defaultValue={reschedule ? '' : visit.preferredDate ?? ''} required className="block min-h-11 w-full min-w-0 rounded border p-2" />
            </label>
            <label className="block min-w-0">
              Start time (Eastern)
              <input name="time" type="time" required className="block min-h-11 w-full min-w-0 rounded border p-2" />
            </label>
          </div>
          <button type="submit" className="pf-button pf-button--green">{reschedule ? 'Save new time (test)' : 'Confirm visit (test)'}</button>
        </fieldset>
      </form>
    );
  }

  return (
    <section className="pf-wrap pf-feature-section">
      <h1>Visit operations (local test)</h1>
      <p>Fictional records only. Arrive simulates the first payment and starts the timer. Check out stops the timer and simulates the balance. No real charges or messages.</p>
      {error && <p role="alert">{error}</p>}
      <button type="button" disabled={busy} onClick={() => { void load().catch(() => setError('Could not refresh.')); }}>Refresh</button>
      {visits.length === 0 && <p>No test requests.</p>}
      {visits.map(visit => (
        <article className="calmer-request-panel" key={visit.reference}>
          <h2>{visit.name}</h2>
          <p>{visit.goals}</p>
          <p>Requested: {visit.preferredDate || 'Flexible'} · {visit.preferredBlock}</p>
          <p>Estimate: {money(visit.estimatedLaborCents)} · {visit.workflow.state.replace(/_/g, ' ')}</p>
          {visit.scheduledStart && visit.scheduledEnd && (
            <p>Confirmed window (test): {formatVisitStart(visit.scheduledStart)} to {formatVisitStart(visit.scheduledEnd)}</p>
          )}
          {visit.workflow.startedAt && <p>Elapsed: {Math.max(0, Math.floor(((visit.workflow.endedAt ? Date.parse(visit.workflow.endedAt) : now) - Date.parse(visit.workflow.startedAt)) / 1000))} seconds</p>}
          {visit.workflow.simulatedArrivalCents !== undefined && <p>Simulated arrival: {money(visit.workflow.simulatedArrivalCents)}</p>}
          {visit.workflow.simulatedFinalCents !== undefined && <p>Simulated final balance: {money(visit.workflow.simulatedFinalCents)}</p>}
          {visitError?.reference === visit.reference && <p role="alert">{visitError.message}</p>}
          {visit.actions.includes('accept_test') && slotForm(visit, false)}
          {visit.actions.includes('reschedule_test') && (
            <details className="my-3">
              <summary className="cursor-pointer font-semibold">Reschedule visit</summary>
              {slotForm(visit, true)}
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
          <div className="pf-actions">
            {visit.actions.map(next => next === 'accept_test' || next === 'reschedule_test' || next === 'cancel_test' ? null : (
              <button key={next} type="button" disabled={busy} className="pf-button pf-button--green" onClick={() => { void action(visit, next); }}>
                {labels[next]}
              </button>
            ))}
          </div>
        </article>
      ))}
    </section>
  );
}
