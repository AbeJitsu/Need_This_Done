import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { getAdminClient, getAnonClient } from '@/__tests__/lib/db-security-helpers';

const { getSupabaseAdmin } = vi.hoisted(() => ({ getSupabaseAdmin: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ getSupabaseAdmin }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: vi.fn().mockResolvedValue({ allowed: true }), RATE_LIMITS: { API_GENERAL: {} } }));
import { POST } from '@/app/api/visit-requests/route';
import { POST as status } from '@/app/api/visit-status/route';
import { GET as ownerList, POST as ownerAction } from '@/app/api/visit-requests/owner/route';
import { NextResponse } from 'next/server';
const { verifyAdmin } = vi.hoisted(() => ({ verifyAdmin: vi.fn() }));
vi.mock('@/lib/api-auth', () => ({ verifyAdmin }));

const id = randomUUID();
const fixture = { requestId: id, categories: ['home'], goals: 'Organize test shelf', minutes: 157, date: '', block: 'Flexible', participation: 'Flexible', zip: '34442', name: 'Fictional fixture', email: 'visit@example.invalid', phone: '', smsConsent: false };
const submit = (payload: object) => POST(new NextRequest('http://localhost/api/visit-requests', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }));

const upcomingDate = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const act = (reference: string, action: string, revision: number, origin = 'http://localhost', slot?: { date: string; time: string }) =>
  ownerAction(new NextRequest('http://localhost/api/visit-requests/owner', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify({ reference, action, revision, ...slot }) }));

