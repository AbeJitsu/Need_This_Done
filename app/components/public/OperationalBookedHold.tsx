'use client';

import { useRef, useState } from 'react';
import { z } from 'zod';
import { stripeLiveHoldIssuerVerificationResult } from '@/lib/visit-payment-review';

const resultSchema = z.object({
  outcome: z.enum(['hold_active', 'hold_expired', 'hold_bank_verification_required', 'hold_needs_review']),
  generation: z.number().int().positive(), revision: z.number().int().positive(), reservationUnchanged: z.literal(true),
}).strict();
type State = z.infer<typeof resultSchema>['outcome'];
const copy: Record<State, string> = {
  hold_active: 'Your card hold is active. Your appointment time is unchanged.',
  hold_expired: 'Your card hold expired without a payment. You can renew it without changing the appointment.',
  hold_bank_verification_required: 'Your bank needs one more step to verify the renewed hold.',
  hold_needs_review: 'The card hold couldn’t be verified. Check its status before trying again.',
};

export default function OperationalBookedHold({ reference, revision }: { reference: string; revision: number }) {
  const active = useRef(false);
  const [status, setStatus] = useState<State>();
  const [busy, setBusy] = useState(false);

  async function act(operation: 'check' | 'renew' | 'verify_with_bank') {
    if (active.current || (operation === 'renew' && status !== 'hold_expired')
      || (operation === 'verify_with_bank' && status !== 'hold_bank_verification_required')) return;
    const post = async (operation: 'check' | 'renew' | 'verify_with_bank') => {
      const response = await fetch(`/api/visit-requests/operational/booking/${encodeURIComponent(reference)}`, {
        method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'ordinary_booked_hold', revision, operation }),
      });
      return response.ok ? await response.json() : null;
    };
    active.current = true;
    setBusy(true);
    try {
      if (operation === 'verify_with_bank') {
        const result = stripeLiveHoldIssuerVerificationResult.safeParse(await post(operation));
        if (!result.success || result.data.revision !== revision) throw new Error('Bank verification unavailable');
        const { runVisitBankVerification } = await import('@/lib/stripe-visit-bank-verification');
        await runVisitBankVerification(result.data).catch(() => {});
      }
      const result = resultSchema.safeParse(await post(operation === 'verify_with_bank' ? 'check' : operation));
      setStatus(result.success && result.data.revision === revision ? result.data.outcome : 'hold_needs_review');
    } catch {
      setStatus('hold_needs_review');
    } finally {
      active.current = false;
      setBusy(false);
    }
  }

  return <fieldset disabled={busy}>
    <legend>Booking card hold</legend>
    {status && <p role="status">{copy[status]}</p>}
    <button type="button" className="pf-button" onClick={() => { void act('check'); }}>Check card hold</button>
    {status === 'hold_expired' && <button type="button" className="pf-button" onClick={() => { void act('renew'); }}>
      Renew expired card hold
    </button>}
    {status === 'hold_bank_verification_required' && <button type="button" className="pf-button"
      onClick={() => { void act('verify_with_bank'); }}>Verify card hold with your bank</button>}
  </fieldset>;
}
