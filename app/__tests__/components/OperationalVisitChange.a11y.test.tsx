import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import OperationalVisitChange from '@/components/public/OperationalVisitChange';
import { visitMeteredRates } from '@/lib/visit-pricing';

const { refresh } = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));
const reference = '00000000-0000-4000-8000-000000000001';
const id = '00000000-0000-4000-8000-000000000002';
const offer = '00000000-0000-4000-8000-000000000003';
const base = { revision: 2, startsAt: '2026-12-10T15:00:00Z', endsAt: '2026-12-10T16:00:00Z',
  pending: null, replacement: null, charge: 'disabled' };
const proposed = { ...base, pending: { id, kind: 'reschedule' }, replacement: {
  id: offer, startsAt: '2026-12-11T15:00:00Z', endsAt: '2026-12-11T16:00:00Z',
  estimateMinutes: { travel: 15, work: 30 }, capMinutes: { travel: 20, work: 60 }, rates: visitMeteredRates,
} };
afterEach(() => { cleanup(); vi.unstubAllGlobals(); refresh.mockClear(); });

it('requests but does not confirm a cancellation', async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json(base))
    .mockResolvedValueOnce(Response.json({ outcome: 'requested', revision: 3, charge: 'disabled' }))
    .mockResolvedValueOnce(Response.json({ ...base, revision: 3, pending: { id, kind: 'cancel' } }));
  vi.stubGlobal('fetch', fetcher);
  render(<OperationalVisitChange reference={reference} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Request cancellation' }));
  expect(screen.getByText(/stays reserved until Abe confirms/)).toBeInTheDocument();
  expect(fetcher).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: 'Send cancellation request' }));
  expect(await screen.findByText(/Cancellation requested/)).toBeInTheDocument();
  expect(JSON.parse(fetcher.mock.calls[1][1].body)).toEqual({ action: 'request', kind: 'cancel', revision: 2 });
});

it('requires explicit acknowledgment for the exact replacement', async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json(proposed))
    .mockResolvedValueOnce(Response.json({ outcome: 'rescheduled', revision: 3, charge: 'disabled' }))
    .mockResolvedValueOnce(Response.json({ ...base, revision: 3, startsAt: proposed.replacement.startsAt, endsAt: proposed.replacement.endsAt }));
  vi.stubGlobal('fetch', fetcher);
  render(<OperationalVisitChange reference={reference} />);
  const button = await screen.findByRole('button', { name: 'Accept new time' });
  expect(button).toBeDisabled();
  expect(screen.getByText(/Estimated total \$45/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(button);
  expect(await screen.findByText(/moved to the new time/)).toBeInTheDocument();
  expect(JSON.parse(fetcher.mock.calls[1][1].body)).toEqual({
    action: 'replace', revision: 2, changeId: id, suggestionId: offer, termsVersion: visitMeteredRates.version,
    acceptNoChargeTerms: true,
  });
  expect(refresh).toHaveBeenCalledOnce();
});

it('locks out stale controls when keeping a time cannot be verified', async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json(proposed)).mockResolvedValueOnce(Response.json({}, { status: 409 }));
  vi.stubGlobal('fetch', fetcher);
  render(<OperationalVisitChange reference={reference} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Keep original time' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not verify');
  expect(screen.queryByRole('button', { name: 'Accept new time' })).not.toBeInTheDocument();
});

it.each([true, false])('allows a complete Eastern reschedule preference or neither field (%s)', async (hasPreference) => {
  const preferred = { date: '2026-12-11', time: '11:30' };
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json(base))
    .mockResolvedValueOnce(Response.json({ outcome: 'requested', revision: 3, charge: 'disabled' }))
    .mockResolvedValueOnce(Response.json({ ...base, revision: 3,
      pending: { id, kind: 'reschedule', ...(hasPreference ? { preferred } : {}) } }));
  vi.stubGlobal('fetch', fetcher);
  render(<OperationalVisitChange reference={reference} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Request a different time' }));
  const submit = screen.getByRole('button', { name: 'Send reschedule request' });
  expect(submit).toBeEnabled();
  if (hasPreference) {
    fireEvent.change(screen.getByLabelText('Preferred date (Eastern, optional)'), { target: { value: preferred.date } });
    expect(submit).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Preferred time (Eastern, optional)'), { target: { value: preferred.time } });
    expect(submit).toBeEnabled();
  }
  fireEvent.click(submit);
  await screen.findByText(/reschedule requested.*original time remains reserved/i);
  expect(JSON.parse(fetcher.mock.calls[1][1].body)).toEqual({
    action: 'request', kind: 'reschedule', revision: 2, ...(hasPreference ? { preferred } : {}),
  });
  if (hasPreference) expect(screen.getByText(/Your preferred time: 2026-12-11 at 11:30 \(Eastern\). Not reserved./)).toBeInTheDocument();
  else expect(screen.queryByText(/Your preferred time:/)).toBeNull();
});

it('keeps the proposed date and time editable when the server rejects the preference', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(Response.json(base))
    .mockResolvedValueOnce(Response.json({}, { status: 400 })));
  render(<OperationalVisitChange reference={reference} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Request a different time' }));
  const date = screen.getByLabelText('Preferred date (Eastern, optional)');
  const time = screen.getByLabelText('Preferred time (Eastern, optional)');
  fireEvent.change(date, { target: { value: '2026-12-10' } });
  fireEvent.change(time, { target: { value: '10:00' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send reschedule request' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Choose a different future date and time');
  expect(date).toHaveValue('2026-12-10');
  expect(time).toHaveValue('10:00');
});

it('keeps the original paid slot until exact acceptance, verified hold, and explicit confirmation', async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ ...proposed, paidReplacement: true }))
    .mockResolvedValueOnce(Response.json({ outcome: 'ready_to_reserve', revision: 2, reservationUnchanged: true }))
    .mockResolvedValueOnce(Response.json({ outcome: 'rescheduled', revision: 3, charge: 'disabled' }))
    .mockResolvedValueOnce(Response.json({ ...base, revision: 3, startsAt: proposed.replacement.startsAt, endsAt: proposed.replacement.endsAt }));
  vi.stubGlobal('fetch', fetcher);
  render(<OperationalVisitChange reference={reference} />);
  const start = await screen.findByRole('button', { name: 'Start changing my appointment' });
  expect(start).toBeDisabled();
  expect(screen.queryByRole('button', { name: 'Accept new time' })).toBeNull();
  fireEvent.click(screen.getByRole('checkbox', { name: /agree to the proposed time/i }));
  fireEvent.click(start);
  const reserve = await screen.findByRole('button', { name: 'Confirm the new appointment time' });
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(refresh).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: 'Keep original time' })).toBeNull();
  fireEvent.click(reserve);
  expect(await screen.findByText(/Your appointment moved to the new time/)).toBeVisible();
  expect(refresh).toHaveBeenCalledOnce();
  expect(fetcher.mock.calls.slice(1, 3).map(([, options]) => JSON.parse(options.body))).toEqual(['continue', 'reserve'].map(operation => ({
    action: 'accept_paid_replacement', operation, revision: 2, changeId: id, suggestionId: offer,
    termsVersion: visitMeteredRates.version, reviewTermsVersion: 'visit_total_review_v1', acceptTotalReviewTerms: true,
    holdConsent: { amountCents: 5000, policyVersion: 'visit_booking_hold_v1', renewAfterExpiry: true },
  })));
});
