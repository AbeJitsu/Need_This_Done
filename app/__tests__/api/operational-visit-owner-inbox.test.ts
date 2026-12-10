import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  verifyAdmin: vi.fn(), from: vi.fn(), select: vi.fn(), eq: vi.fn(), is: vi.fn(), in: vi.fn(),
  or: vi.fn(), order: vi.fn(), limit: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/api-auth', () => ({ verifyAdmin: mocks.verifyAdmin }));
vi.mock('@/lib/supabase', () => ({ getSupabaseAdmin: () => ({ from: mocks.from }) }));

import { GET } from '@/app/api/visit-requests/operational/owner/route';
import { GET as getPilot } from '@/app/api/visit-requests/pilot/owner/route';
import { APPROVED_CLOUD_SUPABASE_URL } from '@/lib/request-only-staging-profile.mjs';

const site = 'https://example.invalid';
const ownerId = '25453805-e449-48fe-abbc-8704b47b2348';
const id = '8448665b-6227-4643-8d67-355bfd7a4e9a';
const send = (suffix = '', options?: { origin?: string; fetchSite?: string }) => GET(new Request(
  (options?.origin ?? site) + '/api/visit-requests/operational/owner' + suffix,
  options?.fetchSite ? { headers: { 'sec-fetch-site': options.fetchSite } } : {},
));
const row = {
  id, created_at: '2026-12-08T19:00:00.123456+00:00', name: 'Sample', email: 'customer@example.invalid',
  message: 'Organize a bookshelf', estimated_minutes: 45, preferred_date: null, preferred_block: 'Flexible',
  service_zip: '34442', manual_follow_up_at: '2026-12-08T20:00:00Z', visit_claim_digest: 'never-returned',
  user_id: null, visit_claim_expires_at: null, workflow_state: 'received',
};

beforeEach(() => {
  vi.resetAllMocks();
  for (const [key, value] of Object.entries({
    CALMER_OPERATIONAL_VISIT_OWNER_INBOX_ENABLED: 'true', CALMER_OPERATIONAL_VISIT_INTAKE_ENABLED: 'false',
    CALMER_REQUEST_PILOT_OWNER_ID: ownerId, ENV_TARGET: 'cloud', VERCEL_ENV: 'production',
    NEXT_PUBLIC_SITE_URL: site, NEXT_PUBLIC_SUPABASE_URL: APPROVED_CLOUD_SUPABASE_URL, CALMER_SERVICE_ZIPS: '34442',
  })) vi.stubEnv(key, value);
  mocks.verifyAdmin.mockResolvedValue({ user: { id: ownerId } });
  for (const name of ['from', 'select', 'eq', 'is', 'in', 'or', 'order'] as const) mocks[name].mockReturnValue(mocks);
  mocks.limit.mockResolvedValue({ data: [row] });
});
afterEach(() => vi.unstubAllEnvs());

