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
import { prepareTestMeteredOffer, snapshotTestMeteredConsent } from '@/lib/visit-billing-consent';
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
      CALMER_OPERATIONAL_VISIT_ACCESS_ENABLED: 'false', CALMER_OPERATIONAL_VISIT_ARRIVAL_STATUS_ENABLED: 'false', REDIS_URL: 'redis://example.org', SKIP_CACHE: 'false',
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

  it('closes ordinary link access if the shared quota is unavailable', async () => {
    vi.stubEnv('CALMER_OPERATIONAL_VISIT_ACCESS_ENABLED', 'true');
    mocks.limit.mockResolvedValue({ allowed: false, unavailable: true });
    const invite = issueTestVisitClaim();
    const tracking = issueTestTracking();
    expect((await claim(request('/api/visit-claims', { reference: id, token: invite.token }))).status).toBe(404);
    expect((await status(request('/api/visit-status', { reference: id, token: tracking.token }))).status).toBe(404);
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.from).not.toHaveBeenCalled();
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

  it('uses the ordinary claim command for marked fictional links only in the local rehearsal', async () => {
    const body = { reference: id, token: issueTestVisitClaim().token, rehearsal: 'operational' };
    vi.stubEnv('CALMER_OPERATIONAL_VISIT_ACCESS_ENABLED', 'true');
    expect((await claim(request('/api/visit-claims', body))).status).toBe(404);
    expect(mocks.rpc).not.toHaveBeenCalled();
    const site = 'http://127.0.0.1:3000';
    for (const [key, value] of Object.entries({
      ENV_TARGET: 'local', VISIT_REQUEST_TEST_MODE: 'true', NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321',
      NEXT_PUBLIC_SITE_URL: site, CALMER_OPERATIONAL_VISIT_LIFECYCLE_SIMULATION_ENABLED: 'true',
      OFFLINE_ASSEMBLY_PROOF: 'true', TRANSACTIONAL_RESEND_PROVIDER: 'fake',
      STRIPE_INVOICE_PROVIDER: 'disabled', SKIP_EMAILS: 'true',
    })) vi.stubEnv(key, value);
    const open = (value: object) => claim(new Request(site + '/api/visit-claims', {
      method: 'POST', headers: { origin: site, 'content-type': 'application/json' }, body: JSON.stringify(value),
    }));
    expect((await open(body)).status).toBe(404);
    mocks.verifyAuth.mockResolvedValue({ user: { ...user, email: 'customer@example.invalid' } });
    expect((await open(body)).status).toBe(200);
    expect(mocks.rpc).toHaveBeenLastCalledWith('claim_operational_visit_request',
      expect.objectContaining({ p_verified_email: 'customer@example.invalid' }));
    const { rehearsal: _unused, ...legacy } = body;
    expect((await open(legacy)).status).toBe(200);
    expect(mocks.rpc).toHaveBeenLastCalledWith('claim_visit_request', expect.any(Object));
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

  it('returns only saved arrival milestone and elapsed whole minutes with both gates and arrival scope', async () => {
    vi.stubEnv('CALMER_OPERATIONAL_VISIT_ACCESS_ENABLED', 'true');
    const now = Date.now();
    const main = issueTestTracking();
    const arrival = issueTestTracking();
    const start = new Date(now - 10 * 60_000).toISOString();
    const end = new Date(now + 60 * 60_000).toISOString();
    const billingApprovalRevision = 2;
    const agreementId = '00000000-0000-4000-8000-000000000003';
    const bookingId = '00000000-0000-4000-8000-000000000004';
    const scope = 'Private customer request';
    const offer = prepareTestMeteredOffer(
      { estimateMinutes: { travel: 1, work: 30 }, capMinutes: { travel: 1, work: 30 } },
      { revision: billingApprovalRevision, scope, start, end },
    );
    const agreement = snapshotTestMeteredConsent(offer, { agreementId, userId, consentedAt: start });
    const clock = { version: 1, bookingId, approvalRevision: billingApprovalRevision, agreementId, events: [
      { action: 'depart', atMs: now - 130_000, actorId: 'private-owner-id' },
      { action: 'arrive', atMs: now - 65_000, actorId: 'private-owner-id' },
    ] };
    const context = {
      kind: 'visit_request', requestMode: 'operational_visit_v1',
      tracking: main.record, arrivalTracking: arrival.record, goals: scope,
      workflow: { ...initialVisitWorkflow(start), state: 'accepted' },
      billingApprovalRevision, meteredBillingOffer: offer, meteredBillingConsentHistory: [agreement],
      timeSuggestion: { id: bookingId, start, end, date: '2026-01-01', time: '10:00', reply: 'works' },
      customerBookedSuggestionId: bookingId, operationalVisitClock: clock, address: 'private address',
    };
    const q = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), maybeSingle: vi.fn() };
    mocks.from.mockReturnValue(q);
    const setRow = (intake_context: unknown) => q.maybeSingle.mockResolvedValue({ data: {
      user_id: userId, visit_scheduled_start: start, visit_scheduled_end: end, intake_context,
    } });
    setRow(context);
    const read = (token: string) => status(request('/api/visit-status', { reference: id, token }));
    expect((await read(arrival.token)).status).toBe(404);
    vi.stubEnv('CALMER_OPERATIONAL_VISIT_ARRIVAL_STATUS_ENABLED', 'true');
    const response = await read(arrival.token);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(await response.json()).toEqual({ status: 'arrived', elapsedMinutes: 2, testMode: false });
    expect(await (await read(main.token)).json()).toEqual({ status: 'accepted', testMode: false });

    for (const modified of [
      { ...context, arrivalTracking: main.record },
      { ...context, operationalVisitClock: undefined, meteredVisitClock: clock },
      { ...context, operationalVisitClock: { ...clock, agreementId: id } },
      { ...context, operationalVisitClock: { ...clock, approvalRevision: 1 } },
      { ...context, operationalVisitClock: { ...clock, events: clock.events.slice(0, 1) } },
      { ...context, operationalVisitClock: { ...clock, events: [...clock.events].reverse() } },
      { ...context, workflow: { ...context.workflow, state: 'canceled' } },
    ]) {
      setRow(modified);
      expect((await read(modified.arrivalTracking === main.record ? main.token : arrival.token)).status).toBe(404);
    }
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
