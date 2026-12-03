import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { getAdminClient, getAnonClient } from '@/__tests__/lib/db-security-helpers';

const { getSupabaseAdmin } = vi.hoisted(() => ({ getSupabaseAdmin: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ getSupabaseAdmin }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: vi.fn().mockResolvedValue({ allowed: true }), RATE_LIMITS: { API_GENERAL: {} } }));
import { POST } from '@/app/api/visit-requests/route';

const id = randomUUID();
const fixture = { requestId: id, categories: ['home'], goals: 'Organize test shelf', minutes: 157, date: '', block: 'Flexible', participation: 'Flexible', zip: '34442', name: 'Fictional fixture', email: 'visit@example.invalid', phone: '', smsConsent: false };
const submit = (payload: object) => POST(new NextRequest('http://localhost/api/visit-requests', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }));

describe('disposable local visit request persistence', () => {
  beforeAll(() => {
    getSupabaseAdmin.mockReturnValue(getAdminClient());
    vi.stubEnv('VISIT_REQUEST_TEST_MODE', 'true');
  });
  afterAll(async () => {
    await getAdminClient().from('projects').delete().eq('id', id);
    vi.unstubAllEnvs();
  });
  it('stores once, returns authoritative estimate, rejects tampering and denies anonymous access', async () => {
    const created = await submit(fixture);
    expect(created.status).toBe(201);
    expect(await created.json()).toMatchObject({ reference: id, status: 'received', estimatedLaborCents: 19700, testMode: true });
    const retry = await submit(fixture);
    expect(retry.status).toBe(200);
    expect((await retry.json()).reference).toBe(id);
    expect((await submit({ ...fixture, minutes: 158 })).status).toBe(409);
    expect((await submit({ ...fixture, estimatedLaborCents: 1 })).status).toBe(400);
    expect((await submit({ ...fixture, minutes: 481 })).status).toBe(400);
    expect((await submit({ ...fixture, email: 'real@example.com' })).status).toBe(400);
    const stored = await getAdminClient().from('projects').select('status,intake_context').eq('id', id).single();
    expect(stored.error).toBeNull();
    expect(stored.data).toMatchObject({ status: 'submitted', intake_context: { kind: 'visit_request', estimatedMinutes: 157, estimatedLaborCents: 19700 } });
    const anonymous = await getAnonClient().from('projects').select('id').eq('id', id);
    expect(anonymous.error || anonymous.data?.length === 0).toBeTruthy();
  });
  it('fails closed outside local test mode', async () => {
    vi.stubEnv('VISIT_REQUEST_TEST_MODE', 'false');
    expect((await submit(fixture)).status).toBe(503);
    vi.stubEnv('VISIT_REQUEST_TEST_MODE', 'true');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example.invalid');
    expect((await submit(fixture)).status).toBe(503);
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://127.0.0.1:54321');
  });
});
