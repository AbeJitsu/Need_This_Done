import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import Page from '@/app/admin/operations/schedule/page';

const fakes = vi.hoisted(() => ({
  owner: vi.fn(), pilot: vi.fn(), change: vi.fn(), queue: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('not found'); } }));
vi.mock('@/lib/operator-access', () => ({ requireOperator: fakes.owner }));
vi.mock('@/lib/visit-request-pilot', () => ({ visitRequestPilotSettings: fakes.pilot }));
vi.mock('@/lib/operational-visit-change', () => ({ operationalVisitChangeSettings: fakes.change }));
vi.mock('@/lib/owner-operational-change-queue', () => ({ readOwnerOperationalChangeQueue: fakes.queue }));
vi.mock('@/lib/operational-visit-clock', () => ({ operationalOwnerClockSettings: () => null }));
vi.mock('@/lib/owner-visit-request-queue', () => ({ operationalOwnerInboxSettings: () => null }));
vi.mock('@/lib/owner-operational-checkout-summary', () => ({ operationalOwnerCheckoutSettings: () => null }));

const owner = '00000000-0000-4000-8000-000000000001';
const props = { searchParams: Promise.resolve({ date: 'invalid-date' }) };
afterEach(() => { cleanup(); vi.resetAllMocks(); });

it('does not read pending requests for a different operator', async () => {
  fakes.pilot.mockReturnValue({ ownerId: owner });
  fakes.owner.mockResolvedValue({ id: 'different' });
  await expect(Page(props)).rejects.toThrow('not found');
  expect(fakes.queue).not.toHaveBeenCalled();
});

it('shows upcoming change links even before selecting a valid schedule date', async () => {
  fakes.pilot.mockReturnValue({ ownerId: owner });
  fakes.owner.mockResolvedValue({ id: owner });
  fakes.change.mockReturnValue({ ownerId: owner });
  fakes.queue.mockResolvedValue({ items: [
    { reference: 'visit-one', kind: 'reschedule', startsAt: '2026-12-12T16:00:00Z' },
    { reference: 'visit-two', kind: 'cancel', startsAt: '2026-12-12T19:00:00Z' },
  ], hasMore: true });
  render(await Page(props));
  expect(screen.getByRole('heading', { name: 'Upcoming appointment changes' })).toBeInTheDocument();
  expect(screen.getByRole('link', { name: /review reschedule request/i }))
    .toHaveAttribute('href', '/admin/operations/visit-requests/visit-one');
  expect(screen.getByRole('link', { name: /review cancellation request/i }))
    .toHaveAttribute('href', '/admin/operations/visit-requests/visit-two');
  expect(screen.getByText(/more requests are waiting/i)).toBeInTheDocument();
});

it('does not render a queue when change controls are gated off', async () => {
  fakes.pilot.mockReturnValue({ ownerId: owner });
  fakes.owner.mockResolvedValue({ id: owner });
  fakes.change.mockReturnValue(null);
  render(await Page(props));
  expect(screen.queryByRole('heading', { name: 'Upcoming appointment changes' })).not.toBeInTheDocument();
  expect(fakes.queue).not.toHaveBeenCalled();
});
