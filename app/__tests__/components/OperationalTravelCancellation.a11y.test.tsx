import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import OperationalTravelCancellation from '@/components/public/OperationalTravelCancellation';

const refresh = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); refresh.mockClear(); });
const reference = '00000000-0000-4000-8000-000000000001';
const quote = { outcome: 'travel_cancellation_quote', revision: 4, travelMinutes: 7, travelCents: 700, charge: 'not_collected' };

it('does not cancel on preview and sends only the exact accepted travel amount', async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json(quote)).mockResolvedValueOnce(Response.json({
    ...quote, outcome: 'canceled_while_traveling', revision: 5, tipAllowed: false,
  }));
  vi.stubGlobal('fetch', fetcher);
  render(<OperationalTravelCancellation reference={reference} />);
  expect(fetcher).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'See travel cost before canceling' }));
  const confirm = await screen.findByRole('button', { name: 'Confirm cancellation' });
  expect(screen.getByText(/7 minutes, \$7/)).toBeVisible();
  expect(confirm).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(confirm);
  expect(await screen.findByText(/No payment was taken here/)).toBeVisible();
  expect(JSON.parse(fetcher.mock.calls[1][1].body)).toEqual({
    action: 'cancel_while_traveling', revision: 4, travelMinutes: 7, travelCents: 700, confirmExactTravelAmount: true,
  });
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(refresh).toHaveBeenCalledOnce();
});

it('requires an explicit new preview after the travel amount changes', async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json(quote)).mockResolvedValueOnce(Response.json({}, { status: 409 }));
  vi.stubGlobal('fetch', fetcher);
  render(<OperationalTravelCancellation reference={reference} />);
  fireEvent.click(screen.getByRole('button', { name: 'See travel cost before canceling' }));
  const confirm = await screen.findByRole('button', { name: 'Confirm cancellation' });
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(confirm);
  expect(await screen.findByText(/Couldn’t verify a cancellation at that amount/)).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Confirm cancellation' })).toBeNull();
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(refresh).not.toHaveBeenCalled();
});
