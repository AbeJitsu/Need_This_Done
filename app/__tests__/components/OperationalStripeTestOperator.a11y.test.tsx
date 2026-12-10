import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import OperationalStripeTestOperator from '@/app/visit/test-stripe-operator/OperationalStripeTestOperator';

const endpoint = '/api/visit-billing/operational-stripe-test-operator';
const reply = (result: string, status = 200, extra = {}) =>
  Response.json({ result, payment: 'not_collected', ...extra }, { status });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('makes no automatic request, then sends empty POSTs for explicit registration and verification', async () => {
  const request = vi.fn().mockResolvedValueOnce(reply('recorded')).mockResolvedValueOnce(reply('verified_test_result'));
  vi.stubGlobal('fetch', request);
  render(<OperationalStripeTestOperator canRegister />);
  const register = screen.getByRole('button', { name: 'Register existing test payment' });
  const verify = screen.getByRole('button', { name: 'Verify saved test payment' });
  expect(request).not.toHaveBeenCalled();
  fireEvent.click(register);
  expect(register).toBeDisabled();
  expect(verify).toBeDisabled();
  fireEvent.click(verify);
  await screen.findByText('Test payment link saved. No payment was collected.');
  fireEvent.click(verify);
  await screen.findByText('Saved test payment verified. No payment was collected.');
  expect(request).toHaveBeenCalledTimes(2);
  for (const [index, operation] of ['register', 'verify'].entries()) {
    expect(request).toHaveBeenNthCalledWith(index + 1, endpoint, expect.objectContaining({
      method: 'POST', credentials: 'same-origin', headers: { 'x-calmer-stripe-test-operation': operation },
    }));
    expect(request.mock.calls[index][1]).not.toHaveProperty('body');
  }
  expect(screen.queryByRole('textbox')).toBeNull();
});

