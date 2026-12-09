'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { z } from 'zod';
import { formatVisitPrice, visitEstimateSettings } from '@/lib/visit-pricing';

const endpoint = '/api/visit-requests/existing-rehearsal/work-extension';
const integer = z.number().int().nonnegative();
const proposalSchema = z.object({
  proposalId: z.uuid(), approvalRevision: integer.positive(),
  previousWorkCapMinutes: integer.positive(), nextWorkCapMinutes: integer.positive().max(visitEstimateSettings.maxWorkMinutes),
  extraMaximumCents: integer, revision: integer,
}).strict().refine(offer => offer.nextWorkCapMinutes > offer.previousWorkCapMinutes);
type Proposal = z.infer<typeof proposalSchema>;
type Action = { action: 'propose'; nextWorkCapMinutes: number }
  | { action: 'decide'; proposalId: string; approvalRevision: number; decision: 'accept' | 'decline' };
type Props = { revision: number; disabled: boolean; onSaved: () => void }
  & ({ role: 'owner'; capMinutes: number } | { role: 'customer' });

export default function ProtectedVisitWorkExtension(props: Props) {
  const { role, revision, disabled, onSaved } = props;
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [readKey, setReadKey] = useState(0);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [saved, setSaved] = useState<{ revision: number; proposalId?: string } | null>(null);

  useEffect(() => {
    if (role !== 'customer') return;
    const controller = new AbortController();
    async function readOffer() {
      try {
        const response = await fetch(endpoint, { cache: 'no-store', signal: controller.signal });
        const payload = response.ok ? z.object({ proposal: proposalSchema.nullable(), testMode: z.literal(true) })
          .strict().safeParse(await response.json()) : null;
        if (controller.signal.aborted) return;
        setProposal(payload?.success && payload.data.proposal?.revision === revision ? payload.data.proposal : null);
        setLoadFailed(!payload?.success || (payload.data.proposal !== null && payload.data.proposal.revision !== revision));
      } catch {
        if (!controller.signal.aborted) { setProposal(null); setLoadFailed(true); }
      }
    }
    void readOffer();
    return () => controller.abort();
  }, [role, revision, readKey]);

  const current = proposal?.revision === revision && proposal.proposalId !== saved?.proposalId
    && (!saved || revision >= saved.revision) ? proposal : null;
  async function save(action: Action) {
    if (disabled || inFlight.current || (saved && revision < saved.revision)) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch(endpoint, {
        method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...action, revision }),
      });
      const expected = action.action === 'propose' ? 'proposed' : action.decision;
      const result = response.ok ? z.object({ status: z.literal(expected), revision: z.literal(revision + 1),
        testMode: z.literal(true) }).strict().safeParse(await response.json()) : null;
      if (result?.success) {
        setSaved({ revision: result.data.revision, ...(action.action === 'decide' ? { proposalId: action.proposalId } : {}) });
        setNotice(expected === 'proposed' ? 'Test offer saved. The customer can respond in My appointments.'
          : expected === 'accept' ? 'Your test acceptance was saved.' : 'Your test decline was saved.');
        onSaved();
      } else if (response.status === 409) {
        setError('This test extension is no longer available at these terms. Check the latest appointment.');
        setProposal(null);
        onSaved();
        setReadKey(key => key + 1);
      } else setError('Couldn’t verify the saved test extension. Check the latest appointment before trying again.');
    } catch {
      setError('Couldn’t verify the saved test extension. Check the latest appointment before trying again.');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  function propose(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (props.role !== 'owner' || saved) return;
    const next = Number(new FormData(event.currentTarget).get('nextWorkCap'));
    if (!Number.isSafeInteger(next) || next <= props.capMinutes || next > visitEstimateSettings.maxWorkMinutes) return;
    void save({ action: 'propose', nextWorkCapMinutes: next });
  }

  if (props.role === 'owner' && props.capMinutes >= visitEstimateSettings.maxWorkMinutes) return null;
  if (role === 'customer' && !current && !notice && !error && !loadFailed) return null;
  return <section aria-label="Test work extension" className="my-4 space-y-2">
    <h2>Work extension (test)</h2>
    <p>This records a test response only. It won’t change the booking, timer, work limit, or charges.</p>
    {props.role === 'owner' && !saved && <form onSubmit={propose}>
      <fieldset disabled={disabled || busy} className="space-y-2">
        <p>Current limit: {props.capMinutes} work minutes. The offer must fit within the time already reserved.</p>
        <label className="block">New total work minutes
          <input name="nextWorkCap" type="number" step={1} min={props.capMinutes + 1}
            max={visitEstimateSettings.maxWorkMinutes} required className="block min-h-11 rounded border p-2" />
        </label>
        <button type="submit" className="pf-button">{busy ? 'Saving…' : 'Offer extra work time (test)'}</button>
      </fieldset>
    </form>}
    {current && <div>
      <p>{current.nextWorkCapMinutes - current.previousWorkCapMinutes} extra work minutes
        ({current.nextWorkCapMinutes} total). The extra work would cost at most {formatVisitPrice(current.extraMaximumCents)}.</p>
      {!disabled && <div className="pf-actions">
        {(['accept', 'decline'] as const).map(decision => <button key={decision} type="button" className="pf-button"
          disabled={busy} onClick={() => void save({ action: 'decide', proposalId: current.proposalId,
            approvalRevision: current.approvalRevision, decision })}>
          {decision === 'accept' ? 'Accept extra work time (test)' : 'Decline extra work time (test)'}
        </button>)}
      </div>}
    </div>}
    {loadFailed && !current && <p>Couldn’t verify whether a test offer is available. <button type="button"
      className="pf-button" onClick={() => setReadKey(key => key + 1)}>Check again</button></p>}
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
