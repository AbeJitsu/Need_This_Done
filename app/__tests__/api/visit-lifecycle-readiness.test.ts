import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { verifyAdmin, db, prepare } = vi.hoisted(() => ({
  verifyAdmin: vi.fn(), db: vi.fn(), prepare: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/api-auth', () => ({ verifyAdmin }));
vi.mock('@/lib/supabase', () => ({ getSupabaseAdmin: db }));
vi.mock('@/lib/visit-lifecycle-delivery', () => ({ prepareVisitLifecycleDelivery: prepare }));

import { readOperationalLifecycleReadiness } from '@/lib/operational-lifecycle-readiness';
import { protectedVisitNoticePatch } from '@/lib/protected-visit-notice-intents';
import { GET } from '@/app/api/visit-requests/owner/lifecycle-delivery/[reference]/route';

const owner = '00000000-0000-4000-8000-000000000002';
const reference = '00000000-0000-4000-8000-000000000001';
const customer = '00000000-0000-4000-8000-000000000003';
const origin = 'https://preview.example.invalid';
const path = '/api/visit-requests/owner/lifecycle-delivery/' + reference;
const context = { params: Promise.resolve({ reference }) };
const request = (url = origin + path, site = 'same-origin') => new Request(url, {
  headers: { 'sec-fetch-site': site },
});
const email = 'customer@example.com';
const intake = { workflow: { revision: 3 }, ...protectedVisitNoticePatch({}, 'quote_ready', 3) };

function query() {
  const result = { select: vi.fn(), eq: vi.fn(), limit: vi.fn(), maybeSingle: vi.fn() };
  result.select.mockReturnValue(result);
  result.eq.mockReturnValue(result);
  return result;
}

const project = query();
const operations = query();
const getUserById = vi.fn();
const from = vi.fn((name: string) => name === 'projects' ? project : operations);

describe('owner lifecycle delivery readiness', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('CALMER_LIFECYCLE_DELIVERY_READINESS_ENABLED', 'true');
    vi.stubEnv('SKIP_EMAILS', 'true');
    vi.stubEnv('TRANSACTIONAL_RESEND_PROVIDER', 'disabled');
    vi.stubEnv('CALMER_REQUEST_PILOT_OWNER_ID', owner);
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', origin);
    verifyAdmin.mockResolvedValue({ user: { id: owner } });
    project.maybeSingle.mockResolvedValue({ data: { email, user_id: customer, intake_context: intake } });
    getUserById.mockResolvedValue({ data: { user: { id: customer, email, email_confirmed_at: '2026-12-08T23:48:00Z' } } });
    operations.limit.mockResolvedValue({ data: [] });
    db.mockReturnValue({ from, auth: { admin: { getUserById } } });
    prepare.mockImplementation(async (_, { readOperations }) => {
      await readOperations('exact-key');
      return { outcome: 'prepared', email: { to: email, html: 'private HTML' } };
    });
  });
  afterEach(() => vi.unstubAllEnvs());

  it('binds the read to the saved revision and verified account; projects only status', async () => {
    const response = await GET(request(), context);
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await response.json()).toEqual({ readiness: 'prepared', revision: 3, delivery: 'disabled' });
    expect(project.eq.mock.calls).toEqual([['id', reference], ['service', 'visit-request'],
      ['intake_context->>requestMode', 'operational_visit_v1']]);
    expect(getUserById).toHaveBeenCalledWith(customer);
    expect(prepare).toHaveBeenCalledWith({ savedContext: intake, reference, revision: 3,
      savedCustomerEmail: email, verifiedLinkedEmail: email }, expect.objectContaining({ siteUrl: origin }));
    expect(operations.eq.mock.calls).toEqual([
      ['provider', 'resend_transactional'], ['operation_type', 'send_email'], ['idempotency_key', 'exact-key'],
    ]);
  });

  it('keeps the route disabled by default and refuses provider or origin changes before database access', async () => {
    vi.stubEnv('CALMER_LIFECYCLE_DELIVERY_READINESS_ENABLED', '');
    expect((await GET(request(), context)).status).toBe(404);
    vi.stubEnv('CALMER_LIFECYCLE_DELIVERY_READINESS_ENABLED', 'true');
    expect((await GET(request(origin + path, 'cross-site'), context)).status).toBe(404);
    expect((await GET(request('https://elsewhere.invalid' + path), context)).status).toBe(404);
    vi.stubEnv('TRANSACTIONAL_RESEND_PROVIDER', 'fake');
    expect((await GET(request(), context)).status).toBe(404);
    expect(verifyAdmin).not.toHaveBeenCalled();
    expect(db).not.toHaveBeenCalled();
  });

  it('does not report ready for completion until the exact receipt can be opened', async () => {
    const checkout = { ...intake, ...protectedVisitNoticePatch({}, 'checkout', 3) };
    project.maybeSingle.mockResolvedValue({ data: { id: reference, user_id: customer, email, intake_context: checkout } });
    const response = await GET(request(), context);
    expect(await response.json()).toEqual({ readiness: 'needs_review', revision: 3, delivery: 'disabled' });
    expect(prepare).not.toHaveBeenCalled();
    expect(getUserById).not.toHaveBeenCalled();
    expect(await readOperationalLifecycleReadiness(reference, owner, 'checkout')).toEqual({
      readiness: 'needs_review', revision: 3, delivery: 'disabled',
    });
    project.maybeSingle.mockResolvedValue({ data: { email, user_id: customer, intake_context: intake } });
    expect(await readOperationalLifecycleReadiness(reference, owner, 'checkout')).toBeNull();
  });

  it('does not prepare for an unpinned owner or an unverified linked account', async () => {
    verifyAdmin.mockResolvedValueOnce({ user: { id: customer } });
    expect((await GET(request(), context)).status).toBe(404);
    expect(db).not.toHaveBeenCalled();
    getUserById.mockResolvedValueOnce({ data: { user: { id: customer, email } } });
    expect((await GET(request(), context)).status).toBe(404);
    expect(prepare).not.toHaveBeenCalled();
  });
});
