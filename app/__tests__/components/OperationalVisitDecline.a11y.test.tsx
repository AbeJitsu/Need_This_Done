import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import OperationalVisitDecline from '@/components/dashboard/OperationalVisitDecline';

const refresh = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));
const reference = '00000000-0000-4000-8000-000000000001';
const renderButton = () => render(<OperationalVisitDecline reference={reference} revision={4} />);
const response = (data: unknown, status: number) => new Response(JSON.stringify(data), { status });

afterEach(() => { cleanup(); vi.unstubAllGlobals(); refresh.mockClear(); });

describe('owner unbooked decline action', () => {
  it('requires confirmation, saves the exact revision, and refreshes the private detail', async () => {
    const fetcher = vi.fn().mockResolvedValue(response({ outcome: 'declined', revision: 5, delivery: 'disabled', charge: 'disabled' }, 200));
    vi.stubGlobal('fetch', fetcher);
    renderButton();
    fireEvent.click(screen.getByRole('button', { name: 'Decline request' }));
    fireEvent.click(screen.getByRole('button', { name: 'Keep request open' }));
    expect(fetcher).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Decline request' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm decline' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Request declined.');
    expect(fetcher).toHaveBeenCalledExactlyOnceWith('/api/visit-requests/owner/decline/' + reference, expect.objectContaining({
      body: JSON.stringify({ revision: 4, confirmDecline: true }), method: 'POST',
    }));
    expect(refresh).toHaveBeenCalledOnce();
  });

  it('keeps an unresolved hold for review instead of reporting a decline', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({ code: 'booking_hold_needs_review' }, 409)));
    renderButton();
    fireEvent.click(screen.getByRole('button', { name: 'Decline request' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm decline' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('existing card hold');
    expect(screen.queryByRole('status')).toBeNull();
    expect(refresh).not.toHaveBeenCalled();
  });
});
