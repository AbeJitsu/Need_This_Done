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
