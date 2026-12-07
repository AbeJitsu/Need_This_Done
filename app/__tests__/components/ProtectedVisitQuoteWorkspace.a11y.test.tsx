import { afterEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import ProtectedVisitQuoteWorkspace from '@/components/dashboard/ProtectedVisitQuoteWorkspace';

const reference = '00000000-0000-4000-8000-000000000001';
const base = { reference, testMode: true };
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });

afterEach(() => vi.unstubAllGlobals());

it('reviews the request and saves a manual drive quote against the refreshed revision', async () => {
  const fetch = vi.fn()
    .mockResolvedValueOnce(json({ ...base, revision: 0, state: 'received' }))
    .mockResolvedValueOnce(json({ state: 'under_review', revision: 1, testMode: true }))
    .mockResolvedValueOnce(json({ ...base, revision: 1, state: 'under_review' }))
    .mockResolvedValueOnce(json({ state: 'under_review', revision: 2, testMode: true, proposed: true }))
    .mockResolvedValueOnce(json({ ...base, revision: 2, state: 'under_review', quote: {
      id: '00000000-0000-4000-8000-000000000002', start: '2027-01-04T15:00:00.000Z',
      travelMinutes: 15, workMinutes: 30, travelCents: 1500, workCents: 3000,
    } }));
  vi.stubGlobal('fetch', fetch);
  render(<ProtectedVisitQuoteWorkspace decisionsEnabled />);
  fireEvent.click(await screen.findByRole('button', { name: 'Review request' }));
  const date = await screen.findByLabelText('Visit date');
  fireEvent.change(date, { target: { value: '2027-01-04' } });
  fireEvent.change(screen.getByLabelText('Start time (Eastern)'), { target: { value: '10:00' } });
  fireEvent.change(screen.getByLabelText(/Estimated drive to customer/), { target: { value: '15' } });
  fireEvent.submit(date.closest('form')!);
  expect(await screen.findByText(/Quote saved\. No time was booked/)).toBeDefined();
  expect(await screen.findByText(/Travel \$15 \(15 min\).*Work \$30/)).toBeDefined();
  expect(fetch).toHaveBeenNthCalledWith(2, '/api/visit-requests/existing-rehearsal/review', expect.objectContaining({
    body: JSON.stringify({ action: 'review', revision: 0 }),
  }));
  expect(fetch).toHaveBeenNthCalledWith(4, '/api/visit-requests/existing-rehearsal/review', expect.objectContaining({
    body: JSON.stringify({ action: 'propose', revision: 1, date: '2027-01-04', time: '10:00', quotedTravelMinutes: 15 }),
  }));
});

it('offers no writes when the private rehearsal is read-only', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({ ...base, revision: 0, state: 'received' })));
  render(<ProtectedVisitQuoteWorkspace decisionsEnabled={false} />);
  expect(await screen.findByText('Changes are disabled for this test.')).toBeDefined();
  expect(screen.queryByRole('button', { name: 'Review request' })).toBeNull();
});

it('saves test limits separately for a booked visit and waits for agreement', async () => {
  const booked = { ...base, revision: 5, state: 'accepted', decision: { status: 'booked', start: '2027-01-04T15:00:00.000Z' } };
  const fetch = vi.fn().mockResolvedValueOnce(json(booked))
    .mockResolvedValueOnce(json({ state: 'accepted', revision: 6, offered: true, testMode: true }))
    .mockResolvedValueOnce(json({ ...booked, revision: 6, terms: {
      approvalRevision: 6, estimateMinutes: { travel: 15, work: 30 }, capMinutes: { travel: 20, work: 45 }, recorded: false,
    } }));
  vi.stubGlobal('fetch', fetch);
  render(<ProtectedVisitQuoteWorkspace decisionsEnabled />);
  const travel = await screen.findByLabelText('Maximum travel minutes');
  fireEvent.change(travel, { target: { value: '20' } });
  fireEvent.change(screen.getByLabelText('Maximum work minutes'), { target: { value: '45' } });
  fireEvent.submit(travel.closest('form')!);
  expect(await screen.findByText('Waiting for the customer to agree to the test limits.')).toBeDefined();
  expect(fetch).toHaveBeenNthCalledWith(2, '/api/visit-requests/existing-rehearsal/review', expect.objectContaining({
    body: JSON.stringify({ action: 'offer_terms', revision: 5, caps: { travel: 20, work: 45 } }),
  }));
});

