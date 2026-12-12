import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import OperationalGuestLinkRevocation from '@/components/dashboard/OperationalGuestLinkRevocation';

const refresh = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));
const reference = '00000000-0000-4000-8000-000000000001';
const snapshot = 'f'.repeat(64);
afterEach(() => { cleanup(); vi.unstubAllGlobals(); refresh.mockClear(); });

it('asks for confirmation and only sends the opaque decision snapshot', async () => {
  const fetcher = vi.fn().mockResolvedValue(Response.json({ outcome: 'revoked' }));
  vi.stubGlobal('fetch', fetcher);
  render(<OperationalGuestLinkRevocation reference={reference} snapshot={snapshot} />);
  fireEvent.click(screen.getByRole('button', { name: 'Turn off guest links' }));
  fireEvent.click(screen.getByRole('button', { name: 'Keep guest links' }));
  expect(fetcher).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Turn off guest links' }));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm turning off guest links' }));
  expect(await screen.findByRole('status')).toHaveTextContent('Existing guest links were turned off.');
  expect(fetcher).toHaveBeenCalledWith('/api/visit-requests/owner/guest-links/' + reference + '/revoke', expect.objectContaining({
    body: JSON.stringify({ snapshot, confirmRevocation: true }),
  }));
  expect(refresh).toHaveBeenCalledOnce();
});

it('does not retry on an ambiguous or stale result', async () => {
  const fetcher = vi.fn().mockResolvedValue(Response.json({}, { status: 409 }));
  vi.stubGlobal('fetch', fetcher);
  render(<OperationalGuestLinkRevocation reference={reference} snapshot={snapshot} />);
  fireEvent.click(screen.getByRole('button', { name: 'Turn off guest links' }));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm turning off guest links' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not verify');
  expect(screen.queryByRole('button', { name: 'Confirm turning off guest links' })).toBeNull();
  expect(refresh).not.toHaveBeenCalled();
  expect(fetcher).toHaveBeenCalledOnce();
});
