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
