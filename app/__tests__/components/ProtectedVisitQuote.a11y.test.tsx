import { afterEach, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import ProtectedVisitQuote from '@/components/public/ProtectedVisitQuote';
import CalmerQuoteRequest from '@/components/public/CalmerQuoteRequest';
import { protectedVisitRefreshMs, protectedVisitWaitingRefreshMs } from '@/hooks/useProtectedVisitReceipt';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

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
  expect(screen.getByText('$45')).toBeDefined();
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

it('shows test estimates and caps, requiring a separate checked customer agreement', async () => {
  const booked = { reference, revision: 6, testMode: true, state: 'accepted', decision: { status: 'booked', start: quote.start } };
  const terms = { approvalRevision: 6, recorded: false,
    estimateMinutes: { travel: 15, work: 30 }, capMinutes: { travel: 20, work: 45 } };
  const fetch = vi.fn().mockResolvedValueOnce(json({ ...booked, terms }))
    .mockResolvedValueOnce(json({ recorded: true, testMode: true }))
    .mockResolvedValueOnce(json({ ...booked, revision: 7, terms: { ...terms, recorded: true },
      meter: { status: null, elapsedSeconds: 0 } }));
  vi.stubGlobal('fetch', fetch);
  render(<ProtectedVisitQuote decisionsEnabled />);
  expect(await screen.findByText(/65.*20 travel min/)).toBeDefined();
  const save = screen.getByRole('button', { name: 'Save test payment consent' });
  expect((save as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('checkbox', { name: 'I agree to these test payment terms.' }));
  fireEvent.click(save);
  expect(await screen.findByText('Test payment consent saved. No card or payment was collected.')).toBeDefined();
  expect(await screen.findByText('Waiting for Abe to head out.')).toBeDefined();
  expect(fetch).toHaveBeenNthCalledWith(2, '/api/visit-requests/existing-rehearsal/consent', expect.objectContaining({
    body: JSON.stringify({ revision: 6, approvalRevision: 6, agreed: true }),
  }));
});

it('shows itemized checkout to the customer without controls or a charge', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({ reference, revision: 13, testMode: true, state: 'accepted',
    decision: { status: 'booked', start: quote.start }, meter: { status: 'visit_ended', elapsedSeconds: 2400,
      checkout: { travelMinutes: 15, onSiteMinutes: 25, travelCents: 1500, onSiteCents: 2500, totalCents: 4000 } } })));
  render(<ProtectedVisitQuote decisionsEnabled />);
  expect(await screen.findByRole('heading', { name: 'Test checkout summary' })).toBeDefined();
  expect(screen.getByText('25 min · $25.00')).toBeDefined();
  expect(screen.queryByRole('button', { name: 'Check out' })).toBeNull();
  const nextVisit = screen.getByRole('link', { name: 'Choose a date and time' });
  expect(nextVisit.getAttribute('href')).toBe('/booking#quote-date');
  render(<CalmerQuoteRequest />);
  expect(screen.getByLabelText('Preferred date (optional)').id).toBe(new URL(nextVisit.getAttribute('href')!, 'http://localhost').hash.slice(1));
  expect(screen.getByLabelText('Preferred time')).toBeDefined();
});

it('saves optional rating and labor-only test tip independently after completion', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(json({ reference, revision: 13, testMode: true, state: 'accepted',
    decision: { status: 'booked', start: quote.start }, meter: { status: 'visit_ended', elapsedSeconds: 2400,
      checkout: { travelMinutes: 15, onSiteMinutes: 25, travelCents: 1500, onSiteCents: 2500, totalCents: 4000 } } }))
    .mockResolvedValueOnce(json({ rating: 'happy', testMode: true }, 201))
    .mockResolvedValueOnce(json({ tip: { percent: 25, cents: 625 }, revision: 15, testMode: true }, 201));
  vi.stubGlobal('fetch', fetch);
  render(<ProtectedVisitQuote decisionsEnabled />);
  fireEvent.click(await screen.findByRole('button', { name: 'Happy' }));
  expect(await screen.findByText('Thanks for your feedback: Happy.')).toBeDefined();
  fireEvent.click(screen.getByText('Optional tip (test only)'));
  expect(screen.getByText('25% ($6.25)')).toBeDefined();
  expect(fetch).toHaveBeenLastCalledWith('/api/visit-requests/existing-rehearsal/feedback', expect.objectContaining({
    body: JSON.stringify({ revision: 13, rating: 'happy' }),
  }));
  fireEvent.click(screen.getByRole('radio', { name: '25% ($6.25)' }));
  fireEvent.click(screen.getByRole('button', { name: 'Save test tip choice' }));
  expect(await screen.findByText('Test tip saved: $6.25. No payment was taken.')).toBeDefined();
  expect(screen.getByRole('link', { name: 'Choose a date and time' })).toBeDefined();
  expect(fetch).toHaveBeenLastCalledWith('/api/visit-requests/existing-rehearsal/feedback', expect.objectContaining({
    body: JSON.stringify({ revision: 14, tipPercent: 25 }),
  }));
});

