'use client';

import { useRef, useState } from 'react';

const endpoint = '/api/visit-billing/operational-stripe-test-operator';
type Operation = 'register' | 'verify' | 'inspect_booked_checkout' | 'stage_booked_checkout' | 'prepare_booked_intent' | 'confirm_booked_intent' | 'reconcile_booked_intent' | 'recover_booked_intent_link';
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
type Status = 'idle' | 'registering' | 'verifying' | 'recorded' | 'verified' | 'unavailable' | 'unverified' | 'inspecting' | 'inspected' | 'nothing_due' | 'no_answer' | 'setup_unverified' | 'staging' | 'staged' | 'stage_unverified' | 'preparing_intent' | 'intent_prepared' | 'intent_in_review' | 'confirming_intent' | 'confirmation_in_review' | 'confirmation_verified' | 'reconciling_intent' | 'reconciliation_unresolved' | 'recovering_link' | 'intent_recovered' | 'link_unresolved';

export default function OperationalStripeTestOperator({ canRegister, canInspect = false, canStage = false, canPrepare = false, canConfirm = false, canReconcile = false, canRecoverLink = false }: { canRegister: boolean; canInspect?: boolean; canStage?: boolean; canPrepare?: boolean; canConfirm?: boolean; canReconcile?: boolean; canRecoverLink?: boolean }) {
  const [status, setStatus] = useState<Status>('idle');
  const [total, setTotal] = useState<number | null>(null);
  const active = useRef(false);
  const busy = status === 'registering' || status === 'verifying' || status === 'inspecting' || status === 'staging' || status === 'preparing_intent' || status === 'confirming_intent' || status === 'reconciling_intent' || status === 'recovering_link';
  const canFindLink = canRecoverLink && (status === 'idle' || status === 'intent_in_review' || status === 'link_unresolved');
  const canConfirmIntent = canConfirm && (status === 'intent_prepared' || status === 'intent_recovered');
  const canCheckStatus = canReconcile && (status === 'idle' || status === 'confirmation_in_review' || status === 'reconciliation_unresolved');

  async function run(operation: Operation) {
    if (active.current || (operation === 'register' && !canRegister) || (operation === 'inspect_booked_checkout' && !canInspect)
      || (operation === 'stage_booked_checkout' && (!canStage || status !== 'inspected'))
      || (operation === 'prepare_booked_intent' && (!canPrepare || status !== 'staged'))
      || (operation === 'confirm_booked_intent' && !canConfirmIntent)
      || (operation === 'recover_booked_intent_link' && !canFindLink)
      || (operation === 'reconcile_booked_intent' && !canCheckStatus)) return;
    active.current = true;
    setTotal(null);
    setStatus(operation === 'register' ? 'registering' : operation === 'verify' ? 'verifying' : operation === 'stage_booked_checkout' ? 'staging'
      : operation === 'prepare_booked_intent' ? 'preparing_intent' : operation === 'confirm_booked_intent' ? 'confirming_intent'
        : operation === 'reconcile_booked_intent' ? 'reconciling_intent' : operation === 'recover_booked_intent_link' ? 'recovering_link' : 'inspecting');
    try {
      const response = await fetch(endpoint, {
        method: 'POST', cache: 'no-store', credentials: 'same-origin', redirect: 'error',
        referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(25_000),
        headers: { 'x-calmer-stripe-test-operation': operation },
      });
      const result: unknown = await response.json();
      if (operation === 'inspect_booked_checkout') {
        if (result && typeof result === 'object' && 'result' in result && 'payment' in result
          && result.payment === 'not_collected') {
          if (response.status === 200 && result.result === 'checkout_amount_verified'
            && Object.keys(result).length === 3 && 'totalCents' in result && typeof result.totalCents === 'number'
            && Number.isSafeInteger(result.totalCents) && result.totalCents > 0) {
            setTotal(result.totalCents);
            setStatus('inspected');
            return;
          }
          if (Object.keys(result).length === 2) {
            if (response.status === 200 && (result.result === 'nothing_due' || result.result === 'no_answer')) {
              setStatus(result.result);
              return;
            }
            if (response.status === 409 && result.result === 'setup_unverified') {
              setStatus('setup_unverified');
              return;
            }
            if (response.status === 404 && result.result === 'unavailable') {
              setStatus('unavailable');
              return;
            }
          }
        }
        setStatus('unverified');
        return;
      }
      if (operation === 'stage_booked_checkout') {
        setStatus(response.status === 200 && result && typeof result === 'object' && Object.keys(result).length === 2
          && 'result' in result && result.result === 'checkout_attempt_staged'
          && 'payment' in result && result.payment === 'not_collected' ? 'staged' : 'stage_unverified');
        return;
      }
      if (operation === 'prepare_booked_intent' || operation === 'recover_booked_intent_link') {
        const safeResult = result && typeof result === 'object' && Object.keys(result).length === 2
          && 'result' in result && 'payment' in result && result.payment === 'not_collected' ? result.result : null;
        if (response.status === 200 && safeResult === 'checkout_intent_prepared') {
          setStatus(operation === 'recover_booked_intent_link' ? 'intent_recovered' : 'intent_prepared');
        } else if (response.status === 409 && safeResult === 'checkout_intent_in_review') {
          setStatus('intent_in_review');
        } else {
          setStatus(operation === 'recover_booked_intent_link' ? 'link_unresolved'
            : canRecoverLink ? 'intent_in_review' : 'unverified');
        }
        return;
      }
      if (operation === 'confirm_booked_intent' || operation === 'reconcile_booked_intent') {
        const safeResult = result && typeof result === 'object' && Object.keys(result).length === 2
          && 'result' in result && 'payment' in result && result.payment === 'not_collected' ? result.result : null;
        if (response.status === 200 && safeResult === 'checkout_test_payment_verified') {
          setStatus('confirmation_verified');
        } else if (operation === 'reconcile_booked_intent') {
          setStatus('reconciliation_unresolved');
        } else {
          setStatus((response.status === 409 && safeResult === 'checkout_confirmation_in_review') || canReconcile
            ? 'confirmation_in_review' : 'unverified');
        }
        return;
      }
      const expected = operation === 'register' ? 'recorded' : 'verified_test_result';
      if (!result || typeof result !== 'object' || Object.keys(result).length !== 2
        || !('result' in result) || !('payment' in result) || result.payment !== 'not_collected') {
        setStatus('unverified');
      } else if (response.status === 200 && result.result === expected) {
        setStatus(operation === 'register' ? 'recorded' : 'verified');
      } else {
        setStatus(response.status === 404 && result.result === 'unavailable' ? 'unavailable' : 'unverified');
      }
    } catch {
      setStatus(operation === 'reconcile_booked_intent' ? 'reconciliation_unresolved'
        : operation === 'confirm_booked_intent' && canReconcile ? 'confirmation_in_review'
          : operation === 'recover_booked_intent_link' ? 'link_unresolved'
            : operation === 'prepare_booked_intent' && canRecoverLink ? 'intent_in_review' : 'unverified');
    } finally {
      active.current = false;
    }
  }

  return <section aria-label="Test payment controls">
    <p>These controls only work with test payments. They never collect real money.</p>
    {canInspect && <><button type="button" className="pf-button" disabled={busy}
      onClick={() => void run('inspect_booked_checkout')}>Check visit checkout amount</button>{' '}</>}
    {canRegister && <button type="button" className="pf-button" disabled={busy}
      onClick={() => void run('register')}>Register existing test payment</button>}
    {' '}
    <button type="button" className="pf-button" disabled={busy}
      onClick={() => void run('verify')}>Verify saved test payment</button>
    {status === 'inspecting' && <p role="status">Checking the saved visit total…</p>}
    {status === 'inspected' && total !== null && <>
      <p role="status">Saved test checkout amount: {usd.format(total / 100)}. No payment was collected.</p>
      {canStage && <button type="button" className="pf-button"
        onClick={() => void run('stage_booked_checkout')}>Stage test checkout</button>}
    </>}
    {status === 'staging' && <p role="status">Staging the approved test checkout…</p>}
    {status === 'staged' && <>
      <p role="status">One test checkout attempt is staged. No payment was collected.</p>
      {canPrepare && <button type="button" className="pf-button"
        onClick={() => void run('prepare_booked_intent')}>Prepare Stripe test payment</button>}
    </>}
    {status === 'preparing_intent' && <p role="status">Preparing an unconfirmed Stripe test payment…</p>}
    {status === 'intent_prepared' && <>
      <p role="status">{canReconcile ? 'Stripe test payment is prepared. This step does not collect a payment.'
        : 'Stripe test payment prepared, not confirmed. No payment was collected.'}</p>
    </>}
    {status === 'intent_recovered' && <p role="status">Prepared Stripe test payment found. This lookup did not collect a payment.</p>}
    {canConfirmIntent && <button type="button" className="pf-button"
      onClick={() => void run('confirm_booked_intent')}>Confirm Stripe test payment</button>}
    {canFindLink && <button type="button" className="pf-button"
      onClick={() => void run('recover_booked_intent_link')}>Find prepared Stripe test payment</button>}
    {status === 'recovering_link' && <p role="status">Looking for the saved Stripe test payment…</p>}
    {status === 'link_unresolved' && <p role="alert">No prepared Stripe test payment was found or verified. This lookup did not start a payment.</p>}
    {status === 'confirming_intent' && <p role="status">Confirming the approved Stripe test payment…</p>}
    {canCheckStatus && <button type="button" className="pf-button"
      onClick={() => void run('reconcile_booked_intent')}>Check Stripe test payment status</button>}
    {status === 'reconciling_intent' && <p role="status">Checking Stripe for the saved test payment result…</p>}
    {status === 'confirmation_verified' && <p role="status">Stripe test payment verified. No real money was collected.</p>}
    {status === 'reconciliation_unresolved' && <p role="alert">No verified Stripe test result is available for this visit. This check did not send a confirmation.</p>}
    {status === 'confirmation_in_review' && <p role="alert">Test confirmation needs review. Nothing will be retried automatically.</p>}
    {status === 'intent_in_review' && <p role="alert">The test payment needs review. Nothing will be retried automatically.</p>}
    {status === 'stage_unverified' && <p role="alert">Could not confirm a staged test checkout. Check the customer’s approval and saved amount.</p>}
    {status === 'nothing_due' && <p role="status">Nothing due. No payment was collected.</p>}
    {status === 'no_answer' && <p role="status">Visit marked no answer. No payment was collected.</p>}
    {status === 'setup_unverified' && <p role="alert">The saved booking’s test card could not be verified. No payment was collected.</p>}
    {status === 'registering' && <p role="status">Registering the existing test payment…</p>}
    {status === 'verifying' && <p role="status">Checking the saved test payment…</p>}
    {status === 'recorded' && <p role="status">Test payment link saved. No payment was collected.</p>}
    {status === 'verified' && <p role="status">Saved test payment verified. No payment was collected.</p>}
    {status === 'unavailable' && <p role="alert">This test payment isn’t available for this visit.</p>}
    {status === 'unverified' && <p role="alert">Could not confirm the test payment. Nothing was retried automatically.</p>}
  </section>;
}
