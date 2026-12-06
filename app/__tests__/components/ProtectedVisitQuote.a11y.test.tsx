import { afterEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import ProtectedVisitQuote from '@/components/public/ProtectedVisitQuote';

const reference = '00000000-0000-4000-8000-000000000001';
const quote = { id: '00000000-0000-4000-8000-000000000002', start: '2027-01-04T15:00:00.000Z',
  travelCents: 1500, travelMinutes: 15, workCents: 3000, workMinutes: 30 };
const receipt = { reference, revision: 2, testMode: true, state: 'under_review', quote };
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });

afterEach(() => vi.unstubAllGlobals());

it('shows the quote and posts the exact revision and proposal without a visit ID', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(json(receipt)).mockResolvedValueOnce(json({ booked: true }));
  vi.stubGlobal('fetch', fetch);
  render(<ProtectedVisitQuote decisionsEnabled />);
  expect(await screen.findByText('$15 (15 min)')).toBeDefined();
  expect(screen.getByText('$30 (30 min)')).toBeDefined();
  fireEvent.click(screen.getByRole('button', { name: 'Book this time' }));
  expect(await screen.findByText('Booked (test). No payment was collected.')).toBeDefined();
  expect(fetch).toHaveBeenLastCalledWith('/api/visit-requests/existing-rehearsal/decide', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ suggestionId: quote.id, revision: 2, action: 'book' }),
  });
});

it('shows a saved decision after reload without offering a second booking', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({ reference, revision: 3, testMode: true, state: 'accepted',
    decision: { status: 'booked', start: quote.start } })));
  render(<ProtectedVisitQuote decisionsEnabled />);
  expect(await screen.findByText(/Booked \(test\):/)).toBeDefined();
  expect(screen.queryByRole('button', { name: 'Book this time' })).toBeNull();
});

it('keeps a read-only quote free of decision controls', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(receipt)));
  render(<ProtectedVisitQuote decisionsEnabled={false} />);
  expect(await screen.findByText('Booking is disabled for this test.')).toBeDefined();
  expect(screen.queryByRole('button', { name: 'Decline' })).toBeNull();
});

it('offers another-time follow-up without booking a slot that became unavailable', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(json(receipt))
    .mockResolvedValueOnce(json({ reason: 'slot_unavailable' }, 409))
    .mockResolvedValueOnce(json({ reply: 'different' }));
  vi.stubGlobal('fetch', fetch);
  render(<ProtectedVisitQuote decisionsEnabled />);
  fireEvent.click(await screen.findByRole('button', { name: 'Book this time' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Ask for another time' }));
  expect(await screen.findByText('You asked Abe for another time. Nothing was booked.')).toBeDefined();
  expect(fetch).toHaveBeenLastCalledWith('/api/visit-requests/existing-rehearsal/decide', expect.objectContaining({
    body: JSON.stringify({ suggestionId: quote.id, revision: 2, action: 'decline' }),
  }));
});