it('starts the agreed test timer from Operations and sends only a step and revision', async () => {
  const booked = { ...base, revision: 7, state: 'accepted', decision: { status: 'booked', start: '2027-01-04T15:00:00.000Z' },
    terms: { approvalRevision: 6, estimateMinutes: { travel: 15, work: 30 }, capMinutes: { travel: 20, work: 45 }, recorded: true } };
  const ready = { stage: 'ready', paused: false, contactByMs: null, endedAtMs: null, contactExpired: false,
    travelSeconds: 0, onSiteSeconds: 0, elapsedSeconds: 0, sampledAtMs: 1000 };
  const fetch = vi.fn()
    .mockResolvedValueOnce(json({ ...booked, meter: { status: null, elapsedSeconds: 0, operator: ready } }))
    .mockResolvedValueOnce(json({ stage: 'travel', revision: 8, testMode: true }))
    .mockResolvedValueOnce(json({ ...booked, revision: 8, meter: { status: 'on_my_way', elapsedSeconds: 0,
      operator: { ...ready, stage: 'travel' } } }));
  vi.stubGlobal('fetch', fetch);
  render(<ProtectedVisitQuoteWorkspace decisionsEnabled />);
  fireEvent.click(await screen.findByRole('button', { name: 'On my way' }));
  expect(await screen.findByRole('button', { name: 'Arrived' })).toBeDefined();
  expect(fetch).toHaveBeenNthCalledWith(2, '/api/visit-requests/existing-rehearsal/meter', expect.objectContaining({
    body: JSON.stringify({ step: 'depart', revision: 7 }),
  }));
});

it('uses a separate confirmation before ending the test timer', async () => {
  const booked = { ...base, revision: 12, state: 'accepted', decision: { status: 'booked', start: '2027-01-04T15:00:00.000Z' } };
  const active = { ...booked, meter: { status: 'with_customer', elapsedSeconds: 300,
    operator: { stage: 'with_customer', paused: false, contactByMs: null, endedAtMs: null, contactExpired: false,
      travelSeconds: 120, onSiteSeconds: 180, elapsedSeconds: 300, sampledAtMs: 900_000 } } };
  const fetch = vi.fn().mockResolvedValueOnce(json(active))
    .mockResolvedValueOnce(json({ stage: 'checked_out', revision: 13, testMode: true }))
    .mockResolvedValueOnce(json({ ...booked, revision: 13, meter: { status: 'visit_ended', elapsedSeconds: 300,
      checkout: { travelMinutes: 2, onSiteMinutes: 3, travelCents: 200, onSiteCents: 300, totalCents: 500 } } }));
  vi.stubGlobal('fetch', fetch);
  render(<ProtectedVisitQuoteWorkspace decisionsEnabled />);
  fireEvent.click(await screen.findByRole('button', { name: 'Check out' }));
  expect(screen.getByRole('group', { name: 'Review test checkout' })).toBeDefined();
  expect(fetch).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: 'Keep visit open' }));
  expect(screen.queryByRole('group', { name: 'Review test checkout' })).toBeNull();
  expect(fetch).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: 'Check out' }));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm test checkout' }));
  expect(await screen.findByRole('heading', { name: 'Test checkout summary' })).toBeDefined();
  expect(fetch).toHaveBeenNthCalledWith(2, '/api/visit-requests/existing-rehearsal/meter', expect.objectContaining({
    body: JSON.stringify({ step: 'checkout', revision: 12, confirmCheckout: true }),
  }));
});

it('lets the owner wait for and refresh into the customer’s new test request without writing', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(json({}, 404))
    .mockResolvedValueOnce(json({ ...base, revision: 0, state: 'received',
      requestSummary: { goal: 'Organize one fictional shelf', estimatedMinutes: 30 } }));
  vi.stubGlobal('fetch', fetch);
  render(<ProtectedVisitQuoteWorkspace decisionsEnabled />);
  expect(await screen.findByText(/Waiting for the customer/)).toBeDefined();
  fireEvent.click(screen.getByRole('button', { name: 'Refresh test request' }));
  expect(await screen.findByRole('button', { name: 'Review request' })).toBeDefined();
  expect(screen.getByText('Organize one fictional shelf')).toBeDefined();
  expect(screen.getByText('30 min')).toBeDefined();
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(fetch).toHaveBeenLastCalledWith('/api/visit-requests/existing-rehearsal',
    expect.objectContaining({ cache: 'no-store' }));
});

it('shows whether a time fits without saving the draft or changing the request', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(json({ ...base, revision: 1, state: 'under_review' }))
    .mockResolvedValueOnce(json({ checked: true, revision: 1, testMode: true }));
  vi.stubGlobal('fetch', fetch);
  render(<ProtectedVisitQuoteWorkspace decisionsEnabled />);
  const date = await screen.findByLabelText('Visit date');
  fireEvent.change(date, { target: { value: '2027-01-04' } });
  fireEvent.change(screen.getByLabelText('Start time (Eastern)'), { target: { value: '10:00' } });
  fireEvent.change(screen.getByLabelText(/Estimated drive to customer/), { target: { value: '15' } });
  const button = screen.getByRole('button', { name: 'Check time without saving' });
  fireEvent(date.closest('form')!, new SubmitEvent('submit', { submitter: button, cancelable: true, bubbles: true }));
  expect(await screen.findByText(/This time fits right now. Nothing was saved/)).toBeDefined();
  expect(fetch).toHaveBeenLastCalledWith('/api/visit-requests/existing-rehearsal/review', expect.objectContaining({
    body: JSON.stringify({ action: 'propose', revision: 1, date: '2027-01-04', time: '10:00', quotedTravelMinutes: 15, checkOnly: true }),
  }));
  fireEvent.change(screen.getByLabelText('Start time (Eastern)'), { target: { value: '11:00' } });
  expect(screen.queryByText(/This time fits right now/)).toBeNull();
});

