'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { z } from 'zod';
import { visitChangeKinds, type VisitChangeKind } from '@/lib/visit-change-request';
import { estimateMeteredVisit, formatVisitPrice, visitBookingHoldPolicy, visitMeteredRateVersion } from '@/lib/visit-pricing';
import { formatVisitStart } from '@/lib/visit-scheduling';
import { visitPreferredClockTime } from '@/lib/visit-request';
import { stripeLiveHoldIssuerVerificationResult, visitTotalReviewTermsVersion } from '@/lib/visit-payment-review';

const minutes = z.object({ travel: z.number().int().nonnegative(), work: z.number().int().positive() }).strict();
const time = z.iso.datetime({ offset: true });
const replacement = z.object({
  id: z.uuid(), startsAt: time, endsAt: time, estimateMinutes: minutes, capMinutes: minutes,
  rates: z.object({ version: z.literal(visitMeteredRateVersion),
    travelRateCentsPerMinute: z.number().int().nonnegative(), workRateCentsPerMinute: z.number().int().nonnegative() }).strict(),
}).strict().refine(q => Date.parse(q.startsAt) < Date.parse(q.endsAt)
  && q.estimateMinutes.travel <= q.capMinutes.travel && q.estimateMinutes.work <= q.capMinutes.work);
const preference = z.object({ date: z.iso.date(), time: visitPreferredClockTime }).strict();
type Preference = z.infer<typeof preference>;
const snapshot = z.object({
  revision: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER - 1), startsAt: time, endsAt: time,
  pending: z.object({ id: z.uuid(), kind: z.enum(visitChangeKinds), preferred: preference.optional() }).strict()
    .refine(pending => pending.kind === 'reschedule' || pending.preferred === undefined).nullable(),
  replacement: replacement.nullable(), charge: z.literal('disabled'), cancelOnly: z.literal(true).optional(), paidReplacement: z.literal(true).optional(), swapInProgress: z.literal(true).optional(),
}).strict().refine(s => Date.parse(s.startsAt) < Date.parse(s.endsAt)
  && (!s.cancelOnly || (!s.paidReplacement && !s.replacement && s.pending?.kind !== 'reschedule'))
  && (!s.swapInProgress || (s.paidReplacement && s.replacement))
  && (!s.replacement || (s.pending?.kind === 'reschedule' && Date.parse(s.startsAt) !== Date.parse(s.replacement.startsAt))));
type Snapshot = z.infer<typeof snapshot>;
const swapView = z.object({
  outcome: z.enum(['hold_needs_review', 'hold_bank_verification_required', 'ready_to_reserve']),
  revision: z.number().int().nonnegative(), reservationUnchanged: z.literal(true),
}).strict();
type SwapStatus = z.infer<typeof swapView>['outcome'];
type Action = { action: 'request'; kind: 'cancel' } | { action: 'request'; kind: 'reschedule'; preferred?: Preference } | { action: 'replace' | 'keep_original' };

