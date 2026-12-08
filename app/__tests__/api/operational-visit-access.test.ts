import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ verifyAuth: vi.fn(), rpc: vi.fn(), limit: vi.fn(), from: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/api-auth', () => ({ verifyAuth: mocks.verifyAuth }));
vi.mock('@/lib/supabase', () => ({ getSupabaseAdmin: () => ({ rpc: mocks.rpc, from: mocks.from }) }));
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: mocks.limit, RATE_LIMITS: { API_GENERAL: {} } }));

import { POST as claim } from '@/app/api/visit-claims/route';
import { POST as status } from '@/app/api/visit-status/route';
import { POST as renew } from '@/app/api/visit-status/renew/route';
import { APPROVED_CLOUD_SUPABASE_URL } from '@/lib/request-only-staging-profile.mjs';
import { issueTestTracking, issueTestVisitClaim } from '@/lib/visit-tracking';
import { initialVisitWorkflow } from '@/lib/visit-workflow';

const origin = 'https://service.example';
const id = '00000000-0000-4000-8000-000000000001';
const userId = '00000000-0000-4000-8000-000000000002';
const user = { id: userId, email: ' Customer@Example.org ', email_confirmed_at: '2026-01-01T00:00:00Z' };
const request = (path: string, body: object, source = origin) => new Request(origin + path, {
  method: 'POST', headers: { origin: source, 'content-type': 'application/json' }, body: JSON.stringify(body),
});

describe('ordinary visit access is separate from request-only and disposable lanes', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    for (const [key, value] of Object.entries({
      ENV_TARGET: 'cloud', VERCEL_ENV: 'production', NEXT_PUBLIC_SUPABASE_URL: APPROVED_CLOUD_SUPABASE_URL,
      NEXT_PUBLIC_SITE_URL: origin, CALMER_REQUEST_PILOT_OWNER_ID: userId, CALMER_REQUEST_PILOT_ENABLED: 'true',
      CALMER_OPERATIONAL_VISIT_ACCESS_ENABLED: 'false', REDIS_URL: 'redis://example.org', SKIP_CACHE: 'false',
    })) vi.stubEnv(key, value);
    mocks.verifyAuth.mockResolvedValue({ user });
    mocks.limit.mockResolvedValue({ allowed: true });
    mocks.rpc.mockResolvedValue({ data: true });
  });
  afterEach(() => vi.unstubAllEnvs());

  it('does not open from the request-only toggle or unauthenticated cross-origin calls', async () => {
    expect((await claim(request('/api/visit-claims', {}))).status).toBe(404);
    expect((await status(request('/api/visit-status', {}))).status).toBe(404);
    expect((await renew(request('/api/visit-status/renew', {}))).status).toBe(404);
    vi.stubEnv('CALMER_OPERATIONAL_VISIT_ACCESS_ENABLED', 'true');
    expect((await claim(request('/api/visit-claims', {}, 'https://other.example'))).status).toBe(403);
    expect(mocks.verifyAuth).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('uses the scoped consume-once command, with account-derived email and digest only', async () => {
    vi.stubEnv('CALMER_OPERATIONAL_VISIT_ACCESS_ENABLED', 'true');
    const invitation = issueTestVisitClaim();
    const response = await claim(request('/api/visit-claims', { reference: id, token: invitation.token }));
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(await response.json()).toEqual({ linked: true });
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith('claim_operational_visit_request', {
      p_reference: id, p_user: userId, p_verified_email: 'customer@example.org', p_digest: invitation.digest,
    });
    mocks.verifyAuth.mockResolvedValue({ user: { ...user, email_confirmed_at: undefined } });
    expect((await claim(request('/api/visit-claims', { reference: id, token: invitation.token }))).status).toBe(404);
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });

  it('reads only the saved status and rejects wrong capability scope and non-operational records', async () => {
    vi.stubEnv('CALMER_OPERATIONAL_VISIT_ACCESS_ENABLED', 'true');
    const main = issueTestTracking();
    const arrival = issueTestTracking();
    const visit = { kind: 'visit_request', requestMode: 'operational_visit_v1', workflow: initialVisitWorkflow(new Date().toISOString()), tracking: main.record, arrivalTracking: arrival.record };
    const query = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), maybeSingle: vi.fn().mockResolvedValue({ data: { intake_context: visit } }) };
    mocks.from.mockReturnValue(query);
    expect(await (await status(request('/api/visit-status', { reference: id, token: main.token }))).json()).toEqual({ status: 'received', testMode: false });
    expect(query.eq).toHaveBeenCalledWith('intake_context->>requestMode', 'operational_visit_v1');
    expect((await status(request('/api/visit-status', { reference: id, token: arrival.token }))).status).toBe(404);
    query.maybeSingle.mockResolvedValue({ data: { intake_context: { ...visit, requestMode: 'request_only_pilot' } } });
    expect((await status(request('/api/visit-status', { reference: id, token: main.token }))).status).toBe(404);
  });

  it('returns a renewed status link only after scoped ownership and digest readback', async () => {
    vi.stubEnv('CALMER_OPERATIONAL_VISIT_ACCESS_ENABLED', 'true');
    const context = {
      kind: 'visit_request', requestMode: 'operational_visit_v1', workflow: initialVisitWorkflow(new Date().toISOString()),
      tracking: issueTestTracking(new Date('2020-01-01')).record,
    };
    const row = { id, email: 'customer@example.org', user_id: userId, intake_context: context, updated_at: '2026-01-01T00:00:00Z' };
    const read = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), maybeSingle: vi.fn().mockResolvedValue({ data: row }) };
    const write = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), maybeSingle: vi.fn() };
    const update = vi.fn((delta: object) => {
      write.maybeSingle.mockResolvedValue({ data: { ...row, ...delta } });
      return write;
    });
    mocks.from.mockReturnValueOnce(read).mockReturnValueOnce({ update });
    const res = await renew(request('/api/visit-status/renew', { reference: id }));
    expect(res.status).toBe(200);
    expect((await res.json()).trackingPath).toMatch(new RegExp('^/visit#' + id + '\\.[A-Za-z0-9_-]{43}$'));
    expect(read.eq).toHaveBeenCalledWith('intake_context->>requestMode', 'operational_visit_v1');
    expect(write.eq).toHaveBeenCalledWith('user_id', userId);
    expect(write.eq).toHaveBeenCalledWith('intake_context', JSON.stringify(context));
  });
});
