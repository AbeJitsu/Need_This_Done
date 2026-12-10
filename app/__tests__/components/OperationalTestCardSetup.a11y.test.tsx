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
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Simulate test card setup' })).toBeNull();
});

const checkoutReply = (checkout: string, totalCents = 2300) => new Response(JSON.stringify({
  setup: 'test_setup_verified', payment: 'not_collected', checkout, totalCents,
}));

it('runs the completed-visit checkout simulation once and reads the verified result on reload', async () => {
  const request = vi.fn()
    .mockResolvedValueOnce(checkoutReply('not_rehearsed'))
    .mockResolvedValueOnce(checkoutReply('simulated_checkout_verified'))
    .mockResolvedValueOnce(checkoutReply('simulated_checkout_verified'));
  vi.stubGlobal('fetch', request);
  const { unmount } = render(<OperationalTestCardSetup />);
  const button = await screen.findByRole('button', { name: 'Run simulated checkout' });
  expect(screen.getByRole('status').textContent).toContain('Simulated checkout total: $23.00');
  fireEvent.click(button);
  await screen.findByText('Simulated checkout verified: $23.00. No payment was collected.');
  expect(request).toHaveBeenNthCalledWith(2, '/api/visit-billing/operational-test-card-setup',
    expect.objectContaining({ method: 'POST', credentials: 'same-origin' }));
  expect(request.mock.calls[1][1]).not.toHaveProperty('body');
  unmount();
  render(<OperationalTestCardSetup />);
  await screen.findByText('Simulated checkout verified: $23.00. No payment was collected.');
  expect(request.mock.calls.map(([, options]) => options.method)).toEqual(['GET', 'POST', 'GET']);
  expect(screen.queryByRole('button', { name: 'Run simulated checkout' })).toBeNull();
});

it('requires readback rather than offering a retry when the checkout amount changes', async () => {
  const request = vi.fn()
    .mockResolvedValueOnce(checkoutReply('not_rehearsed'))
    .mockResolvedValueOnce(checkoutReply('simulated_checkout_verified', 999));
  vi.stubGlobal('fetch', request);
  render(<OperationalTestCardSetup />);
  fireEvent.click(await screen.findByRole('button', { name: 'Run simulated checkout' }));
  expect((await screen.findByRole('alert')).textContent).toContain('Check the saved status');
  expect(screen.queryByRole('button', { name: 'Run simulated checkout' })).toBeNull();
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
  fireEvent.click(await screen.findByRole('button', { name: 'Run simulated checkout' }));
  await screen.findByText('We couldn’t connect for this visit. No payment was collected.');
  expect(screen.queryByRole('button')).toBeNull();
});

it('rejects a terminal response that also claims a setup', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(terminalReply('nothing_due', { setup: 'test_setup_verified' })));
  render(<OperationalTestCardSetup />);
  await screen.findByRole('alert');
  expect(screen.queryByText(/nothing is due/i)).toBeNull();
});