export default function OperationalVisitChange({ reference }: { reference: string }) {
  const router = useRouter();
  const endpoint = `/api/visit-requests/operational/change/${encodeURIComponent(reference)}`;
  const [saved, setSaved] = useState<Snapshot>();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const [confirmed, setConfirmed] = useState(false);
  const [swapStatus, setSwapStatus] = useState<SwapStatus>();
  const [swapStarted, setSwapStarted] = useState(false);
  const [preferred, setPreferred] = useState<Preference>({ date: '', time: '' });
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
    setSwapStatus(undefined);
    setSwapStarted(false);
    setKind(undefined);
    setPreferred({ date: '', time: '' });
    setLoading(true);
    setReload(value => value + 1);
  }

  async function submit(input: Action) {
    if (!saved || active.current || saved.swapInProgress || swapStarted || (saved.paidReplacement && input.action === 'replace') || (saved.cancelOnly && (input.action !== 'request' || input.kind !== 'cancel'))) return;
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
      if (response.status === 400 && input.action === 'request' && input.kind === 'reschedule' && input.preferred) {
        setMessage({ error: true, text: 'Choose a different future date and time (Eastern), or leave both blank.' });
        return;
      }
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

  async function swap(operation: 'continue' | 'check' | 'verify_with_bank' | 'reserve') {
    const offer = saved?.replacement;
    if (!saved?.paidReplacement || !saved.pending || !offer || active.current
      || (operation === 'continue' && !confirmed && !saved.swapInProgress && !swapStarted)
      || (operation === 'verify_with_bank' && swapStatus !== 'hold_bank_verification_required')
      || (operation === 'reserve' && swapStatus !== 'ready_to_reserve')) return;
    const request = async (action: typeof operation) => {
      const response = await fetch(endpoint, { method: 'POST', cache: 'no-store', credentials: 'same-origin', redirect: 'error',
        referrerPolicy: 'no-referrer', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
          action: 'accept_paid_replacement', operation: action, revision: saved.revision,
          changeId: saved.pending!.id, suggestionId: offer.id, termsVersion: offer.rates.version,
          reviewTermsVersion: visitTotalReviewTermsVersion, acceptTotalReviewTerms: true,
          holdConsent: { amountCents: visitBookingHoldPolicy.amountCents, policyVersion: visitBookingHoldPolicy.version, renewAfterExpiry: true },
        }) });
      return response.ok ? await response.json() : null;
    };
    active.current = true;
    setBusy(true);
    setMessage(undefined);
    if (operation === 'continue') setSwapStarted(true);
    try {
      if (operation === 'verify_with_bank') {
        const handoff = stripeLiveHoldIssuerVerificationResult.safeParse(await request(operation));
        if (!handoff.success || handoff.data.revision !== saved.revision) throw new Error('Unverified bank handoff');
        const { runVisitBankVerification } = await import('@/lib/stripe-visit-bank-verification');
        await runVisitBankVerification(handoff.data).catch(() => {});
      }
      const result = await request(operation === 'verify_with_bank' ? 'check' : operation);
      if (operation === 'reserve' && result?.outcome === 'rescheduled'
        && result.revision === saved.revision + 1 && result.charge === 'disabled') {
        setMessage({ error: false, text: 'Your appointment moved to the new time. No payment was taken.' });
        refresh();
        router.refresh();
        return;
      }
      const status = swapView.safeParse(result);
      if (!status.success || status.data.revision !== saved.revision) throw new Error('Change not verified');
      setSwapStatus(status.data.outcome);
    } catch {
      setSwapStatus('hold_needs_review');
      setMessage({ error: true, text: 'Couldn’t verify the new time. Check the latest status before starting again.' });
    } finally {
      active.current = false;
      setBusy(false);
    }
  }

  if (loading) return <p role="status">Checking appointment changes…</p>;
  if (!saved && !message) return null;
  const offer = saved?.replacement;
  const hasPreference = Boolean(preferred.date || preferred.time);
  const validPreference = preference.safeParse(preferred);
  const estimate = offer && estimateMeteredVisit(offer.rates, offer.estimateMinutes);
  const cap = offer && estimateMeteredVisit(offer.rates, offer.capMinutes);
  return <div className="space-y-3">
    {message && <p role={message.error ? 'alert' : 'status'}>{message.text}</p>}
    <fieldset disabled={busy} className="space-y-3">
      <legend>Change your appointment</legend>
      {saved && <p>Currently reserved: {formatVisitStart(saved.startsAt)} to {formatVisitStart(saved.endsAt)} (Eastern).</p>}
      {saved && !saved.pending && !kind && <>
        {!saved.cancelOnly && <><button className="pf-button" type="button" onClick={() => setKind('reschedule')}>Request a different time</button>{' '}</>}
        <button className="pf-button" type="button" onClick={() => setKind('cancel')}>Request cancellation</button>
      </>}
      {saved && !saved.pending && kind && <>
        <p>{kind === 'cancel' ? 'Your appointment stays reserved until Abe confirms the cancellation.'
          : 'Your current time stays reserved unless you accept a replacement.'}</p>
        {kind === 'reschedule' && <>
          <p>Share a preferred time if you have one. This does not reserve a new time.</p>
          <label className="block">Preferred date (Eastern, optional)
            <input type="date" value={preferred.date} onChange={event => setPreferred({ ...preferred, date: event.target.value })} />
          </label>
          <label className="block">Preferred time (Eastern, optional)
            <input type="time" value={preferred.time} onChange={event => setPreferred({ ...preferred, time: event.target.value })} />
          </label>
          {hasPreference && !validPreference.success && <p role="status">Enter both a date and a time, or leave both blank.</p>}
        </>}
        <button className="pf-button" type="button" disabled={kind === 'reschedule' && hasPreference && !validPreference.success}
          onClick={() => {
            if (kind === 'cancel') { void submit({ action: 'request', kind }); }
            else if (!hasPreference || validPreference.success) {
              void submit({ action: 'request', kind, ...(validPreference.success ? { preferred: validPreference.data } : {}) });
            }
          }}>
          {kind === 'cancel' ? 'Send cancellation request' : 'Send reschedule request'}
        </button>{' '}
        <button className="pf-button" type="button" onClick={() => { setKind(undefined); setPreferred({ date: '', time: '' }); }}>Go back</button>
      </>}
      {saved?.pending && !offer && <p>{saved.pending.kind === 'cancel' ? 'Cancellation requested.' : 'Reschedule requested.'} Your original time remains reserved while Abe reviews it.</p>}
      {saved?.pending?.preferred && <p>
        Your preferred time: {saved.pending.preferred.date} at {saved.pending.preferred.time} (Eastern). Not reserved.
      </p>}
      {offer && estimate && cap && <>
        <p><strong>Proposed replacement:</strong> {formatVisitStart(offer.startsAt)} to {formatVisitStart(offer.endsAt)} (Eastern).</p>
        <p>Travel: {offer.estimateMinutes.travel} min, {formatVisitPrice(estimate.travelCents)}. Work: {offer.estimateMinutes.work} min, {formatVisitPrice(estimate.workCents)}.</p>
        <p>Estimated total {formatVisitPrice(estimate.totalCents)}. Quote limit {formatVisitPrice(cap.totalCents)} ({offer.capMinutes.travel} min travel and {offer.capMinutes.work} min work). No payment is authorized.</p>
        {saved?.paidReplacement ? <>
          <p>Your original time stays reserved until the new time is confirmed. The old hold must be released before a new one is placed. A hold isn’t a payment.</p>
          {!saved.swapInProgress && !swapStarted ? <>
            <label className="block"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />
              {' '}I agree to the proposed time and rates, and to a {formatVisitPrice(visitBookingHoldPolicy.amountCents)} temporary hold after the old hold is released. Renew only if it expires.</label>
            <button type="button" className="pf-button" disabled={!confirmed} onClick={() => { void swap('continue'); }}>Start changing my appointment</button>
          </> : <>
            {swapStatus === 'hold_bank_verification_required' && <button type="button" className="pf-button"
              onClick={() => { void swap('verify_with_bank'); }}>Verify the new hold with your bank</button>}
            {swapStatus === 'ready_to_reserve' && <button type="button" className="pf-button"
              onClick={() => { void swap('reserve'); }}>Confirm the new appointment time</button>}
            {swapStatus === 'hold_needs_review' && <p role="status">The change isn’t confirmed. Your original time is still reserved.</p>}
            <button type="button" className="pf-button" onClick={() => { void swap('check'); }}>Check appointment change status</button>
            {swapStatus === 'hold_needs_review' && <button type="button" className="pf-button"
              onClick={() => { void swap('continue'); }}>Continue the saved change</button>}
          </>}
        </> : <>
          <label className="block"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} /> I agree to the replacement time and quote without payment authorization.</label>
          <button className="pf-button" type="button" disabled={!confirmed} onClick={() => { void submit({ action: 'replace' }); }}>Accept new time</button>{' '}
        </>}
        {!saved?.swapInProgress && !swapStarted && <button className="pf-button" type="button"
          onClick={() => { void submit({ action: 'keep_original' }); }}>Keep original time</button>}
      </>}
      <button className="pf-text-link" type="button" onClick={() => { setMessage(undefined); refresh(); }}>Check appointment changes</button>
    </fieldset>
  </div>;
}