it('allows explicit verification without registration enabled', async () => {
  const request = vi.fn().mockResolvedValueOnce(reply('verified_test_result'));
  vi.stubGlobal('fetch', request);
  render(<OperationalStripeTestOperator canRegister={false} />);
  expect(screen.queryByRole('button', { name: 'Register existing test payment' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Verify saved test payment' }));
  await screen.findByText('Saved test payment verified. No payment was collected.');
});

it.each([
  ['wrong operation result', 'recorded', 200, {}, /could not confirm/i],
  ['extra private fields', 'verified_test_result', 200, { intentId: 'pi_private' }, /could not confirm/i],
  ['payment state', 'verified_test_result', 200, { payment: 'collected' }, /could not confirm/i],
  ['unavailable', 'unavailable', 404, {}, /isn’t available/i],
  ['conflict', 'unverified', 409, {}, /could not confirm/i],
])('rejects %s without displaying provider data or retrying', async (_case, result, status, extra, message) => {
  const request = vi.fn().mockResolvedValueOnce(reply(result, status, extra));
  vi.stubGlobal('fetch', request);
  render(<OperationalStripeTestOperator canRegister />);
  fireEvent.click(screen.getByRole('button', { name: 'Verify saved test payment' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(message);
  expect(screen.queryByText(/pi_private/)).toBeNull();
  expect(request).toHaveBeenCalledOnce();
});

it('shows the checkout total only after an explicit read and never marks it paid', async () => {
  const request = vi.fn().mockResolvedValueOnce(reply('checkout_amount_verified', 200, { totalCents: 2250 }));
  vi.stubGlobal('fetch', request);
  render(<OperationalStripeTestOperator canRegister={false} canInspect />);
  expect(request).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Check visit checkout amount' }));
  await screen.findByText('Saved test checkout amount: $22.50. No payment was collected.');
  expect(request).toHaveBeenCalledExactlyOnceWith(endpoint, expect.objectContaining({
    method: 'POST', headers: { 'x-calmer-stripe-test-operation': 'inspect_booked_checkout' },
  }));
  expect(request.mock.calls[0][1]).not.toHaveProperty('body');
});

it.each([
  ['no_answer', 200, 'Visit marked no answer. No payment was collected.'],
  ['nothing_due', 200, 'Nothing due. No payment was collected.'],
  ['setup_unverified', 409, 'The saved booking’s test card could not be verified. No payment was collected.'],
] as const)('separates the %s checkout outcome from payment', async (result, status, message) => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(reply(result, status)));
  render(<OperationalStripeTestOperator canRegister={false} canInspect />);
  fireEvent.click(screen.getByRole('button', { name: 'Check visit checkout amount' }));
  await screen.findByText(message);
  expect(screen.queryByText(/saved test checkout amount/i)).toBeNull();
});

it('stages only after the owner sees the saved amount and does not imply a charge', async () => {
  const request = vi.fn().mockResolvedValueOnce(reply('checkout_amount_verified', 200, { totalCents: 2250 }))
    .mockResolvedValueOnce(reply('checkout_attempt_staged'));
  vi.stubGlobal('fetch', request);
  render(<OperationalStripeTestOperator canRegister={false} canInspect canStage />);
  expect(screen.queryByRole('button', { name: 'Stage test checkout' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Check visit checkout amount' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Stage test checkout' }));
  expect(await screen.findByText('One test checkout attempt is staged. No payment was collected.')).toBeVisible();
  expect(request).toHaveBeenLastCalledWith(endpoint, expect.objectContaining({
    method: 'POST', headers: { 'x-calmer-stripe-test-operation': 'stage_booked_checkout' },
  }));
  expect(request.mock.calls[1][1]).not.toHaveProperty('body');
});

it('prepares only after staging and displays an unconfirmed unpaid result', async () => {
  const request = vi.fn().mockResolvedValueOnce(reply('checkout_amount_verified', 200, { totalCents: 2250 }))
    .mockResolvedValueOnce(reply('checkout_attempt_staged')).mockResolvedValueOnce(reply('checkout_intent_prepared'));
  vi.stubGlobal('fetch', request);
  render(<OperationalStripeTestOperator canRegister={false} canInspect canStage canPrepare />);
  expect(screen.queryByRole('button', { name: 'Prepare Stripe test payment' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Check visit checkout amount' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Stage test checkout' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Prepare Stripe test payment' }));
  await screen.findByText('Stripe test payment prepared, not confirmed. No payment was collected.');
  expect(request).toHaveBeenCalledTimes(3);
  expect(request).toHaveBeenLastCalledWith(endpoint, expect.objectContaining({
    method: 'POST', headers: { 'x-calmer-stripe-test-operation': 'prepare_booked_intent' },
  }));
  expect(request.mock.calls[2][1]).not.toHaveProperty('body');
});

it.each([
  ['checkout_test_payment_verified', 200, 'Stripe test payment verified. No real money was collected.'],
  ['checkout_confirmation_in_review', 409, 'Test confirmation needs review. Nothing will be retried automatically.'],
])('confirms only after explicit owner action and displays %s', async (result, status, message) => {
  const request = vi.fn().mockResolvedValueOnce(reply('checkout_amount_verified', 200, { totalCents: 2250 }))
    .mockResolvedValueOnce(reply('checkout_attempt_staged')).mockResolvedValueOnce(reply('checkout_intent_prepared'))
    .mockResolvedValueOnce(reply(result, status));
  vi.stubGlobal('fetch', request);
  render(<OperationalStripeTestOperator canRegister={false} canInspect canStage canPrepare canConfirm />);
  expect(screen.queryByRole('button', { name: 'Confirm Stripe test payment' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Check visit checkout amount' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Stage test checkout' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Prepare Stripe test payment' }));
  const confirm = await screen.findByRole('button', { name: 'Confirm Stripe test payment' });
  expect(request).toHaveBeenCalledTimes(3);
  fireEvent.click(confirm);
  await screen.findByText(message);
  expect(request).toHaveBeenCalledTimes(4);
  expect(request).toHaveBeenLastCalledWith(endpoint, expect.objectContaining({
    method: 'POST', headers: { 'x-calmer-stripe-test-operation': 'confirm_booked_intent' },
  }));
  expect(request.mock.calls[3][1]).not.toHaveProperty('body');
  expect(screen.queryByRole('button', { name: 'Confirm Stripe test payment' })).toBeNull();
});

it.each([
  ['checkout_test_payment_verified', 200, 'Stripe test payment verified. No real money was collected.'],
  ['checkout_confirmation_in_review', 409, 'No verified Stripe test result is available for this visit. This check did not send a confirmation.'],
] as const)('checks the saved Stripe test result without confirming again (%s)', async (result, status, message) => {
  const request = vi.fn().mockResolvedValueOnce(reply('checkout_amount_verified', 200, { totalCents: 2250 }))
    .mockResolvedValueOnce(reply('checkout_attempt_staged')).mockResolvedValueOnce(reply('checkout_intent_prepared'));
  request.mockResolvedValueOnce(reply('checkout_confirmation_in_review', 409));
  request.mockResolvedValueOnce(reply(result, status));
  vi.stubGlobal('fetch', request);
  render(<OperationalStripeTestOperator canRegister={false} canInspect canStage canPrepare canConfirm canReconcile />);
  expect(request).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Check visit checkout amount' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Stage test checkout' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Prepare Stripe test payment' }));
  const confirm = await screen.findByRole('button', { name: 'Confirm Stripe test payment' });
  expect(screen.queryByRole('button', { name: 'Check Stripe test payment status' })).toBeNull();
  fireEvent.click(confirm);
  await screen.findByRole('alert');
  fireEvent.click(await screen.findByRole('button', { name: 'Check Stripe test payment status' }));
  await screen.findByText(message);
  expect(request).toHaveBeenCalledTimes(5);
  expect(request).toHaveBeenLastCalledWith(endpoint, expect.objectContaining({
    method: 'POST', headers: { 'x-calmer-stripe-test-operation': 'reconcile_booked_intent' },
  }));
  expect(request.mock.lastCall?.[1]).not.toHaveProperty('body');
  expect(screen.queryByRole('button', { name: 'Confirm Stripe test payment' })).toBeNull();
});


it('directly checks a saved test result on reload without registration, stage, prepare or confirmation', async () => {
  const request = vi.fn().mockResolvedValueOnce(reply('checkout_test_payment_verified'));
  vi.stubGlobal('fetch', request);
  render(<OperationalStripeTestOperator canRegister={false} canReconcile />);
  expect(request).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Check Stripe test payment status' }));
  await screen.findByText('Stripe test payment verified. No real money was collected.');
  expect(request).toHaveBeenCalledExactlyOnceWith(endpoint, expect.objectContaining({
    method: 'POST', headers: { 'x-calmer-stripe-test-operation': 'reconcile_booked_intent' },
  }));
  expect(request.mock.lastCall?.[1]).not.toHaveProperty('body');
});

it('keeps only the status check available after a confirmation fetch exception', async () => {
  const request = vi.fn().mockResolvedValueOnce(reply('checkout_amount_verified', 200, { totalCents: 2250 }))
    .mockResolvedValueOnce(reply('checkout_attempt_staged')).mockResolvedValueOnce(reply('checkout_intent_prepared'))
    .mockRejectedValueOnce(new Error('Connection interrupted'));
  vi.stubGlobal('fetch', request);
  render(<OperationalStripeTestOperator canRegister={false} canInspect canStage canPrepare canConfirm canReconcile />);
  fireEvent.click(screen.getByRole('button', { name: 'Check visit checkout amount' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Stage test checkout' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Prepare Stripe test payment' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Confirm Stripe test payment' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Nothing will be retried automatically.');
  expect(screen.queryByRole('button', { name: 'Confirm Stripe test payment' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Check Stripe test payment status' })).toBeEnabled();
  expect(request).toHaveBeenCalledTimes(4);
});

it('finds a prepared test payment immediately after refresh without preparing or confirming it', async () => {
  const request = vi.fn().mockResolvedValueOnce(reply('checkout_intent_prepared'));
  vi.stubGlobal('fetch', request);
  render(<OperationalStripeTestOperator canRegister={false} canRecoverLink canConfirm />);
  expect(request).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Find prepared Stripe test payment' }));
  await screen.findByText('Prepared Stripe test payment found. This lookup did not collect a payment.');
  expect(request).toHaveBeenCalledExactlyOnceWith(endpoint, expect.objectContaining({
    method: 'POST', headers: { 'x-calmer-stripe-test-operation': 'recover_booked_intent_link' },
  }));
  expect(request.mock.lastCall?.[1]).not.toHaveProperty('body');
  expect(screen.getByRole('button', { name: 'Confirm Stripe test payment' })).toBeEnabled();
  expect(screen.queryByRole('button', { name: 'Prepare Stripe test payment' })).toBeNull();
});

it.each([
  ['checkout_intent_in_review', 409, {}, /needs review/],
  ['unavailable', 404, {}, /no prepared stripe test payment/i],
  ['checkout_intent_prepared', 200, { intentId: 'pi_Private' }, /no prepared stripe test payment/i],
])('holds an unverified recovered link closed (%s)', async (result, status, extra, message) => {
  const request = vi.fn().mockResolvedValueOnce(reply(result, status, extra));
  vi.stubGlobal('fetch', request);
  render(<OperationalStripeTestOperator canRegister={false} canRecoverLink canConfirm />);
  fireEvent.click(screen.getByRole('button', { name: 'Find prepared Stripe test payment' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(message);
  expect(screen.queryByRole('button', { name: 'Confirm Stripe test payment' })).toBeNull();
  expect(screen.queryByText(/pi_Private/)).toBeNull();
  expect(request).toHaveBeenCalledOnce();
});

it('offers lookup, not another prepare action, after preparation loses its response', async () => {
  const request = vi.fn().mockResolvedValueOnce(reply('checkout_amount_verified', 200, { totalCents: 2250 }))
    .mockResolvedValueOnce(reply('checkout_attempt_staged')).mockRejectedValueOnce(new Error('Connection interrupted'));
  vi.stubGlobal('fetch', request);
  render(<OperationalStripeTestOperator canRegister={false} canInspect canStage canPrepare canRecoverLink />);
  fireEvent.click(screen.getByRole('button', { name: 'Check visit checkout amount' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Stage test checkout' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Prepare Stripe test payment' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Nothing will be retried automatically.');
  expect(screen.getByRole('button', { name: 'Find prepared Stripe test payment' })).toBeEnabled();
  expect(screen.queryByRole('button', { name: 'Prepare Stripe test payment' })).toBeNull();
  expect(request).toHaveBeenCalledTimes(3);
});