it('does not offer rating or tips for a no-answer checkout', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({ reference, revision: 10, testMode: true, state: 'accepted',
    decision: { status: 'booked', start: quote.start }, meter: { status: 'no_answer', elapsedSeconds: 2100,
      checkout: { outcome: 'no_answer', travelMinutes: 15, onSiteMinutes: 20,
        travelCents: 1500, onSiteCents: 2000, totalCents: 3500 } } })));
  render(<ProtectedVisitQuote decisionsEnabled />);
  expect(await screen.findByRole('heading', { name: 'No-answer summary (test)' })).toBeDefined();
  expect(screen.queryByText('Optional tip (test only)')).toBeNull();
  expect(screen.queryByRole('link', { name: 'Choose a date and time' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Happy' })).toBeNull();
});

it('starts a missing pinned request without sending customer details and shows its saved receipt', async () => {
  const fetch = vi.fn()
    .mockResolvedValueOnce(json({}, 404))
    .mockResolvedValueOnce(json({ reference, testMode: true }, 201))
    .mockResolvedValueOnce(json({ reference, revision: 0, testMode: true, state: 'received' }));
  vi.stubGlobal('fetch', fetch);
  render(<ProtectedVisitQuote decisionsEnabled />);
  fireEvent.click(await screen.findByRole('button', { name: 'Submit fictional test request' }));
  expect(await screen.findByText(/Test request received/)).toBeDefined();
  expect(fetch).toHaveBeenNthCalledWith(2, '/api/visit-requests/existing-rehearsal/intake',
    { method: 'POST', cache: 'no-store' });
  expect(screen.queryByRole('button', { name: 'Submit fictional test request' })).toBeNull();
});

it.each([[404, false], [503, true]])('hides intake on response %s with writes enabled: %s', async (status, enabled) => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({}, status)));
  render(<ProtectedVisitQuote decisionsEnabled={enabled} />);
  expect((await screen.findByRole('alert')).textContent).toMatch(/unavailable/);
  expect(screen.queryByRole('button', { name: 'Submit fictional test request' })).toBeNull();
});

it('refreshes from declined to a replacement quote without reloading the page', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(json({ reference, revision: 3, testMode: true,
    state: 'under_review', decision: { status: 'declined' } }))
    .mockResolvedValueOnce(json({ ...receipt, revision: 4 }));
  vi.stubGlobal('fetch', fetch);
  render(<ProtectedVisitQuote decisionsEnabled />);
  expect(await screen.findByText(/You declined this time/)).toBeDefined();
  fireEvent.click(screen.getByRole('button', { name: 'Check for a reply' }));
  expect(await screen.findByRole('button', { name: 'Book this time' })).toBeDefined();
  expect(fetch).toHaveBeenCalledTimes(2);
});

it('refreshes from booked to the test terms without reloading the page', async () => {
  const booked = { reference, revision: 5, testMode: true, state: 'accepted', decision: { status: 'booked', start: quote.start } };
  const fetch = vi.fn().mockResolvedValueOnce(json(booked)).mockResolvedValueOnce(json({ ...booked, revision: 6,
    terms: { approvalRevision: 6, recorded: false, estimateMinutes: { travel: 15, work: 30 }, capMinutes: { travel: 20, work: 45 } } }));
  vi.stubGlobal('fetch', fetch);
  render(<ProtectedVisitQuote decisionsEnabled />);
  expect(await screen.findByText('Waiting for Abe to send the test limits.')).toBeDefined();
  fireEvent.click(screen.getByRole('button', { name: 'Refresh visit status' }));
  expect(await screen.findByRole('checkbox', { name: 'I agree to these test payment terms.' })).toBeDefined();
});

it('picks up a quote in the visible customer tab and stops if access is lost', async () => {
  vi.useFakeTimers();
  try {
    const visible = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    const fetch = vi.fn().mockResolvedValueOnce(json({ reference, revision: 1, testMode: true, state: 'under_review' }))
      .mockResolvedValueOnce(json({ ...receipt, revision: 2 }))
      .mockResolvedValueOnce(json({}, 404));
    vi.stubGlobal('fetch', fetch);
    await act(async () => { render(<ProtectedVisitQuote decisionsEnabled />); });
    expect(screen.getByText('Abe hasn’t proposed a time yet.')).toBeDefined();
    const tick = () => act(async () => { await vi.advanceTimersByTimeAsync(protectedVisitWaitingRefreshMs); });
    await tick();
    expect(fetch).toHaveBeenCalledTimes(1);
    visible.mockReturnValue('visible');
    await tick();
    expect(screen.getByRole('button', { name: 'Book this time' })).toBeDefined();
    await tick();
    expect(screen.queryByRole('button', { name: 'Book this time' })).toBeNull();
    await tick();
    expect(fetch).toHaveBeenCalledTimes(3);
  } finally {
    vi.restoreAllMocks();
    vi.useRealTimers();
  }
});

