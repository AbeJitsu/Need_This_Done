import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { verifyAdmin, save, db } = vi.hoisted(() => ({
  verifyAdmin: vi.fn(), save: vi.fn(), db: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/api-auth', () => ({ verifyAdmin }));
vi.mock('@/lib/visit-request-persistence', () => ({ saveDisposableRequestStatusNotice: save }));
vi.mock('@/lib/supabase', () => ({ getSupabaseAdmin: db }));

import { POST } from '@/app/api/visit-requests/pilot/owner/notification-recovery/[reference]/route';

const owner = '00000000-0000-4000-8000-000000000002';
const reference = '00000000-0000-4000-8000-000000000001';
const origin = 'http://127.0.0.1:3100';
const endpoint = origin + '/api/visit-requests/pilot/owner/notification-recovery/' + reference;
const context = { params: Promise.resolve({ reference }) };
const request = (source = origin, body?: string) => new Request(endpoint, {
  method: 'POST', headers: { origin: source }, body,
});

describe('disposable first status issuance', () => {
  beforeEach(() => {
    vi.stubEnv('CALMER_REQUEST_PILOT_OWNER_ID', owner);
    vi.stubEnv('ENV_TARGET', 'local');
    vi.stubEnv('VISIT_REQUEST_TEST_MODE', 'true');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://127.0.0.1:54321');
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', origin);
    vi.stubEnv('OFFLINE_ASSEMBLY_PROOF', 'true');
    vi.stubEnv('SKIP_EMAILS', 'true');
    vi.stubEnv('TRANSACTIONAL_RESEND_PROVIDER', 'disabled');
    vi.stubEnv('STRIPE_INVOICE_PROVIDER', 'disabled');
    verifyAdmin.mockReset().mockResolvedValue({ user: { id: owner } });
    save.mockReset().mockResolvedValue({ links: { tracking: 'private-token-never-returned' } });
    db.mockReset();
  });
  afterEach(() => vi.unstubAllEnvs());

  it('invokes the guarded save and never discloses a capability', async () => {
    const response = await POST(request(), context);
    expect(response.status).toBe(201);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(await response.json()).toEqual({ status: 'digest_saved', delivery: 'disabled', testMode: true });
    expect(save).toHaveBeenCalledWith(reference, origin);
    expect(db).not.toHaveBeenCalled();
  });

  it('rejects a cross-origin or body-bearing request, fake provider, or wrong owner before the save', async () => {
    expect((await POST(request('https://other.invalid'), context)).status).toBe(404);
    expect((await POST(request(origin, '{}'), context)).status).toBe(404);
    vi.stubEnv('TRANSACTIONAL_RESEND_PROVIDER', 'fake');
    expect((await POST(request(), context)).status).toBe(404);
    vi.stubEnv('TRANSACTIONAL_RESEND_PROVIDER', 'disabled');
    verifyAdmin.mockResolvedValue({ user: { id: 'other-owner' } });
    expect((await POST(request(), context)).status).toBe(404);
    expect(save).not.toHaveBeenCalled();
  });

  it('does not retry when persistence is uncertain', async () => {
    save.mockResolvedValue(null);
    expect((await POST(request(), context)).status).toBe(409);
    expect(save).toHaveBeenCalledTimes(1);
  });
});
