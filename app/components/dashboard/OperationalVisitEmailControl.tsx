'use client';

import { useRef, useState } from 'react';
import { visitReference } from '@/lib/visit-link';

import type { OperationalLifecycleNoticeKind } from '@/lib/operational-lifecycle-notice-kind';

type MailKind = { type: 'invitation' } | { type: OperationalLifecycleNoticeKind; revision: number };
export type VisitEmailState = 'ready' | 'review' | 'accepted' | 'linked' | 'unavailable';
const labels = {
  invitation: { noun: 'the account-link invitation', title: 'Send account invitation' },
  quote_ready: { noun: 'the visit quote', title: 'Send quote email' },
  booked: { noun: 'the booking confirmation', title: 'Send booking confirmation' },
  replacement_offered: { noun: 'the alternate time proposal', title: 'Send alternate time email' },
  rescheduled: { noun: 'the reschedule confirmation', title: 'Send reschedule confirmation' },
  canceled: { noun: 'the cancellation confirmation', title: 'Send cancellation confirmation' },
  declined: { noun: 'the request-declined update', title: 'Send request-declined email' },
  depart: { noun: 'the on-the-way update', title: 'Send on-the-way email' },
  no_answer: { noun: 'the visit-ended update', title: 'Send visit-ended email' },
  arrival_link: { noun: 'the private guest timer link', title: 'Send guest arrival email' },
  arrive: { noun: 'the arrival update', title: 'Send arrival email' },
  paid_receipt: { noun: 'the paid receipt', title: 'Send paid receipt email' },
  checkout: { noun: 'the post-visit summary', title: 'Send visit summary email' },
};

export default function OperationalVisitEmailControl({ reference, recipient, readiness, kind }: {
  reference: string; recipient: string; readiness?: VisitEmailState; kind: MailKind;
}) {
  const [state, setState] = useState<'idle' | 'confirm' | 'sending' | 'accepted' | 'review'>('idle');
  const sending = useRef(false);
  const { noun, title } = labels[kind.type];
  const invitation = kind.type === 'invitation';
  const valid = visitReference.test(reference) && (invitation
    || (Number.isSafeInteger(kind.revision) && kind.revision > 0));
  async function send() {
    if (state !== 'confirm' || sending.current || readiness !== 'ready' || !valid) return;
    sending.current = true;
    setState('sending');
    const id = encodeURIComponent(reference);
    const path = invitation ? 'access-invitation/' + id : 'lifecycle-delivery/' + id + '/send';
    try {
      const result = await fetch('/api/visit-requests/owner/' + path, {
        method: 'POST', cache: 'no-store', credentials: 'same-origin', referrerPolicy: 'no-referrer',
        signal: AbortSignal.timeout(25_000),
        ...(!invitation ? { headers: { 'If-Match': '"' + kind.type + ':' + kind.revision + '"' } } : {}),
      });
      const body = await result.json();
      const outcome = invitation ? body?.invitation : body?.outcome;
      setState(result.ok && body?.delivery === 'provider_accepted'
        && ['accepted', 'already_accepted'].includes(outcome) ? 'accepted' : 'review');
    } catch {
      setState('review');
    } finally {
      sending.current = false;
    }
  }
  if (readiness === 'linked') return <p>Customer account linked.</p>;
  if (readiness === 'review') return <p>{invitation ? 'Invitation already prepared. Review its delivery before sending another.'
    : 'Email status needs review. Check the saved visit and prior send before sending again.'}</p>;
  if (!valid || !readiness || readiness === 'unavailable') return null;
  if (state === 'accepted' || readiness === 'accepted') return <p role="status">Email provider accepted {noun}. Inbox delivery isn’t confirmed.</p>;
  if (state === 'review') return <p role="alert">{invitation ? 'Could not confirm the invitation. Refresh requests to check its state before trying again.'
    : 'Could not confirm this email. Refresh the visit to check its latest status before trying again.'}</p>;
  if (state === 'sending') return <p role="status">Checking email status…</p>;
  if (state === 'confirm') return <div className="space-y-2">
    <p className="break-words">Send {noun} to {recipient}?</p>
    <div className="pf-actions">
      <button type="button" className="pf-button pf-button--green" onClick={() => { void send(); }}>Confirm send</button>
      <button type="button" className="pf-button" onClick={() => setState('idle')}>Not now</button>
    </div>
  </div>;
  return <button type="button" className="pf-button" onClick={() => setState('confirm')}>{title}</button>;
}
