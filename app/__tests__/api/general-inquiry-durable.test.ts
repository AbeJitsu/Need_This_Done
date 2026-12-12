import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';

const dependencies = vi.hoisted(() => ({ from: vi.fn(), rateLimit: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase', () => ({ getSupabaseAdmin: () => ({ from: dependencies.from }) }));
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: dependencies.rateLimit, RATE_LIMITS: { API_GENERAL: { maxAttempts: 40, windowSeconds: 60 } } }));

import { POST } from '@/app/api/contact/inquiry/route';
import { APPROVED_CLOUD_SUPABASE_URL } from '@/lib/request-only-staging-profile.mjs';

const origin = 'https://service.example';
const reference = '00000000-0000-4000-8000-000000000001';
const fields = { name: 'Fictional Reader', email: 'reader@example.org', question: 'Can I ask a question?' };
const request = (data: object = { reference, ...fields }, src = origin) => new Request(origin + '/api/contact/inquiry', {
  method: 'POST', headers: { origin: src, 'content-type': 'application/json' }, body: JSON.stringify(data),
});
const table = { select: vi.fn().mockReturnThis(), insert: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
  single: vi.fn(), maybeSingle: vi.fn() };
beforeEach(() => {
  vi.clearAllMocks();
  dependencies.from.mockReturnValue(table);
  table.single.mockResolvedValue({ data: { id: reference }, error: null });
  table.maybeSingle.mockResolvedValue({ data: null, error: null });
  dependencies.rateLimit.mockResolvedValue({ allowed: true, unavailable: false });
  for (const [key, value] of Object.entries({
    CALMER_GENERAL_INQUIRY_ENABLED: 'true', ENV_TARGET: 'cloud', VERCEL_ENV: 'production', OFFLINE_ASSEMBLY_PROOF: 'false',
    NEXT_PUBLIC_SUPABASE_URL: APPROVED_CLOUD_SUPABASE_URL, NEXT_PUBLIC_SITE_URL: origin, REDIS_URL: 'fixture-only',
    SKIP_CACHE: 'false', CALMER_REQUEST_PILOT_OWNER_ID: '00000000-0000-4000-8000-000000000002',
  })) vi.stubEnv(key, value);
});
afterEach(() => vi.unstubAllEnvs());

it('saves only a question in the separate table and returns the exact saved reference', async () => {
  const response = await POST(request());
  expect(response.status).toBe(201);
  expect(await response.json()).toEqual({ outcome: 'inquiry_received', reference, saved: true, booked: false, sent: false });
  expect(dependencies.from).toHaveBeenCalledExactlyOnceWith('general_inquiries');
  expect(table.insert).toHaveBeenCalledExactlyOnceWith({ id: reference, ...fields, submission_fingerprint: expect.stringMatching(/^[a-f0-9]{64}$/) });
  expect(table.select).toHaveBeenCalledExactlyOnceWith('id');
});

it('reconciles only an exact unchanged retry; a different payload does not disclose any saved question', async () => {
  table.single.mockResolvedValue({ data: null, error: { code: '23505' } });
  table.maybeSingle.mockResolvedValue({ data: { id: reference,
    submission_fingerprint: createHash('sha256').update(JSON.stringify(fields)).digest('hex') }, error: null });
  expect((await POST(request())).status).toBe(200);
  expect(table.eq).toHaveBeenCalledWith('id', reference);
  const changed = await POST(request({ reference, ...fields, question: 'Different question.' }));
  expect(changed.status).toBe(409);
  expect(await changed.text()).not.toContain(fields.question);
});

it('does not touch the database while closed, off origin, invalid, or quota unavailable', async () => {
  vi.stubEnv('CALMER_GENERAL_INQUIRY_ENABLED', undefined);
  expect((await POST(request())).status).toBe(404);
  vi.stubEnv('CALMER_GENERAL_INQUIRY_ENABLED', 'true');
  expect((await POST(request(undefined, 'https://elsewhere.example'))).status).toBe(404);
  expect((await POST(request({ reference, ...fields, service: 'visit-request' }))).status).toBe(400);
  dependencies.rateLimit.mockResolvedValueOnce({ allowed: false, unavailable: true });
  expect((await POST(request())).status).toBe(503);
  expect(dependencies.from).not.toHaveBeenCalled();
});

it('does not acknowledge an unverified or wrong saved receipt', async () => {
  table.single.mockResolvedValue({ data: { id: 'wrong' }, error: null });
  expect((await POST(request())).status).toBe(503);
});
