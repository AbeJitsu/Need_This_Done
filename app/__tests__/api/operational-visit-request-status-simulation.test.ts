import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { verifyAdmin, db, send } = vi.hoisted(() => ({ verifyAdmin: vi.fn(), db: vi.fn(), send: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/api-auth', () => ({ verifyAdmin }));
vi.mock('@/lib/supabase', () => ({ getSupabaseAdmin: db }));
vi.mock('@/lib/transactional-email-service', () => ({ sendDurableTransactionalEmail: send }));
import { POST } from '@/app/api/visit-requests/owner/request-status/[reference]/simulate/route';

const owner = '00000000-0000-4000-8000-000000000002';
const reference = '00000000-0000-4000-8000-000000000001';
const origin = 'http://127.0.0.1:3000';
const url = origin + '/api/visit-requests/owner/request-status/' + reference + '/simulate';
const key = 'visit-v2:' + reference + ':request_received:customer';
const hit = () => POST(new Request(url, { method: 'POST', headers: { origin } }), { params: Promise.resolve({ reference }) });
const original = {
  kind: 'visit_request', requestMode: 'operational_visit_v1',
  workflow: { revision: 0, state: 'received', events: [{ state: 'received', at: '2026-12-09T00:00:00Z', actor: 'intake' }] },
  operationalRequestNotice: { version: 1, revision: 0, event: 'request_received', delivery: 'disabled', audiences: ['customer', 'owner'] },
};

describe('local owner request status simulation', () => {
  const rows = { select: vi.fn().mockReturnThis(), match: vi.fn().mockReturnThis(), is: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(), maybeSingle: vi.fn(), update: vi.fn().mockReturnThis() };
  const ledger = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), limit: vi.fn() };
  let saved: typeof original;
  beforeEach(() => {
    vi.clearAllMocks();
    for (const [name, value] of Object.entries({
      CALMER_OPERATIONAL_VISIT_LIFECYCLE_SIMULATION_ENABLED: 'true', ENV_TARGET: 'local', VISIT_REQUEST_TEST_MODE: 'true',
      NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321', NEXT_PUBLIC_SITE_URL: origin, OFFLINE_ASSEMBLY_PROOF: 'true',
      TRANSACTIONAL_RESEND_PROVIDER: 'fake', SKIP_EMAILS: 'true', STRIPE_INVOICE_PROVIDER: 'disabled',
      CALMER_REQUEST_PILOT_OWNER_ID: owner,
    })) vi.stubEnv(name, value);
    saved = original;
    verifyAdmin.mockResolvedValue({ user: { id: owner } });
    db.mockReturnValue({ from: (table: string) => table === 'projects' ? rows : ledger });
    rows.maybeSingle.mockImplementation(async () => ({ data: { id: reference, email: 'customer@example.invalid',
      updated_at: '2026-12-09T00:00:00Z', intake_context: saved } }));
    rows.update.mockImplementation(patch => { saved = patch.intake_context; return rows; });
    ledger.limit.mockImplementation(async () => ({ data: send.mock.calls.length ? [
      { idempotency_key: key, status: 'succeeded', provider_reference: 'fake-resend-' + key },
    ] : [] }));
    send.mockResolvedValue('fake-resend-' + key);
  });
  afterEach(() => vi.unstubAllEnvs());
  it('confirms digest plus fake ledger, and rereads without rotating or sending again', async () => {
    const first = await hit();
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ outcome: 'simulated', delivery: 'simulated_only' });
    expect(rows.eq).toHaveBeenCalledWith('intake_context', JSON.stringify(original));
    expect(rows.update).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ operationKey: key, to: 'customer@example.invalid' }));
    expect(await (await hit()).json()).toEqual({ outcome: 'already_simulated', delivery: 'simulated_only' });
    expect(rows.update).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledTimes(1);
  });
  it('keeps uncertain delivery out of success and does not resend on a saved digest', async () => {
    ledger.limit.mockResolvedValue({ data: [] });
    expect((await hit()).status).toBe(409);
    expect((await hit()).status).toBe(409);
    expect(send).toHaveBeenCalledTimes(1);
    expect(rows.update).toHaveBeenCalledTimes(1);
  });
  it('does not read from non-owner or hosted configuration', async () => {
    verifyAdmin.mockResolvedValue({ user: { id: reference } });
    expect((await hit()).status).toBe(404);
    verifyAdmin.mockResolvedValue({ user: { id: owner } });
    vi.stubEnv('ENV_TARGET', 'cloud');
    expect((await hit()).status).toBe(404);
    expect(db).not.toHaveBeenCalled();
  });
});
