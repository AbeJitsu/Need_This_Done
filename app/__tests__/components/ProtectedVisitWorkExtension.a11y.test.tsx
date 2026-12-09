import { afterEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import ProtectedVisitWorkExtension from '@/components/public/ProtectedVisitWorkExtension';
import ProtectedVisitQuote from '@/components/public/ProtectedVisitQuote';

const proposalId = '00000000-0000-4000-8000-000000000001';
const proposal = { proposalId, approvalRevision: 3, previousWorkCapMinutes: 30,
  nextWorkCapMinutes: 40, extraMaximumCents: 1000, revision: 5 };
const url = '/api/visit-requests/existing-rehearsal/work-extension';
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });
afterEach(() => vi.unstubAllGlobals());

it('posts the exact private test owner revision and total work minutes, without exposing identifiers', async () => {
  const fetch = vi.fn().mockResolvedValue(json({ status: 'proposed', revision: 6, testMode: true }));
  vi.stubGlobal('fetch', fetch);
  const onSaved = vi.fn();
  render(<ProtectedVisitWorkExtension role="owner" revision={5} capMinutes={30} disabled={false} onSaved={onSaved} />);
  fireEvent.change(screen.getByLabelText('New total work minutes'), { target: { value: '40' } });
  fireEvent.click(screen.getByRole('button', { name: 'Offer extra work time (test)' }));
  expect(await screen.findByText(/Test offer saved/)).toBeDefined();
  expect(fetch).toHaveBeenCalledExactlyOnceWith(url, expect.objectContaining({
    method: 'POST', body: JSON.stringify({ action: 'propose', nextWorkCapMinutes: 40, revision: 5 }),
  }));
  expect(onSaved).toHaveBeenCalledOnce();
});

it.each(['accept', 'decline'] as const)('uses the saved terms and revision to %s, then removes the controls', async decision => {
  const fetch = vi.fn().mockResolvedValueOnce(json({ proposal, testMode: true }))
    .mockResolvedValueOnce(json({ status: decision, revision: 6, testMode: true }));
  vi.stubGlobal('fetch', fetch);
  const onSaved = vi.fn();
  render(<ProtectedVisitWorkExtension role="customer" revision={5} disabled={false} onSaved={onSaved} />);
  expect(await screen.findByText(/10 extra work minutes \(40 total\).*\$10/)).toBeDefined();
  fireEvent.click(screen.getByRole('button', { name: new RegExp('^' + decision + ' extra work time', 'i') }));
  await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
  expect(fetch).toHaveBeenLastCalledWith(url, expect.objectContaining({ method: 'POST', body: JSON.stringify({
    action: 'decide', proposalId, approvalRevision: 3, decision, revision: 5,
  }) }));
  expect(screen.queryByRole('button', { name: /extra work time/ })).toBeNull();
  expect(screen.getByText(/won’t change the booking, timer, work limit, or charges/)).toBeDefined();
});

it('hides both decisions for read-only access', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({ proposal, testMode: true })));
  render(<ProtectedVisitWorkExtension role="customer" revision={5} disabled onSaved={vi.fn()} />);
  expect(await screen.findByText(/10 extra work minutes/)).toBeDefined();
  expect(screen.queryByRole('button', { name: /extra work time/ })).toBeNull();
});

it('does not show stale proposal controls', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({ proposal: { ...proposal, revision: 4 }, testMode: true })));
  render(<ProtectedVisitWorkExtension role="customer" revision={5} disabled={false} onSaved={vi.fn()} />);
  expect(await screen.findByText(/Couldn’t verify whether/)).toBeDefined();
  expect(screen.queryByRole('button', { name: /extra work time/ })).toBeNull();
});

it('never fetches an offer from the default-off customer appointment screen', async () => {
  const fetch = vi.fn().mockResolvedValue(json({ reference: proposalId, revision: 5, testMode: true,
    state: 'accepted', decision: { status: 'booked', start: '2027-01-01T15:00:00.000Z' },
    meter: { status: 'with_customer', elapsedSeconds: 100 } }));
  vi.stubGlobal('fetch', fetch);
  render(<ProtectedVisitQuote decisionsEnabled />);
  expect(await screen.findByText(/Booked \(test\)/)).toBeDefined();
  expect(fetch.mock.calls.map(call => call[0])).not.toContain(url);
});
