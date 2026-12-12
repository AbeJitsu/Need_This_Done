import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import OperationalBookedHold from '@/components/public/OperationalBookedHold';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('checks first, renews only on an explicit click, and preserves the reservation', async () => {
  const reference = '00000000-0000-4000-8000-000000000001';
  const send = vi.fn().mockResolvedValueOnce(Response.json({ revision: 4, generation: 1, outcome: 'hold_expired', reservationUnchanged: true }))
    .mockResolvedValueOnce(Response.json({ revision: 4, generation: 2, outcome: 'hold_active', reservationUnchanged: true }));
  vi.stubGlobal('fetch', send);
  render(<OperationalBookedHold reference={reference} revision={4} />);
  expect(send).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: 'Renew expired card hold' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Check card hold' }));
  const renew = await screen.findByRole('button', { name: 'Renew expired card hold' });
  expect(send).toHaveBeenCalledTimes(1);
  fireEvent.click(renew);
  expect(await screen.findByText('Your card hold is active. Your appointment time is unchanged.')).toBeVisible();
  expect(send.mock.calls.map(([, request]) => JSON.parse(request.body))).toEqual([
    { action: 'ordinary_booked_hold', revision: 4, operation: 'check' },
    { action: 'ordinary_booked_hold', revision: 4, operation: 'renew' },
  ]);
});
