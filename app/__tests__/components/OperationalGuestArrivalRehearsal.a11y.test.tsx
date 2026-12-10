import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import OperationalGuestArrivalRehearsal from '@/components/dashboard/OperationalGuestArrivalRehearsal';

const reference = '00000000-0000-4000-8000-000000000001';
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it.each([
  ['simulated', 200, 'Sample arrival email recorded. No real email was sent.'],
  ['already_recorded', 409, 'A test link is already recorded. No new email was queued.'],
])('only issues one empty POST on explicit click and shows the %s outcome without raw data', async (outcome, status, message) => {
  const fetch = vi.fn().mockResolvedValue(Response.json({ delivery: 'simulated_only', outcome, raw: 'hidden' }, { status }));
  vi.stubGlobal('fetch', fetch);
  render(<OperationalGuestArrivalRehearsal reference={reference} />);
  expect(fetch).not.toHaveBeenCalled();
  const button = screen.getByRole('button', { name: 'Simulate guest arrival email' });
  fireEvent.click(button);
  fireEvent.click(button);
  expect(await screen.findByRole('status')).toHaveTextContent(message);
  expect(screen.queryByText(/hidden/)).toBeNull();
  expect(button).toBeDisabled();
  expect(fetch).toHaveBeenCalledExactlyOnceWith('/api/visit-requests/owner/arrival-link/' + reference + '/simulate', {
    method: 'POST', credentials: 'same-origin', cache: 'no-store', referrerPolicy: 'no-referrer',
    redirect: 'error', signal: expect.any(AbortSignal),
  });
});

it('stops after an unverified response and does not surface internal/provider details', async () => {
  const fetch = vi.fn().mockResolvedValue(Response.json({ error: 'private details' }, { status: 503 }));
  vi.stubGlobal('fetch', fetch);
  render(<OperationalGuestArrivalRehearsal reference={reference} />);
  const button = screen.getByRole('button', { name: 'Simulate guest arrival email' });
  fireEvent.click(button);
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not verify');
  expect(screen.queryByText(/private details/)).toBeNull();
  expect(button).toBeDisabled();
  expect(fetch).toHaveBeenCalledTimes(1);
});
