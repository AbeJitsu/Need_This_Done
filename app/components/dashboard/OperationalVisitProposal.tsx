'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState, type FormEvent } from 'react';
import { visitEstimateSettings } from '@/lib/visit-pricing';
import { MAX_DRIVE_MINUTES } from '@/lib/visit-scheduling';

export default function OperationalVisitProposal({ reference, revision, estimatedWork, preferredDate, preferredTime, changeId }: {
  reference: string; revision: number; estimatedWork: number; preferredDate?: string; preferredTime?: string; changeId?: string;
}) {
  const router = useRouter();
  const active = useRef(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean }>();
  const [locked, setLocked] = useState(false);
  async function save(payload: Record<string, unknown>, dismiss = false) {
    if (active.current || locked) return;
    active.current = true;
    setBusy(true);
    setMessage(undefined);
    try {
      const endpoint = changeId ? 'change' : 'booking';
      const response = await fetch(`/api/visit-requests/operational/${endpoint}/${encodeURIComponent(reference)}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, revision, ...(changeId ? { changeId } : {}) }),
      });
      const body = await response.json();
      const expected = !changeId ? body?.proposed === true : body?.outcome === (dismiss ? 'original_unchanged' : 'replacement_offered');
      if (!response.ok || !expected || body?.revision !== revision + 1 || body?.charge !== 'disabled') {
        if (response.status !== 400) setLocked(true);
        setMessage({ text: !changeId && response.status === 409 && body?.code === 'booking_hold_needs_review'
          ? 'The previous card hold needs review before you can replace this quote. The original quote was not changed.'
          : response.status === 400 ? 'Check the time and make sure the caps cover the estimates.'
            : 'Proposal not verified. Refresh and check the request before retrying.', error: true });
        return;
      }
      setLocked(true);
      setMessage({ text: !changeId ? 'Time proposed. No booking, charge or email yet.'
        : dismiss ? 'Request closed. The original time is unchanged.'
        : 'Replacement proposed. The original time stays reserved until the customer accepts. No email or payment.', error: false });
      router.refresh();
    } catch {
      setLocked(true);
      setMessage({ text: 'Proposal not verified. Refresh and check the request before retrying.', error: true });
    } finally {
      active.current = false;
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const drive = form.get('drive');
    void save({ action: changeId ? 'suggest' : 'propose', date: form.get('date'), time: form.get('time'),
      quotedTravelMinutes: Number(form.get('travel')), ...(drive === '' ? {} : { driveMinutes: Number(drive) }),
      caps: { travel: Number(form.get('travelCap')), work: Number(form.get('workCap')) } });
  }

  return <form onSubmit={submit}>
    <fieldset disabled={busy || locked}>
      <legend>{changeId ? 'Propose a replacement time' : 'Propose a visit time'}</legend>
      <p>Customer requested {estimatedWork} minutes of work. {changeId ? 'The original time stays reserved.' : 'A proposal does not reserve the time.'}</p>
      <label className="block">Date <input type="date" name="date" defaultValue={preferredDate} required /></label>
      <label className="block">Start time (Eastern) <input type="time" name="time" defaultValue={preferredTime} required /></label>
      <label className="block">Estimated travel minutes <input type="number" name="travel" min={0} max={visitEstimateSettings.maxTravelMinutes} required /></label>
      <label className="block">Travel cap in minutes <input type="number" name="travelCap" min={0} max={visitEstimateSettings.maxTravelMinutes} required /></label>
      <label className="block">Work cap in minutes <input type="number" name="workCap" min={estimatedWork} max={visitEstimateSettings.maxWorkMinutes} defaultValue={estimatedWork} required /></label>
      <label className="block">Drive from previous visit, if needed (minutes) <input type="number" name="drive" min={0} max={MAX_DRIVE_MINUTES} /></label>
      <button className="pf-button" type="submit">{busy ? 'Saving…' : changeId ? 'Offer replacement' : 'Save proposal'}</button>
      {changeId && <button className="pf-button" type="button" onClick={() => { void save({ action: 'dismiss' }, true); }}>Keep original and close request</button>}
    </fieldset>
    {message && <p role={message.error ? 'alert' : 'status'}>{message.text}</p>}
  </form>;
}