describe('disposable local visit request persistence', () => {
  beforeAll(() => {
    getSupabaseAdmin.mockReturnValue(getAdminClient());
    vi.stubEnv('VISIT_REQUEST_TEST_MODE', 'true');
    vi.stubEnv('TRANSACTIONAL_RESEND_PROVIDER', 'fake');
    vi.stubEnv('OFFLINE_ASSEMBLY_PROOF', 'true');
  });
  afterAll(async () => {
    const db = getAdminClient();
    const operations = await db.from('provider_operations').select('id').like('idempotency_key', 'visit-test:' + id + ':%');
    const operationIds = (operations.data || []).map(row => row.id);
    if (operationIds.length) {
      await db.from('resend_transactional_messages').delete().in('operation_id', operationIds);
      await db.from('provider_operations').delete().in('id', operationIds);
    }
    await db.from('projects').delete().eq('id', id);
    vi.unstubAllEnvs();
  });
  it('stores once, returns authoritative estimate, rejects tampering and denies anonymous access', async () => {
    const created = await submit(fixture);
    expect(created.status).toBe(201);
    const receipt = await created.json();
    expect(receipt).toMatchObject({ reference: id, status: 'received', estimatedLaborCents: 19700, testMode: true, notificationTest: 'simulated' });
    const [reference, token] = receipt.trackingPath.split('#')[1].split('.');
    const track = (candidate: string) => status(new NextRequest('http://localhost/api/visit-status', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reference, token: candidate }) }));
    expect(await (await track(token)).json()).toEqual({ status: 'received', testMode: true });
    expect((await track('A'.repeat(43))).status).toBe(404);
    verifyAdmin.mockResolvedValue({ error: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) });
    expect((await ownerList()).status).toBe(403);
    expect((await act(reference, 'review', 0)).status).toBe(403);
    verifyAdmin.mockResolvedValue({ user: { id: 'local-test-owner' } });
    expect((await ownerList()).status).toBe(200);
    expect((await act(reference, 'arrive_test', 0)).status).toBe(409);
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'http://127.0.0.1:3100');
    expect((await act(reference, 'review', 0, 'http://localhost:3100')).status).toBe(403);
    expect((await act(reference, 'review', 0, 'http://127.0.0.1:3100')).status).toBe(200);
    expect((await act(reference, 'review', 0)).status).toBe(409);
    expect(await (await track(token)).json()).toEqual({ status: 'under_review', testMode: true });
    expect((await act(reference, 'accept_test', 1)).status).toBe(400);
    const acceptance = await act(reference, 'accept_test', 1, 'http://localhost', { date: upcomingDate(3), time: '10:00' });
    expect(acceptance.status).toBe(200);
    expect((await acceptance.json()).notificationTest).toBe('simulated');
    expect((await act(reference, 'card_ready_test', 2)).status).toBe(200);
    expect((await act(reference, 'arrive_test', 3)).status).toBe(200);
    expect((await act(reference, 'checkout_test', 4)).status).toBe(200);
    expect(await (await track(token)).json()).toEqual({ status: 'completed', testMode: true });
    const retry = await submit(fixture);
    expect(retry.status).toBe(200);
    expect((await retry.json()).reference).toBe(id);
    expect((await submit({ ...fixture, minutes: 158 })).status).toBe(409);
    expect((await submit({ ...fixture, estimatedLaborCents: 1 })).status).toBe(400);
    expect((await submit({ ...fixture, minutes: 481 })).status).toBe(400);
    expect((await submit({ ...fixture, email: 'real@example.com' })).status).toBe(400);
    const stored = await getAdminClient().from('projects').select('status,intake_context').eq('id', id).single();
    expect(stored.error).toBeNull();
    expect(stored.data).toMatchObject({ status: 'submitted', intake_context: { kind: 'visit_request', estimatedMinutes: 157, estimatedLaborCents: 19700, workflow: { state: 'completed', simulatedArrivalCents: 10000, simulatedFinalCents: 0 } } });
    expect(JSON.stringify(stored.data)).not.toContain(token);
    const notices = await getAdminClient().from('provider_operations').select('idempotency_key,status,provider_reference,request_metadata').like('idempotency_key', 'visit-test:' + id + ':%');
    expect(notices.error).toBeNull();
    expect(notices.data).toHaveLength(5);
    expect(notices.data?.every(notice => notice.status === 'succeeded' && notice.provider_reference?.startsWith('fake-resend-'))).toBe(true);
    expect(JSON.stringify(notices.data)).not.toContain(token);
    const anonymousNotices = await getAnonClient().from('provider_operations').select('id').limit(1);
    expect(anonymousNotices.error || anonymousNotices.data?.length === 0).toBeTruthy();
    const anonymous = await getAnonClient().from('projects').select('id').eq('id', id);
    expect(anonymous.error || anonymous.data?.length === 0).toBeTruthy();
    const expired = await getAdminClient().from('projects').update({ intake_context: { ...stored.data?.intake_context, tracking: { ...stored.data?.intake_context.tracking, expiresAt: '2000-01-01T00:00:00Z' } } }).eq('id', id);
    expect(expired.error).toBeNull();
    expect((await track(token)).status).toBe(404);
  });
  it('allows one of two competing confirmations and then allows an adjacent window', async () => {
    verifyAdmin.mockResolvedValue({ user: { id: 'local-test-owner' } });
    const ids = [randomUUID(), randomUUID()];
    const db = getAdminClient();
    vi.stubEnv('TRANSACTIONAL_RESEND_PROVIDER', 'disabled');
    try {
      for (const requestId of ids) {
        const created = await submit({ ...fixture, requestId, minutes: 120 });
        expect(created.status).toBe(201);
        expect((await act(requestId, 'review', 0)).status).toBe(200);
      }
      const date = upcomingDate(7);
      const attempt = (requestId: string, time: string) => act(requestId, 'accept_test', 1, 'http://localhost', { date, time });
      const results = await Promise.all(ids.map(requestId => attempt(requestId, '10:00')));
      expect(results.map(result => result.status).sort()).toEqual([200, 409]);
      const loser = results.findIndex(result => result.status === 409);
      expect(await results[loser].json()).toEqual({ error: 'That time overlaps another confirmed visit. Choose a different time.' });
      const rejected = await db.from('projects').select('visit_scheduled_start,intake_context').eq('id', ids[loser]).single();
      expect(rejected.error).toBeNull();
      expect(rejected.data).toMatchObject({ visit_scheduled_start: null, intake_context: { workflow: { revision: 1, state: 'under_review' } } });
      expect((await attempt(ids[loser], '12:00')).status).toBe(200);
    } finally {
      const cleanup = await db.from('projects').delete().in('id', ids);
      vi.stubEnv('TRANSACTIONAL_RESEND_PROVIDER', 'fake');
      expect(cleanup.error).toBeNull();
    }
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
