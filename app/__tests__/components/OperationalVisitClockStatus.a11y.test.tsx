import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import OperationalVisitClockStatus from '@/components/public/OperationalVisitClockStatus';

const { refresh } = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));
afterEach(() => { cleanup(); refresh.mockClear(); vi.unstubAllGlobals(); });

it('refreshes only on an explicit click and displays the latest server-recorded status and minutes', () => {
  const fetcher = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  const { rerender } = render(<OperationalVisitClockStatus status="on_my_way" elapsedMinutes={1} />);

  expect(screen.getByText(/on the way/i)).toBeInTheDocument();
  expect(screen.getByText(/\b1 minute\b/i)).toBeInTheDocument();
  expect(refresh).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Check visit status' }));
  expect(refresh).toHaveBeenCalledOnce();

  rerender(<OperationalVisitClockStatus status="arrived" elapsedMinutes={7} />);
  expect(screen.getByText(/arrived/i)).toBeInTheDocument();
  expect(screen.getByText(/\b7 minutes\b/i)).toBeInTheDocument();
  expect(screen.queryByText(/on the way/i)).toBeNull();
  expect(refresh).toHaveBeenCalledOnce();
  expect(fetcher).not.toHaveBeenCalled();
});

it('shows the final recorded time without asking the customer to refresh an ended visit', () => {
  render(<OperationalVisitClockStatus status="no_answer" elapsedMinutes={28} />);
  expect(screen.getByRole('status')).toHaveTextContent('Visit ended. We couldn’t connect. Recorded time: 28 minutes.');
  expect(screen.queryByRole('button', { name: 'Check visit status' })).toBeNull();
  expect(refresh).not.toHaveBeenCalled();
});

it('shows the capped travel estimate only while en route and exposes no cancellation action', () => {
  const cancellationPreview = { travelMinutes: 10, travelCents: 1000 };
  const view = render(<OperationalVisitClockStatus status="on_my_way" elapsedMinutes={13} cancellationPreview={cancellationPreview} />);
  fireEvent.click(screen.getByText('Preview travel if you cancel'));
  expect(screen.getByText(/10 completed minutes within your quote’s travel limit · \$10/)).toBeVisible();
  expect(screen.getByText('This is an estimate for travel so far. Nothing is canceled or charged here.')).toBeVisible();
  expect(screen.queryByRole('button', { name: /cancel|charge/i })).toBeNull();
  view.rerender(<OperationalVisitClockStatus status="arrived" elapsedMinutes={13} cancellationPreview={cancellationPreview} />);
  expect(screen.queryByText('Preview travel if you cancel')).toBeNull();
});

const testQuote = {
  outcome: 'travel_cancellation_preview', revision: 4, travelMinutes: 3, travelCents: 300, canceled: false, charge: 'disabled',
};
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });

it('keeps the appointment without a write and only posts an exact explicit test confirmation', async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(json(testQuote)).mockResolvedValueOnce(json(testQuote))
    .mockResolvedValueOnce(json({ ...testQuote, outcome: 'travel_cancellation_simulated' }, 201));
  vi.stubGlobal('fetch', fetcher);
  render(<OperationalVisitClockStatus status="on_my_way" elapsedMinutes={3} cancellationRehearsalReference="fictional-visit" />);
  expect(fetcher).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Preview a test cancellation' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Keep my appointment' }));
  expect(fetcher).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: 'Preview a test cancellation' }));
  expect(await screen.findByText('3 completed travel minutes · $3')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Confirm test cancellation' }));
  await screen.findByText('Test cancellation saved. The appointment was not canceled and no payment was taken.');
  expect(fetcher).toHaveBeenLastCalledWith('/api/visit-requests/operational/receipt/fictional-visit', expect.objectContaining({
    method: 'POST', body: JSON.stringify({ action: 'simulate_travel_cancellation', confirmNoCharge: true,
      revision: 4, travelMinutes: 3, travelCents: 300 }),
  }));
});

it('requires a fresh review after the displayed test amount goes stale and never posts again on its own', async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(json(testQuote)).mockResolvedValueOnce(json({}, 409))
    .mockResolvedValueOnce(json({ ...testQuote, travelMinutes: 4, travelCents: 400 }));
  vi.stubGlobal('fetch', fetcher);
  render(<OperationalVisitClockStatus status="on_my_way" elapsedMinutes={3} cancellationRehearsalReference="fictional-visit" />);
  fireEvent.click(screen.getByRole('button', { name: 'Preview a test cancellation' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Confirm test cancellation' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Reload the test estimate before confirming.');
  expect(screen.queryByRole('button', { name: 'Confirm test cancellation' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Reload test estimate' }));
  expect(await screen.findByText('4 completed travel minutes · $4')).toBeVisible();
  expect(fetcher.mock.calls.filter(([, request]) => request.method === 'POST')).toHaveLength(1);
});
