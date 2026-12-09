'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { z } from 'zod';
import { visitChangeKinds, type VisitChangeKind } from '@/lib/visit-change-request';
import { estimateMeteredVisit, formatVisitPrice, visitMeteredRateVersion } from '@/lib/visit-pricing';
import { formatVisitStart } from '@/lib/visit-scheduling';

const minutes = z.object({ travel: z.number().int().nonnegative(), work: z.number().int().positive() }).strict();
const time = z.iso.datetime({ offset: true });
const replacement = z.object({
  id: z.uuid(), startsAt: time, endsAt: time, estimateMinutes: minutes, capMinutes: minutes,
  rates: z.object({ version: z.literal(visitMeteredRateVersion),
    travelRateCentsPerMinute: z.number().int().nonnegative(), workRateCentsPerMinute: z.number().int().nonnegative() }).strict(),
}).strict().refine(q => Date.parse(q.startsAt) < Date.parse(q.endsAt)
  && q.estimateMinutes.travel <= q.capMinutes.travel && q.estimateMinutes.work <= q.capMinutes.work);
const snapshot = z.object({
  revision: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER - 1), startsAt: time, endsAt: time,
  pending: z.object({ id: z.uuid(), kind: z.enum(visitChangeKinds) }).strict().nullable(),
  replacement: replacement.nullable(), charge: z.literal('disabled'),
}).strict().refine(s => Date.parse(s.startsAt) < Date.parse(s.endsAt)
  && (!s.replacement || (s.pending?.kind === 'reschedule' && Date.parse(s.startsAt) !== Date.parse(s.replacement.startsAt))));
type Snapshot = z.infer<typeof snapshot>;
type Action = { action: 'request'; kind: VisitChangeKind } | { action: 'replace' | 'keep_original' };

export default function OperationalVisitChange({ reference }: { reference: string }) {
  const router = useRouter();
  const endpoint = `/api/visit-requests/operational/change/${encodeURIComponent(reference)}`;
  const [saved, setSaved] = useState<Snapshot>();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const [confirmed, setConfirmed] = useState(false);
  const [kind, setKind] = useState<VisitChangeKind>();
  const [message, setMessage] = useState<{ text: string; error: boolean }>();
  const active = useRef(false);
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(endpoint, { cache: 'no-store', signal: controller.signal });
        if (response.status === 404) return;
        if (!response.ok) throw new Error('Change unavailable');
        const parsed = snapshot.safeParse(await response.json());
        if (!parsed.success) throw new Error('Change unavailable');
        if (!controller.signal.aborted) setSaved(parsed.data);
      } catch {
        if (!controller.signal.aborted) setMessage({ text: 'Could not load your appointment changes.', error: true });
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [endpoint, reload]);

  function refresh() {
    setSaved(undefined);
    setConfirmed(false);
    setKind(undefined);
    setLoading(true);
    setReload(value => value + 1);
  }

  async function submit(input: Action) {
    if (!saved || active.current) return;
    const offer = saved.replacement;
    if (input.action !== 'request' && (!offer || !saved.pending || (input.action === 'replace' && !confirmed))) return;
    const body = input.action === 'request' ? { ...input, revision: saved.revision } : {
      ...input, revision: saved.revision, changeId: saved.pending!.id, suggestionId: offer!.id,
      ...(input.action === 'replace' ? { termsVersion: offer!.rates.version, acceptNoChargeTerms: true } : {}),
    };
    const outcome = input.action === 'request' ? 'requested' : input.action === 'replace' ? 'rescheduled' : 'original_unchanged';
    active.current = true;
    setBusy(true);
    setMessage(undefined);
    try {
      const response = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const result = await response.json();
      if (!response.ok || result?.outcome !== outcome || result?.revision !== saved.revision + 1 || result?.charge !== 'disabled') {
        throw new Error('Change not verified');
      }
      setMessage({ error: false, text: input.action === 'request'
        ? 'Request received. Your original appointment is still reserved.'
        : input.action === 'replace' ? 'Your appointment was moved to the new time. No payment was taken.'
          : 'Your original appointment is still reserved.' });
      refresh();
      if (input.action === 'replace') router.refresh();
    } catch {
      setSaved(undefined);
      setMessage({ error: true, text: 'Could not verify the change. Check the latest appointment before trying again.' });
    } finally {
      active.current = false;
      setBusy(false);
    }
  }

  if (loading) return <p role="status">Checking appointment changes…</p>;
  if (!saved && !message) return null;
  const offer = saved?.replacement;
  const estimate = offer && estimateMeteredVisit(offer.rates, offer.estimateMinutes);
  const cap = offer && estimateMeteredVisit(offer.rates, offer.capMinutes);
  return <div className="space-y-3">
    {message && <p role={message.error ? 'alert' : 'status'}>{message.text}</p>}
    <fieldset disabled={busy} className="space-y-3">
      <legend>Change your appointment</legend>
      {saved && <p>Currently reserved: {formatVisitStart(saved.startsAt)} to {formatVisitStart(saved.endsAt)} (Eastern).</p>}
      {saved && !saved.pending && !kind && <>
        <button className="pf-button" type="button" onClick={() => setKind('reschedule')}>Request a different time</button>{' '}
        <button className="pf-button" type="button" onClick={() => setKind('cancel')}>Request cancellation</button>
      </>}
      {saved && !saved.pending && kind && <>
        <p>{kind === 'cancel' ? 'Your appointment stays reserved until Abe confirms the cancellation.'
          : 'Your current time stays reserved unless you accept a replacement.'}</p>
        <button className="pf-button" type="button" onClick={() => { void submit({ action: 'request', kind }); }}>
          {kind === 'cancel' ? 'Send cancellation request' : 'Send reschedule request'}
        </button>{' '}
        <button className="pf-button" type="button" onClick={() => setKind(undefined)}>Go back</button>
      </>}
      {saved?.pending && !offer && <p>{saved.pending.kind === 'cancel' ? 'Cancellation requested.' : 'Reschedule requested.'} Your original time remains reserved while Abe reviews it.</p>}
      {offer && estimate && cap && <>
        <p><strong>Proposed replacement:</strong> {formatVisitStart(offer.startsAt)} to {formatVisitStart(offer.endsAt)} (Eastern).</p>
        <p>Travel: {offer.estimateMinutes.travel} min, {formatVisitPrice(estimate.travelCents)}. Work: {offer.estimateMinutes.work} min, {formatVisitPrice(estimate.workCents)}.</p>
        <p>Estimated total {formatVisitPrice(estimate.totalCents)}. Quote limit {formatVisitPrice(cap.totalCents)} ({offer.capMinutes.travel} min travel and {offer.capMinutes.work} min work). No payment is authorized.</p>
        <label className="block"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} /> I agree to the replacement time and quote without payment authorization.</label>
        <button className="pf-button" type="button" disabled={!confirmed} onClick={() => { void submit({ action: 'replace' }); }}>Accept new time</button>{' '}
        <button className="pf-button" type="button" onClick={() => { void submit({ action: 'keep_original' }); }}>Keep original time</button>
      </>}
      <button className="pf-text-link" type="button" onClick={() => { setMessage(undefined); refresh(); }}>Check appointment changes</button>
    </fieldset>
  </div>;
}