describe('private ordinary visit request inbox', () => {
  it.each(['CALMER_OPERATIONAL_VISIT_OWNER_INBOX_ENABLED', 'NEXT_PUBLIC_SUPABASE_URL', 'CALMER_REQUEST_PILOT_OWNER_ID'])(
    'fails closed with missing %s', async key => {
      vi.stubEnv(key, '');
      const response = await send();
      expect(response.status).toBe(404);
      expect(response.headers.get('Cache-Control')).toBe('private, no-store');
      expect(mocks.verifyAdmin).not.toHaveBeenCalled();
      expect(mocks.from).not.toHaveBeenCalled();
    },
  );

  it('rejects cross-site requests, unauthenticated users and admins outside the owner pin', async () => {
    expect((await send('', { origin: 'https://elsewhere.invalid' })).status).toBe(404);
    expect((await send('', { fetchSite: 'cross-site' })).status).toBe(404);
    expect(mocks.verifyAdmin).not.toHaveBeenCalled();
    mocks.verifyAdmin.mockResolvedValueOnce({ error: { status: 401 } }).mockResolvedValueOnce({ user: { id } });
    expect((await send()).status).toBe(404);
    expect((await send()).status).toBe(404);
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it('reads only a bounded ordinary open request queue even when intake is closed, projecting no claim or tracking metadata', async () => {
    mocks.limit.mockResolvedValueOnce({ data: Array.from({ length: 101 }, () => row) });
    const response = await send();
    expect(response.status).toBe(200);
    expect(response.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
    expect(mocks.eq.mock.calls).toEqual([
      ['service', 'visit-request'], ['intake_context->>requestMode', 'operational_visit_v1'],
      ['status', 'submitted'],
    ]);
    expect(mocks.in).toHaveBeenCalledWith('intake_context->workflow->>state', ['received', 'under_review']);
    expect(mocks.limit).toHaveBeenCalledWith(101);
    const body = await response.json();
    expect(body.visits).toHaveLength(100);
    expect(body.nextCursor).toEqual({ before: row.created_at, id });
    expect(body.visits[0]).toEqual({
      reference: id, name: row.name, replyEmail: row.email, goals: row.message, estimatedMinutes: 45,
      preferredDate: null, preferredBlock: 'Flexible', serviceZip: '34442', serviceArea: 'eligible', manualFollowUpAt: null, accountLink: 'ready',
    });
  });

  it('projects only an account-link status, not account IDs or invitation metadata', async () => {
    mocks.limit.mockResolvedValueOnce({ data: [
      { ...row, user_id: 'linked-owner-id-not-exposed' },
      { ...row, visit_claim_expires_at: '2026-12-08T20:15:00Z' },
    ] });
    const result = await (await send()).json();
    expect(result.visits.map((visit: { accountLink: string }) => visit.accountLink)).toEqual(['linked', 'review']);
    expect(JSON.stringify(result)).not.toMatch(/visit_claim|user_id|never-returned|linked-owner-id-not-exposed|20:15:00/);
  });

  it('projects only a boolean for a linked request with the current alternate decision', async () => {
    const suggestionId = 'c2ae508d-327d-47e8-8f0f-42bd6d923a25';
    const marker = { date: '2026-12-14', time: '14:15', revision: 2, suggestionId };
    const current = {
      ...row, user_id: 'eba53737-90a9-43ee-8236-85265112e303', workflow_state: 'under_review',
      workflow_revision: 2, booking_offer: null, booking_alternate: marker,
      booking_suggestion: { id: suggestionId, date: '2026-12-10', time: '10:30',
        start: '2026-12-10T15:30:00.000Z', end: '2026-12-10T16:30:00.000Z', reply: 'different' },
    };
    mocks.limit.mockResolvedValueOnce({ data: [current,
      { ...current, workflow_revision: 3 },
      { ...current, booking_offer: undefined },
      { ...current, booking_suggestion: { ...current.booking_suggestion, reply: 'works' } },
      { ...current, user_id: null },
    ] });
    const response = await send();
    expect(response.status).toBe(200);
    const result = await response.json();
    expect(result.visits[0].alternateTimeRequested).toBe(true);
    for (const visit of result.visits.slice(1)) expect(visit).not.toHaveProperty('alternateTimeRequested');
    expect(JSON.stringify(result)).not.toMatch(/booking_|14:15|2026-12-14|c2ae508d|eba53737/);
    expect(mocks.from).toHaveBeenCalledOnce();

    mocks.limit.mockResolvedValueOnce({ data: [current] });
    const pilot = await (await getPilot(new Request(site + '/api/visit-requests/pilot/owner'))).json();
    expect(pilot.visits[0]).not.toHaveProperty('alternateTimeRequested');
    expect(mocks.select.mock.calls.at(-1)?.[0]).not.toContain('booking_alternate');
  });

  it('validates cursor before querying and keeps pilot reads isolated', async () => {
    expect((await send('?before=bad&id=' + id)).status).toBe(400);
    expect(mocks.from).not.toHaveBeenCalled();
    expect((await send('?' + new URLSearchParams({ before: row.created_at, id }))).status).toBe(200);
    expect(mocks.or).toHaveBeenCalledWith('created_at.lt.' + row.created_at + ',and(created_at.eq.' + row.created_at + ',id.lt.' + id + ')');
    mocks.eq.mockClear();
    expect((await getPilot(new Request(site + '/api/visit-requests/pilot/owner'))).status).toBe(200);
    expect(mocks.eq).toHaveBeenCalledWith('intake_context->>requestMode', 'request_only_pilot');
    expect(mocks.is).toHaveBeenCalledWith('user_id', null);
  });
});
