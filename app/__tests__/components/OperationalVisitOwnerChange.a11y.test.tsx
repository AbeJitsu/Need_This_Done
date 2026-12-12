import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import OperationalVisitOwnerChange from '@/components/dashboard/OperationalVisitOwnerChange';

const { refresh } = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

const reference = '00000000-0000-4000-8000-000000000001';
const changeId = '00000000-0000-4000-8000-000000000002';
const props = { reference, revision: 1, startsAt: '2026-12-10T15:00:00Z', estimatedWork: 30 };

afterEach(() => { cleanup(); vi.unstubAllGlobals(); refresh.mockClear(); });

describe('owner appointment change controls', () => {
  it('requires separate cancellation confirmation and confirms only the scoped no-charge response', async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({ outcome: 'canceled', revision: 2, charge: 'disabled' }));
    vi.stubGlobal('fetch', fetcher);
    render(<OperationalVisitOwnerChange {...props} pending={{ id: changeId, kind: 'cancel' }} />);
    expect(screen.queryByRole('button', { name: 'Confirm cancellation' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Review cancellation' }));
    expect(fetcher).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm cancellation' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Visit canceled');
    expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({ action: 'cancel', revision: 1, changeId });
    expect(refresh).toHaveBeenCalledOnce();
  });

  it('offers an owner-initiated cancellation only with explicit confirmation', async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({ outcome: 'canceled', revision: 2, charge: 'disabled' }));
    vi.stubGlobal('fetch', fetcher);
    render(<OperationalVisitOwnerChange {...props} pending={null} />);
    fireEvent.click(screen.getByRole('button', { name: 'Review cancellation' }));
    expect(fetcher).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm cancellation' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Visit canceled');
    expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({
      action: 'cancel_before_departure', revision: 1, confirmCancellation: true,
    });
    expect(refresh).toHaveBeenCalledOnce();
  });

  it('fails closed on a stale cancellation without claiming anything was released', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({}, { status: 409 })));
    render(<OperationalVisitOwnerChange {...props} pending={{ id: changeId, kind: 'cancel' }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Review cancellation' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm cancellation' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not verify');
    expect(screen.getByRole('button', { name: 'Confirm cancellation' })).toBeDisabled();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('proposes a replacement without changing the original slot', async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({ outcome: 'replacement_offered', revision: 2, charge: 'disabled' }));
    vi.stubGlobal('fetch', fetcher);
    render(<OperationalVisitOwnerChange {...props} pending={{ id: changeId, kind: 'reschedule' }} />);
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-12-12' } });
    fireEvent.change(screen.getByLabelText('Start time (Eastern)'), { target: { value: '10:00' } });
    fireEvent.change(screen.getByLabelText('Estimated travel minutes'), { target: { value: '10' } });
    fireEvent.change(screen.getByLabelText('Travel cap in minutes'), { target: { value: '15' } });
    fireEvent.submit(screen.getByRole('button', { name: 'Offer replacement' }).closest('form')!);
    expect(await screen.findByRole('status')).toHaveTextContent('original time stays reserved');
    expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({
      action: 'suggest', revision: 1, changeId, date: '2026-12-12', time: '10:00',
      quotedTravelMinutes: 10, caps: { travel: 15, work: 30 },
    });
    expect(refresh).toHaveBeenCalledOnce();
  });

  it('prefills the requested Eastern time without reserving it', () => {
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    render(<OperationalVisitOwnerChange {...props} pending={{ id: changeId, kind: 'reschedule' }}
      preferred={{ date: '2026-12-12', time: '11:30' }} />);
    expect(screen.getByText(/Customer preference: 2026-12-12 at 11:30.*Not reserved/)).toBeInTheDocument();
    expect(screen.getByLabelText('Date')).toHaveValue('2026-12-12');
    expect(screen.getByLabelText('Start time (Eastern)')).toHaveValue('11:30');
    expect(fetcher).not.toHaveBeenCalled();
  });

});
