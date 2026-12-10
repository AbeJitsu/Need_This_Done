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