it('follows saved active time through pause and stops checking after checkout', async () => {
  vi.useFakeTimers();
  try {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    const booked = { reference, revision: 7, testMode: true, state: 'accepted', decision: { status: 'booked', start: quote.start } };
    const fetch = vi.fn()
      .mockResolvedValueOnce(json({ ...booked, meter: { status: 'on_my_way', elapsedSeconds: 15,
        runningEstimate: { travelCents: 0, onSiteCents: 0, totalCents: 0, travelAtLimit: false, onSiteAtLimit: false } } }))
      .mockResolvedValueOnce(json({}, 503))
      .mockResolvedValueOnce(json({ ...booked, revision: 8, meter: { status: 'paused', elapsedSeconds: 37 } }))
      .mockResolvedValueOnce(json({ ...booked, revision: 9, meter: { status: 'visit_ended', elapsedSeconds: 42,
        checkout: { travelMinutes: 1, onSiteMinutes: 1, travelCents: 100, onSiteCents: 100, totalCents: 200 } } }));
    vi.stubGlobal('fetch', fetch);
    await act(async () => { render(<ProtectedVisitQuote decisionsEnabled />); });
    expect(screen.getByText('Elapsed: 0 min 15 sec.')).toBeDefined();
    expect(screen.getByText('Test total so far:')).toBeDefined();
    const next = () => act(async () => { await vi.advanceTimersByTimeAsync(protectedVisitRefreshMs); });
    await next();
    expect(screen.getByText(/Showing your last saved update/)).toBeDefined();
    expect(screen.getByText('Elapsed: 0 min 15 sec.')).toBeDefined();
    await next();
    expect(screen.getByText('Elapsed: 0 min 37 sec.')).toBeDefined();
    expect(screen.queryByText(/Showing your last saved update/)).toBeNull();
    await next();
    expect(screen.getByRole('heading', { name: 'Test checkout summary' })).toBeDefined();
    await next();
    expect(fetch).toHaveBeenCalledTimes(4);
  } finally {
    vi.restoreAllMocks();
    vi.useRealTimers();
  }
});

it('checks for departure after agreement without the customer refreshing', async () => {
  vi.useFakeTimers();
  try {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    const booked = { reference, revision: 7, testMode: true, state: 'accepted', decision: { status: 'booked', start: quote.start } };
    const fetch = vi.fn()
      .mockResolvedValueOnce(json({ ...booked, meter: { status: null, elapsedSeconds: 0 } }))
      .mockResolvedValueOnce(json({ ...booked, revision: 8, meter: { status: 'on_my_way', elapsedSeconds: 5 } }));
    vi.stubGlobal('fetch', fetch);
    await act(async () => { render(<ProtectedVisitQuote decisionsEnabled />); });
    expect(screen.getByText('Waiting for Abe to head out.')).toBeDefined();
    await act(async () => { await vi.advanceTimersByTimeAsync(protectedVisitWaitingRefreshMs - 1); });
    expect(fetch).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(screen.getByText('On the way')).toBeDefined();
    expect(screen.getByText('Elapsed: 0 min 5 sec.')).toBeDefined();
  } finally {
    vi.restoreAllMocks();
    vi.useRealTimers();
  }
});

it('asks for cancellation without sending private IDs and explains that the visit stays booked', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(json({ reference, revision: 5, testMode: true, state: 'accepted',
    decision: { status: 'booked', start: quote.start }, requestChange: { pending: null } }))
    .mockResolvedValueOnce(json({ pending: 'cancel', testMode: true }, 201))
    .mockResolvedValueOnce(json({ reference, revision: 5, testMode: true, state: 'accepted',
      decision: { status: 'booked', start: quote.start }, requestChange: { pending: 'cancel' } }));
  vi.stubGlobal('fetch', fetch);
  render(<ProtectedVisitQuote decisionsEnabled />);
  fireEvent.click(await screen.findByText('Need to change this visit?'));
  fireEvent.click(screen.getByRole('button', { name: 'Request cancellation (test)' }));
  expect(await screen.findByText(/Cancellation requested.*still confirmed/)).toBeDefined();
  expect(fetch).toHaveBeenNthCalledWith(2, '/api/visit-requests/existing-rehearsal/decide', expect.objectContaining({
    body: JSON.stringify({ action: 'request_change', revision: 5, kind: 'cancel' }),
  }));
});
