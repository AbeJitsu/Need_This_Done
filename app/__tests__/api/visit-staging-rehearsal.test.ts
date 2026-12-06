import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const insertResult = vi.fn();
  const readResult = vi.fn();
  const is = vi.fn(() => ({ is, maybeSingle: readResult }));
  const eq = vi.fn(() => ({ eq, is, maybeSingle: readResult }));
  const insert = vi.fn((_row: Record<string, unknown>) => ({ select: () => ({ single: insertResult }) }));
  const select = vi.fn((_fields: string) => ({ eq }));
  const from = vi.fn(() => ({ insert, select }));
  return { auth: vi.fn(), insertResult, readResult, insert, from, select, eq, is };
});
vi.mock('server-only', () => ({}));
vi.mock('@/lib/api-auth', () => ({ verifyAdmin: mocks.auth }));
vi.mock('@/lib/supabase', () => ({ getSupabaseAdmin: () => ({ from: mocks.from }) }));

import { GET, POST } from '@/app/api/visit-requests/staging-rehearsal/route';

const preview = 'https://calmer-git-isolated-preview.vercel.app';
const ownerId = '00000000-0000-4000-8000-000000000001';
const requestId = '00000000-0000-4000-8000-000000000002';
const request = (origin = preview, body?: string, suffix = '') =>
  new Request(preview + '/api/visit-requests/staging-rehearsal' + suffix, { method: 'POST', headers: { origin }, body });

beforeEach(() => {
  vi.resetAllMocks();
  mocks.auth.mockResolvedValue({ user: { id: ownerId } });
  mocks.insertResult.mockResolvedValue({ data: { id: requestId }, error: null });
  const staging = 's'.repeat(20);
  const envSettings = {
    ENV_TARGET: 'staging', CALMER_REQUEST_ONLY_STAGING: 'true', VERCEL_ENV: 'preview',
    VERCEL_URL: 'calmer-commit-preview.vercel.app', VERCEL_BRANCH_URL: new URL(preview).host,
    NEXT_PUBLIC_SITE_URL: preview, VERCEL_PROJECT_PRODUCTION_URL: 'calmer-prod.vercel.app',
    CALMER_STAGING_GIT_REF: 'feature/calmer-fixture', VERCEL_GIT_COMMIT_REF: 'feature/calmer-fixture',
    CALMER_STAGING_GIT_SHA: 'a'.repeat(40), VERCEL_GIT_COMMIT_SHA: 'a'.repeat(40),
    CALMER_STAGING_SUPABASE_REF: staging, CALMER_PRODUCTION_SUPABASE_REF: 'p'.repeat(20),
    NEXT_PUBLIC_SUPABASE_URL: 'https://' + staging + '.supabase.co',
    CALMER_STAGING_OWNER_ID: ownerId, CALMER_STAGING_REQUEST_ID: requestId,
    SKIP_EMAILS: 'true', SKIP_CACHE: 'true', REDIS_URL: '', TRANSACTIONAL_RESEND_PROVIDER: 'disabled',
    PROSPECTING_RESEND_PROVIDER: 'disabled', STRIPE_INVOICE_PROVIDER: 'disabled', CALENDAR_PROVIDER: 'disabled',
    RESEND_API_KEY: '', PROSPECTING_RESEND_API_KEY: '', STRIPE_SECRET_KEY: '', STRIPE_WEBHOOK_SECRET: '',
    VISIT_STRIPE_SANDBOX_SECRET_KEY: '', NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: '', GOOGLE_CLIENT_SECRET: '',
    VISIT_REQUEST_TEST_MODE: 'false', VISIT_REQUEST_ONLY_REHEARSAL: 'false',
    VISIT_BILLING_CONSENT_TEST_MODE: 'false', VISIT_METERED_CONSENT_TEST_MODE: 'false',
  };
  for (const [key, value] of Object.entries(envSettings)) vi.stubEnv(key, value);
});
afterEach(() => { vi.unstubAllEnvs(); });

it('blocks access when off, from another origin, or with input before checking auth', async () => {
  vi.stubEnv('CALMER_REQUEST_ONLY_STAGING', 'false');
  expect((await POST(request())).status).toBe(404);
  vi.stubEnv('CALMER_REQUEST_ONLY_STAGING', 'true');
  expect((await POST(request('https://example.invalid'))).status).toBe(403);
  expect((await POST(request(preview, '{"name":"do not save"}'))).status).toBe(400);
  expect((await POST(request(preview, undefined, '?name=ignored'))).status).toBe(400);
  expect(mocks.auth).not.toHaveBeenCalled();
  expect(mocks.from).not.toHaveBeenCalled();
});

