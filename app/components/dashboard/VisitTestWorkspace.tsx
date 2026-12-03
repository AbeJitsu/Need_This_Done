"use client";
import { useCallback, useEffect, useState } from 'react';
import type { VisitAction, VisitWorkflow } from '@/lib/visit-workflow';
const labels: Record<VisitAction, string> = { review: 'Review', decline: 'Decline', accept_test: 'Simulate acceptance', card_ready_test: 'Simulate saved card', arrive_test: 'Arrive (test)', checkout_test: 'Check out (test)' };
type Visit = { reference: string; name: string; goals: string; estimatedLaborCents: number; preferredDate: string | null; preferredBlock: string; workflow: VisitWorkflow; actions: VisitAction[] };
const money = (value: number) => (value / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
export default function VisitTestWorkspace() {
  const [visits, setVisits] = useState<Visit[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  const load = useCallback(async () => {
    const result = await fetch('/api/visit-requests/owner', { cache: 'no-store' });
    if (!result.ok) throw new Error('Could not load test visits.');
    setVisits((await result.json()).visits);
  }, []);
  useEffect(() => { void load().catch(() => setError('Could not load test visits.')); }, [load]);
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(timer); }, []);
  async function action(visit: Visit, next: VisitAction) {
    setBusy(true); setError('');
    try {
      const result = await fetch('/api/visit-requests/owner', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reference: visit.reference, revision: visit.workflow.revision, action: next }) });
      if (!result.ok) setError('Action unavailable. Review the refreshed record.');
      await load();
    } catch { setError('Could not verify action. Refresh before retrying.'); }
    finally { setBusy(false); }
  }
  return <section className="pf-wrap pf-feature-section"><h1>Visit operations (local test)</h1><p>Fictional records only. Arrive simulates the first payment and starts the timer. Check out stops the timer and simulates the balance. No real charges or messages.</p>{error && <p role="alert">{error}</p>}<button type="button" disabled={busy} onClick={() => { void load().catch(() => setError('Could not refresh.')); }}>Refresh</button>{visits.length === 0 && <p>No test requests.</p>}{visits.map(visit => <article className="calmer-request-panel" key={visit.reference}><h2>{visit.name}</h2><p>{visit.goals}</p><p>Requested: {visit.preferredDate || 'Flexible'} · {visit.preferredBlock}</p><p>Estimate: {money(visit.estimatedLaborCents)} · {visit.workflow.state.replace(/_/g, ' ')}</p>{visit.workflow.startedAt && <p>Elapsed: {Math.max(0, Math.floor(((visit.workflow.endedAt ? Date.parse(visit.workflow.endedAt) : now) - Date.parse(visit.workflow.startedAt)) / 1000))} seconds</p>}{visit.workflow.simulatedArrivalCents !== undefined && <p>Simulated arrival: {money(visit.workflow.simulatedArrivalCents)}</p>}{visit.workflow.simulatedFinalCents !== undefined && <p>Simulated final balance: {money(visit.workflow.simulatedFinalCents)}</p>}<div className="pf-actions">{visit.actions.map(a => <button key={a} type="button" disabled={busy} className="pf-button pf-button--green" onClick={() => { void action(visit, a); }}>{labels[a]}</button>)}</div></article>)}</section>;
}
