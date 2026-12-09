import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import OperationalOwnerVisitClock from '@/components/dashboard/OperationalOwnerVisitClock';

const { refresh } = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

afterEach(() => { cleanup(); vi.unstubAllGlobals(); refresh.mockReset(); });

describe('owner visit timer controls', () => {
  it('requires explicit checkout confirmation and submits the observed revision without billing', async () => {
    const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ revision: 9, payment: 'disabled' }) });
    vi.stubGlobal('fetch', fetch);
    render(<OperationalOwnerVisitClock reference="ref" sample={{ revision: 8, stage: 'with_customer', paused: false, elapsedSeconds: 61, actions: ['checkout', 'pause'] }} />);
    expect(screen.getByText(/1 min recorded/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Check out' }));
    expect(fetch).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Keep timer open' }));
    expect(fetch).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Check out' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm checkout' }));
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(fetch).toHaveBeenCalledWith('/api/visit-requests/owner/clock/ref', expect.objectContaining({
      method: 'POST', credentials: 'same-origin', body: JSON.stringify({ step: 'checkout', revision: 8, confirmCheckout: true }),
    }));
  });

  it('does not repeat a no-answer action after a stale or unknown write result', async () => {
    const fetch = vi.fn().mockResolvedValue({ ok: false, json: async () => ({ error: 'stale' }) });
    vi.stubGlobal('fetch', fetch);
    render(<OperationalOwnerVisitClock reference="ref" sample={{ revision: 2, stage: 'waiting', paused: false, elapsedSeconds: 1250, actions: ['no_answer'] }} />);
    expect(screen.queryByRole('button', { name: 'With customer' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'No answer' }));
    expect(fetch).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm no answer' }));
    expect(await screen.findByText(/Reload before taking another action/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'No answer' })).toBeDisabled();
    expect(refresh).not.toHaveBeenCalled();
  });
});