it('does not write for anonymous visitors, ordinary accounts, or another admin', async () => {
  mocks.auth.mockResolvedValueOnce({ error: { status: 401 } })
    .mockResolvedValueOnce({ error: { status: 403 } })
    .mockResolvedValueOnce({ user: { id: 'another-admin' } });
  for (const status of [401, 403, 403]) expect((await POST(request())).status).toBe(status);
  expect(mocks.from).not.toHaveBeenCalled();
});

it('writes fixed fictional data with no customer capability, then reconciles a duplicate', async () => {
  const response = await POST(request());
  expect(response.status).toBe(201);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(await response.json()).toEqual({ reference: requestId, status: 'received', requestOnly: true, testMode: true });
  const first: Record<string, unknown> = mocks.insert.mock.calls[0]?.[0] ?? {};
  expect(first).toMatchObject({
    id: requestId, email: 'staging-rehearsal@example.invalid', user_id: null,
    intake_context: { requestMode: 'request_only_rehearsal', workflow: { state: 'received' } },
  });
  expect(first).not.toHaveProperty('visit_claim_digest');
  expect(first.intake_context).not.toHaveProperty('tracking');
  mocks.insertResult.mockResolvedValueOnce({ data: null, error: { code: '23505' } });
  expect((first.intake_context as { submissionFingerprint: string }).submissionFingerprint).toMatch(/^[a-f0-9]{64}$/);
  mocks.readResult.mockResolvedValueOnce({ data: { id: requestId,
    fingerprint: (first.intake_context as { submissionFingerprint: string }).submissionFingerprint }, error: null });
  expect((await POST(request())).status).toBe(200);
  mocks.insertResult.mockResolvedValueOnce({ data: null, error: { code: '23505' } });
  mocks.readResult.mockResolvedValueOnce({ data: { id: requestId, fingerprint: 'unrelated' }, error: null });
  expect((await POST(request())).status).toBe(409);
});

const readback = (headers?: HeadersInit, origin = preview, suffix = '') =>
  new Request(origin + '/api/visit-requests/staging-rehearsal' + suffix, { headers });

it('reads only the fixed receipt after a fresh request, with no contact fields or write', async () => {
  mocks.readResult.mockResolvedValueOnce({ data: { id: requestId }, error: null });
  const response = await GET(readback({ 'sec-fetch-site': 'same-origin' }));
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(await response.json()).toEqual({ reference: requestId, status: 'received', requestOnly: true, testMode: true });
  expect(mocks.select).toHaveBeenCalledExactlyOnceWith('id');
  expect(mocks.eq).toHaveBeenCalledWith('id', requestId);
  expect(mocks.eq).toHaveBeenCalledWith('intake_context->>requestMode', 'request_only_rehearsal');
  expect(mocks.eq).toHaveBeenCalledWith('intake_context->workflow->>state', 'received');
  expect(mocks.is).toHaveBeenCalledWith('visit_claim_digest', null);
  expect(mocks.is).toHaveBeenCalledWith('visit_scheduled_start', null);
  expect(mocks.insert).not.toHaveBeenCalled();
});

it('does not check the database for untrusted readbacks', async () => {
  expect((await GET(readback({ 'sec-fetch-site': 'cross-site' }))).status).toBe(403);
  expect((await GET(readback({ origin: 'https://example.invalid' }))).status).toBe(403);
  expect((await GET(readback(undefined, 'https://needthisdone.com'))).status).toBe(403);
  expect((await GET(readback(undefined, preview, '?reference=another-row'))).status).toBe(400);
  expect(mocks.auth).not.toHaveBeenCalled();
  mocks.auth.mockResolvedValueOnce({ error: { status: 401 } })
    .mockResolvedValueOnce({ error: { status: 403 } })
    .mockResolvedValueOnce({ user: { id: 'another-admin' } });
  for (const status of [401, 403, 403]) expect((await GET(readback())).status).toBe(status);
  expect(mocks.from).not.toHaveBeenCalled();
});

it('distinguishes a missing fixture from a read failure without leaking details', async () => {
  mocks.readResult.mockResolvedValueOnce({ data: null, error: null })
    .mockResolvedValueOnce({ data: { id: 'another-row' }, error: null })
    .mockResolvedValueOnce({ data: null, error: { message: 'not for the response' } });
  for (const status of [404, 404, 503]) {
    const response = await GET(readback());
    expect(response.status).toBe(status);
    expect(await response.text()).not.toMatch(/not for the response|another-row/);
  }
});
