import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { verifyAdmin, db, settings } = vi.hoisted(() => ({
  verifyAdmin: vi.fn(), db: vi.fn(), settings: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/api-auth', () => ({ verifyAdmin }));
vi.mock('@/lib/supabase', () => ({ getSupabaseAdmin: db }));
vi.mock('@/lib/operational-visit-access', () => ({
  operationalVisitAccessSettings: settings, operationalVisitMode: 'operational_visit_v1',
}));

import { POST } from '@/app/api/visit-requests/owner/access-invitation/[reference]/route';
import { issueOperationalVisitInvitation } from '@/lib/operational-visit-invitation';
import { initialVisitWorkflow } from '@/lib/visit-workflow';
import { validTracking, visitClaimDigest } from '@/lib/visit-tracking';

const owner = '00000000-0000-4000-8000-000000000002';
const reference = '00000000-0000-4000-8000-000000000001';
const origin = 'https://visit.example.com';
const path = '/api/visit-requests/owner/access-invitation/' + reference;
const route = { params: Promise.resolve({ reference }) };
const at = '2026-12-08T21:00:00Z';
const saved = {
  id: reference, email: 'customer@example.com', user_id: null, status: 'submitted', updated_at: at,
  visit_claim_digest: null, visit_claim_expires_at: null,
  intake_context: {
    kind: 'visit_request', requestMode: 'operational_visit_v1', workflow: initialVisitWorkflow(at),
    existingUnrelatedField: { preserve: true },
  },
};
const req = (source = origin) => new Request(origin + path, { method: 'POST', headers: { origin: source } });
describe('operational visit invitation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('CALMER_OPERATIONAL_VISIT_INVITATION_ENABLED', 'true');
    vi.stubEnv('SKIP_EMAILS', 'true');
    vi.stubEnv('TRANSACTIONAL_RESEND_PROVIDER', 'disabled');
    settings.mockReturnValue({ origin, ownerId: owner });
    verifyAdmin.mockResolvedValue({ user: { id: owner } });
  });
  afterEach(() => vi.unstubAllEnvs());

  it('stays disabled by default and denies wrong origin, owner or provider before reading', async () => {
    vi.stubEnv('CALMER_OPERATIONAL_VISIT_INVITATION_ENABLED', '');
    expect((await POST(req(), route)).status).toBe(404);
    vi.stubEnv('CALMER_OPERATIONAL_VISIT_INVITATION_ENABLED', 'true');
    expect((await POST(req('https://outside.example.com'), route)).status).toBe(404);
    verifyAdmin.mockResolvedValueOnce({ user: { id: reference } });
    expect((await POST(req(), route)).status).toBe(404);
    vi.stubEnv('TRANSACTIONAL_RESEND_PROVIDER', 'fake');
    expect((await POST(req(), route)).status).toBe(404);
    expect(db).not.toHaveBeenCalled();
  });

  it('does not read, mint or consume a link when no transport takes custody', async () => {
    const res = await POST(req(), route);
    expect(res.status).toBe(503);
    expect(res.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await res.json()).toEqual({ invitation: 'not_started', delivery: 'disabled' });
    expect(db).not.toHaveBeenCalled();
  });

  it('prepares two distinct customer capabilities only after exact committed readback', async () => {
    const write = vi.fn(async (data) => ({ ...saved, ...data }));
    const result = await issueOperationalVisitInvitation({ reference, siteUrl: origin, saved }, write);
    expect(result.state).toBe('prepared');
    if (result.state !== 'prepared') throw new Error('Not prepared.');
    const { request, claim, recipient } = result.privateNotices;
    expect(recipient).toBe(saved.email);
    const statusToken = getToken(request.action?.url);
    const claimToken = getToken(claim.action?.url);
    expect(statusToken).not.toEqual(claimToken);
    const committed = write.mock.calls[0][0];
    expect(committed.intake_context).toMatchObject(saved.intake_context);
    expect(validTracking(committed.intake_context.tracking, statusToken)).toBe(true);
    expect(validTracking(committed.intake_context.tracking, claimToken)).toBe(false);
    expect(committed.visit_claim_digest).toBe(visitClaimDigest(claimToken));
    const adapter = vi.fn(async (patch) => {
      expect(validTracking(patch.intake_context.tracking, statusToken)).toBe(false);
      expect(patch.visit_claim_digest).not.toBe(visitClaimDigest(claimToken));
      return { ...saved, ...patch, visit_claim_digest: '0'.repeat(64) };
    });
    const mismatch = await issueOperationalVisitInvitation({ reference, siteUrl: origin, saved }, adapter);
    expect(mismatch).toEqual({ state: 'uncertain' });
  });

  it('will not mint replacement links when a prior digest exists', async () => {
    const save = vi.fn();
    const result = await issueOperationalVisitInvitation({
      reference, siteUrl: origin, saved: { ...saved, visit_claim_digest: '0'.repeat(64) },
    }, save);
    expect(result).toEqual({ state: 'already_recorded' });
    expect(save).not.toHaveBeenCalled();
  });

  it('distinguishes conflict from uncertain response without an automatic retry', async () => {
    const save = vi.fn().mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('response lost'));
    expect(await issueOperationalVisitInvitation({ reference, siteUrl: origin, saved }, save)).toEqual({ state: 'conflict' });
    expect(await issueOperationalVisitInvitation({ reference, siteUrl: origin, saved }, save)).toEqual({ state: 'uncertain' });
    expect(save).toHaveBeenCalledTimes(2);
  });
});

function getToken(url: string | undefined) {
  const token = url ? new URL(url).hash.split('.')[1] : '';
  expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  return token;
}
