import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ admin: vi.fn(), db: vi.fn(), send: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/api-auth', () => ({ verifyAdmin: mocks.admin }));
vi.mock('@/lib/supabase', () => ({ getSupabaseAdmin: mocks.db }));
vi.mock('@/lib/transactional-email-service', () => ({ sendDurableTransactionalEmail: mocks.send }));

import { POST } from '@/app/api/visit-requests/owner/access-invitation/[reference]/simulate/route';
import { initialVisitWorkflow } from '@/lib/visit-workflow';

const origin = 'http://127.0.0.1:3000';
const reference = '00000000-0000-4000-8000-000000000001';
const owner = '00000000-0000-4000-8000-000000000002';
const key = 'visit-v2-ordinary-offline:' + reference + ':account_invite:customer';
const email = 'customer@example.invalid';
const at = '2026-12-09T00:00:00Z';
const hit = () => POST(new Request(origin + '/api/visit-requests/owner/access-invitation/' + reference + '/simulate',
  { method: 'POST', headers: { origin } }), { params: Promise.resolve({ reference }) });

describe('local owner invitation rehearsal', () => {
  const context = { kind: 'visit_request', requestMode: 'operational_visit_v1', workflow: initialVisitWorkflow(at),
    tracking: { existing: 'preserve' } };
  const initial = { id: reference, email, updated_at: at, user_id: null, status: 'submitted', intake_context: context,
    visit_claim_digest: null, visit_claim_expires_at: null };
  const rows = { select: vi.fn().mockReturnThis(), match: vi.fn().mockReturnThis(), is: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(), maybeSingle: vi.fn(), update: vi.fn() };
  const ledger = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), limit: vi.fn() };
  beforeEach(() => {
    vi.clearAllMocks();
    for (const [name, value] of Object.entries({
      CALMER_OPERATIONAL_VISIT_LIFECYCLE_SIMULATION_ENABLED: 'true', ENV_TARGET: 'local', VISIT_REQUEST_TEST_MODE: 'true',
      NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321', NEXT_PUBLIC_SITE_URL: origin, OFFLINE_ASSEMBLY_PROOF: 'true',
      TRANSACTIONAL_RESEND_PROVIDER: 'fake', SKIP_EMAILS: 'true', STRIPE_INVOICE_PROVIDER: 'disabled',
      CALMER_REQUEST_PILOT_OWNER_ID: owner,
    })) vi.stubEnv(name, value);
    let row = initial;
    mocks.admin.mockResolvedValue({ user: { id: owner } });
    mocks.db.mockReturnValue({ from: (table: string) => table === 'projects' ? rows : ledger });
    rows.maybeSingle.mockImplementation(async () => ({ data: row }));
    rows.update.mockImplementation(patch => { row = { ...row, ...patch }; return rows; });
    mocks.send.mockResolvedValue('fake-resend-' + key);
    ledger.limit.mockImplementation(async () => {
      const envelope = mocks.send.mock.lastCall?.[0];
      return { data: envelope ? [{ status: 'succeeded', provider_reference: 'fake-resend-' + key,
        request_metadata: { domain_reference: key, subject: envelope.subject,
          recipient_hash: createHash('sha256').update(email).digest('hex') } }] : [] };
    });
  });
  afterEach(() => vi.unstubAllEnvs());

  it('delivers one fictional invite only after saving a digest and never returns the link', async () => {
    const response = await hit();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ outcome: 'simulated', delivery: 'simulated_only' });
    expect(rows.is).toHaveBeenCalledWith('visit_claim_digest', null);
    expect(rows.update.mock.lastCall?.[0]).toMatchObject({ visit_claim_digest: expect.stringMatching(/^[a-f0-9]{64}$/) });
    expect(rows.update.mock.lastCall?.[0]).not.toHaveProperty('intake_context');
    expect(mocks.send).toHaveBeenCalledWith(expect.objectContaining({ to: email, operationKey: key }));
    expect(mocks.send.mock.lastCall?.[0].text).toContain(origin + '/visit/claim?rehearsal=operational#');
    expect((await hit()).status).toBe(409);
    expect(mocks.send).toHaveBeenCalledTimes(1);
  });

  it('fails closed for the wrong operator or any non-disposable database', async () => {
    mocks.admin.mockResolvedValueOnce({ user: { id: reference } });
    expect((await hit()).status).toBe(404);
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://hosted.example');
    expect((await hit()).status).toBe(404);
    expect(mocks.db).not.toHaveBeenCalled();
  });

  it('does not report success or reissue a link when the delivery ledger is missing', async () => {
    ledger.limit.mockResolvedValue({ data: [] });
    expect((await hit()).status).toBe(409);
    expect((await hit()).status).toBe(409);
    expect(rows.update).toHaveBeenCalledTimes(1);
    expect(mocks.send).toHaveBeenCalledTimes(1);
  });
});
