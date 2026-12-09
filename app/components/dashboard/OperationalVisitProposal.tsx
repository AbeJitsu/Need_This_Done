'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState, type FormEvent } from 'react';
import { visitEstimateSettings } from '@/lib/visit-pricing';
import { MAX_DRIVE_MINUTES } from '@/lib/visit-scheduling';

export default function OperationalVisitProposal({ reference, revision, estimatedWork, preferredDate }: {
  reference: string; revision: number; estimatedWork: number; preferredDate?: string;
}) {
  const router = useRouter();
  const active = useRef(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean }>();
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (active.current) return;
    const form = new FormData(event.currentTarget);
    const drive = form.get('drive');
    active.current = true;
    setBusy(true);
    setMessage(undefined);
    try {
      const response = await fetch(`/api/visit-requests/operational/booking/${encodeURIComponent(reference)}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'propose', revision, date: form.get('date'), time: form.get('time'),
          quotedTravelMinutes: Number(form.get('travel')), ...(drive === '' ? {} : { driveMinutes: Number(drive) }),
          caps: { travel: Number(form.get('travelCap')), work: Number(form.get('workCap')) } }),
      });
      const body = await response.json();
      if (!response.ok || body?.proposed !== true || body?.revision !== revision + 1 || body?.charge !== 'disabled') {
        setMessage({ text: response.status === 400 ? 'Check the time and make sure the caps cover the estimates.'
          : 'Proposal not verified. Refresh and check the request before retrying.', error: true });
        return;
      }
      setMessage({ text: 'Time proposed. No booking, charge or email yet.', error: false });
      router.refresh();
    } catch {
      setMessage({ text: 'Proposal not verified. Refresh and check the request before retrying.', error: true });
    } finally {
      active.current = false;
      setBusy(false);
    }
  }

  return <form onSubmit={submit}>
    <fieldset disabled={busy || message?.error === false}>
      <legend>Propose a visit time</legend>
      <p>Customer requested {estimatedWork} minutes of work. A proposal does not reserve the time.</p>
      <label className="block">Date <input type="date" name="date" defaultValue={preferredDate} required /></label>
      <label className="block">Start time (Eastern) <input type="time" name="time" required /></label>
      <label className="block">Estimated travel minutes <input type="number" name="travel" min={0} max={visitEstimateSettings.maxTravelMinutes} required /></label>
      <label className="block">Travel cap in minutes <input type="number" name="travelCap" min={0} max={visitEstimateSettings.maxTravelMinutes} required /></label>
      <label className="block">Work cap in minutes <input type="number" name="workCap" min={estimatedWork} max={visitEstimateSettings.maxWorkMinutes} defaultValue={estimatedWork} required /></label>
      <label className="block">Drive from previous visit, if needed (minutes) <input type="number" name="drive" min={0} max={MAX_DRIVE_MINUTES} /></label>
      <button className="pf-button" type="submit">{busy ? 'Saving…' : 'Save proposal'}</button>
    </fieldset>
    {message && <p role={message.error ? 'alert' : 'status'}>{message.text}</p>}
  </form>;
}