it('keeps the quote form open for a different day when availability changed', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(json({ ...base, revision: 1, state: 'under_review' }))
    .mockResolvedValueOnce(json({ reason: 'slot_unavailable' }, 409));
  vi.stubGlobal('fetch', fetch);
  render(<ProtectedVisitQuoteWorkspace decisionsEnabled />);
  const date = await screen.findByLabelText('Visit date');
  fireEvent.change(date, { target: { value: '2027-01-04' } });
  fireEvent.change(screen.getByLabelText('Start time (Eastern)'), { target: { value: '10:00' } });
  fireEvent.change(screen.getByLabelText(/Estimated drive to customer/), { target: { value: '15' } });
  fireEvent.submit(date.closest('form')!);
  expect((await screen.findByRole('alert')).textContent).toMatch(/Choose another day.*Nothing was booked/);
  expect((screen.getByLabelText('Start time (Eastern)') as HTMLInputElement).value).toBe('10:00');
  expect(fetch).toHaveBeenCalledTimes(2);
});

it('previews the travel and work total before saving, without billing the break', async () => {
  const fetch = vi.fn().mockResolvedValue(json({ ...base, revision: 1, state: 'under_review',
    requestSummary: { goal: 'Organize one fictional shelf', estimatedMinutes: 30 } }));
  vi.stubGlobal('fetch', fetch);
  render(<ProtectedVisitQuoteWorkspace decisionsEnabled />);
  const drive = await screen.findByLabelText(/Estimated drive to customer/);
  expect(screen.queryByText('Estimated total')).toBeNull();
  fireEvent.change(drive, { target: { value: '15' } });
  expect(screen.getByText('$15 (15 min)')).toBeDefined();
  expect(screen.getByText('$30 (30 min)')).toBeDefined();
  expect(screen.getByText('$45')).toBeDefined();
  expect(screen.getByText(/30-minute break.*isn’t charged/)).toBeDefined();
  fireEvent.change(drive, { target: { value: '0' } });
  expect(screen.getByText('$0 (0 min)')).toBeDefined();
  expect(screen.getByText('$30')).toBeDefined();
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('shows a pending request without releasing the booking or offering new limits', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({ ...base, revision: 5, state: 'accepted',
    decision: { status: 'booked', start: '2027-01-04T15:00:00.000Z' }, requestChange: { pending: 'reschedule' } })));
  render(<ProtectedVisitQuoteWorkspace decisionsEnabled />);
  expect(await screen.findByText(/Reschedule requested.*original time is still booked/)).toBeDefined();
  expect(screen.queryByRole('button', { name: 'Save test limits' })).toBeNull();
});

it('explicitly approves a pending cancellation and shows the saved released time', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(json({ ...base, revision: 5, state: 'accepted',
    decision: { status: 'booked', start: '2027-01-04T15:00:00.000Z' }, requestChange: { pending: 'cancel' } }))
    .mockResolvedValueOnce(json({ testMode: true, revision: 6, state: 'canceled', resolved: 'canceled' }))
    .mockResolvedValueOnce(json({ ...base, revision: 6, state: 'canceled' }));
  vi.stubGlobal('fetch', fetch);
  render(<ProtectedVisitQuoteWorkspace decisionsEnabled />);
  fireEvent.click(await screen.findByRole('button', { name: 'Approve cancellation (test)' }));
  expect(await screen.findByText('Test visit canceled. The time was released.')).toBeDefined();
  expect(screen.queryByRole('button', { name: 'Approve cancellation (test)' })).toBeNull();
  expect(fetch).toHaveBeenNthCalledWith(2, '/api/visit-requests/existing-rehearsal/review', expect.objectContaining({
    body: JSON.stringify({ action: 'resolve_change', revision: 5, kind: 'cancel', resolution: 'cancel_booking' }),
  }));
});

it('offers no cancellation control when the customer asked for a new time', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({ ...base, revision: 5, state: 'accepted',
    decision: { status: 'booked', start: '2027-01-04T15:00:00.000Z' }, requestChange: { pending: 'reschedule' } })));
  render(<ProtectedVisitQuoteWorkspace decisionsEnabled />);
  expect(await screen.findByRole('button', { name: 'Keep original time' })).toBeDefined();
  expect(screen.queryByRole('button', { name: 'Approve cancellation (test)' })).toBeNull();
});
