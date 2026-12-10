import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import OperationalTestCardSetup from '@/app/visit/test-card-setup/OperationalTestCardSetup';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('reads the saved state and simulates once without collecting card details', async () => {
  const reply = (setup: string) => new Response(JSON.stringify({ setup, payment: 'not_collected' }));
  const request = vi.fn().mockResolvedValueOnce(reply('not_verified')).mockResolvedValueOnce(reply('test_setup_verified'));
  vi.stubGlobal('fetch', request);
  render(<OperationalTestCardSetup />);
  fireEvent.click(await screen.findByRole('button', { name: 'Simulate test card setup' }));
  await screen.findByText('Simulated card setup verified for this visit. No payment was collected.');
  const endpoint = '/api/visit-billing/operational-test-card-setup';
  expect(request).toHaveBeenNthCalledWith(1, endpoint, expect.objectContaining({ method: 'GET' }));
  expect(request).toHaveBeenNthCalledWith(2, endpoint, expect.objectContaining({ method: 'POST', credentials: 'same-origin' }));
  expect(request.mock.calls[1][1]).not.toHaveProperty('body');
  expect(request.mock.calls[1][1]).not.toHaveProperty('headers');
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Simulate test card setup' })).toBeNull();
});

const checkoutReply = (checkout: string, totalCents = 2300) => new Response(JSON.stringify({
  setup: 'test_setup_verified', payment: 'not_collected', checkout, totalCents,
}));

it('prepares checkout, reloads the saved attempt, and verifies it without collecting payment', async () => {
  const request = vi.fn()
    .mockResolvedValueOnce(checkoutReply('not_rehearsed'))
    .mockResolvedValueOnce(checkoutReply('test_checkout_staged'))
    .mockResolvedValueOnce(checkoutReply('test_checkout_staged'))
    .mockResolvedValueOnce(checkoutReply('simulated_checkout_verified'));
  vi.stubGlobal('fetch', request);
  const { unmount } = render(<OperationalTestCardSetup />);
  const button = await screen.findByRole('button', { name: 'Prepare test checkout' });
  expect(screen.getByRole('status').textContent).toContain('Simulated checkout total: $23.00');
  fireEvent.click(button);
  await screen.findByText('Test checkout attempt saved: $23.00. No payment was collected.');
  unmount();
  render(<OperationalTestCardSetup />);
  fireEvent.click(await screen.findByRole('button', { name: 'Simulate test checkout' }));
  await screen.findByText('Simulated checkout verified: $23.00. No payment was collected.');
  const endpoint = '/api/visit-billing/operational-test-card-setup';
  const options = { method: 'POST', credentials: 'same-origin' };
  expect(request).toHaveBeenNthCalledWith(2, endpoint, expect.objectContaining({
    ...options, headers: { 'x-calmer-local-checkout-step': 'stage' },
  }));
  expect(request).toHaveBeenNthCalledWith(4, endpoint, expect.objectContaining({
    ...options, headers: { 'x-calmer-local-checkout-step': 'verify' },
  }));
  expect(request.mock.calls[1][1]).not.toHaveProperty('body');
  expect(request.mock.calls[3][1]).not.toHaveProperty('body');
  expect(request.mock.calls.map(([, options]) => options.method)).toEqual(['GET', 'POST', 'GET', 'POST']);
  expect(screen.queryByRole('button', { name: 'Simulate test checkout' })).toBeNull();
});

it.each([
  ['not_rehearsed', 'Prepare test checkout', 'test_checkout_staged', 999],
  ['not_rehearsed', 'Prepare test checkout', 'simulated_checkout_verified', 2300],
  ['test_checkout_staged', 'Simulate test checkout', 'simulated_checkout_verified', 999],
])('requires readback when the saved %s result differs from the expected state or amount', async (start, button, outcome, amount) => {
  const request = vi.fn()
    .mockResolvedValueOnce(checkoutReply(start))
    .mockResolvedValueOnce(checkoutReply(outcome, amount));
  vi.stubGlobal('fetch', request);
  render(<OperationalTestCardSetup />);
  fireEvent.click(await screen.findByRole('button', { name: button }));
  expect((await screen.findByRole('alert')).textContent).toContain('Check the saved status');
  expect(screen.queryByRole('button', { name: button })).toBeNull();
});

const terminalReply = (checkout: string, extra: Record<string, unknown> = {}) => new Response(JSON.stringify({
  checkout, payment: 'not_collected', ...extra,
}));

it.each([
  ['nothing_due', 'Nothing is due for this visit. No payment was collected.'],
  ['no_answer', 'We couldn’t connect for this visit. No payment was collected.'],
])('displays %s without a setup claim, charge amount or action', async (checkout, message) => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(terminalReply(checkout)));
  render(<OperationalTestCardSetup />);
  await screen.findByText(message);
  expect(screen.queryByRole('button')).toBeNull();
  expect(screen.getByRole('status').textContent).not.toContain('$');
});

it('honors a terminal outcome after a stale checkout click', async () => {
  const request = vi.fn()
    .mockResolvedValueOnce(checkoutReply('not_rehearsed'))
    .mockResolvedValueOnce(terminalReply('no_answer'));
  vi.stubGlobal('fetch', request);
  render(<OperationalTestCardSetup />);
  fireEvent.click(await screen.findByRole('button', { name: 'Prepare test checkout' }));
  await screen.findByText('We couldn’t connect for this visit. No payment was collected.');
  expect(screen.queryByRole('button')).toBeNull();
});

it('rejects a terminal response that also claims a setup', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(terminalReply('nothing_due', { setup: 'test_setup_verified' })));
  render(<OperationalTestCardSetup />);
  await screen.findByRole('alert');
  expect(screen.queryByText(/nothing is due/i)).toBeNull();
});
