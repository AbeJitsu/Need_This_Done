import { afterEach, describe, expect, it, vi } from 'vitest';
import { readOwnerVisitDeliveryReadiness } from '@/lib/owner-visit-delivery-readiness';

const reference = '3d8760e9-a7f2-4d8b-ae86-f704102473c5';
const signal = new AbortController().signal;

afterEach(() => vi.unstubAllGlobals());

describe('owner email readiness control', () => {
  it('uses a private same-origin read and does not claim an email was sent', async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ readiness: 'prepared', revision: 3, delivery: 'disabled' }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(readOwnerVisitDeliveryReadiness(reference, 3, signal)).resolves.toContain('did not send it');
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock).toHaveBeenCalledWith(`/api/visit-requests/owner/lifecycle-delivery/${reference}`, {
      method: 'GET', cache: 'no-store', credentials: 'same-origin', mode: 'same-origin', redirect: 'error', signal,
    });
  });

  it('does not confuse provider acceptance with customer delivery', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ readiness: 'already_accepted', revision: 3, delivery: 'disabled' })));
    await expect(readOwnerVisitDeliveryReadiness(reference, undefined, signal)).resolves.toContain('Inbox delivery is not confirmed');
  });

  it('rejects response fields beyond the private readiness contract', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({
      readiness: 'prepared', revision: 3, delivery: 'disabled', recipient: 'not-for-ui@example.invalid',
    })));
    await expect(readOwnerVisitDeliveryReadiness(reference, 3, signal)).rejects.toThrow();
  });

  it('asks for refresh if the saved revision changed', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ readiness: 'prepared', revision: 4, delivery: 'disabled' })));
    await expect(readOwnerVisitDeliveryReadiness(reference, 3, signal)).resolves.toContain('Refresh this page');
  });

  it('does not disclose why a readiness route is unavailable', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 404 }));
    vi.stubGlobal('fetch', fetchMock);
    const invalid = await readOwnerVisitDeliveryReadiness('../', 3, signal);
    expect(fetchMock).not.toHaveBeenCalled();
    await expect(readOwnerVisitDeliveryReadiness(reference, 3, signal)).resolves.toBe(invalid);
  });
});
