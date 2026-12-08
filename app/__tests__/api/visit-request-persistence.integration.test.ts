import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { getAdminClient, getAnonClient } from '@/__tests__/lib/db-security-helpers';

const { getSupabaseAdmin } = vi.hoisted(() => ({ getSupabaseAdmin: vi.fn() }));
// The guarded route runs its real adapter and ledger against disposable
// Supabase, but every Stripe call ends at this in-process double.
const { stripeSdk } = vi.hoisted(() => ({ stripeSdk: vi.fn() }));
vi.mock('stripe', () => ({ default: function () { return stripeSdk(); } }));
vi.mock('@/lib/supabase', () => ({ getSupabaseAdmin }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: vi.fn().mockResolvedValue({ allowed: true }), RATE_LIMITS: { API_GENERAL: {} } }));
import { POST } from '@/app/api/visit-requests/route';
import { POST as claim } from '@/app/api/visit-claims/route';
import { POST as recordConsent } from '@/app/api/visit-billing/consent/route';
import { POST as cardSetup } from '@/app/api/visit-billing/sandbox-setup/route';
import { visitMeteredRateVersion, visitMeteredRates } from '@/lib/visit-pricing';
import { readTestVisitReceipt } from '@/lib/visit-test-receipt';
import { issueTestTracking, issueTestVisitClaim, visitClaimDigest } from '@/lib/visit-tracking';
import { POST as status } from '@/app/api/visit-status/route';
import { POST as leaveFeedback } from '@/app/api/visit-requests/feedback/route';
import { POST as changeVisit } from '@/app/api/visit-requests/change/route';
import { POST as renewStatus } from '@/app/api/visit-status/renew/route';
import { GET as ownerList, POST as ownerAction } from '@/app/api/visit-requests/owner/route';
import { NextResponse } from 'next/server';
import { sendVisitTestNotifications } from '@/lib/visit-notifications';
vi.mock('@/lib/visit-notifications', async importOriginal => {
  const implementation = await importOriginal<typeof import('@/lib/visit-notifications')>();
  return { ...implementation, sendVisitTestNotifications: vi.fn(implementation.sendVisitTestNotifications) };
});
const { verifyAdmin, verifyAuth } = vi.hoisted(() => ({ verifyAdmin: vi.fn(), verifyAuth: vi.fn() }));
vi.mock('@/lib/api-auth', () => ({ verifyAdmin, verifyAuth }));

const id = randomUUID();
const fixture = { requestId: id, categories: ['home'], goals: 'Organize test shelf', minutes: 157, date: '', block: 'Flexible', participation: 'Flexible', zip: '34442', name: 'Fictional fixture', email: 'visit@example.invalid', phone: '', smsConsent: false };
const submit = (payload: object) => POST(new NextRequest('http://localhost/api/visit-requests', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }));

const upcomingDate = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const act = (reference: string, action: string, revision: number, origin = 'http://localhost', details?: object) =>
  ownerAction(new NextRequest('http://localhost/api/visit-requests/owner', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify({ reference, action, revision, ...details }) }));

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
  it('rehearses a private request without creating any appointment, token or provider operation', async () => {
    const db = getAdminClient();
    const reference = randomUUID();
    const email = `pilot-${reference}@example.invalid`;
    const { categories, goals, date, block, participation, zip, name } = fixture;
    const input = { categories, goals, date, block, participation, zip, name, requestId: reference, email, minutes: 30 };
    const submitPilot = (body: object = input, origin = 'http://localhost') => POST(new NextRequest('http://localhost/api/visit-requests', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(body),
    }));
    const env = { VISIT_REQUEST_ONLY_REHEARSAL: 'true', VISIT_METERED_CONSENT_TEST_MODE: 'false',
      TRANSACTIONAL_RESEND_PROVIDER: 'disabled', STRIPE_INVOICE_PROVIDER: 'disabled', SKIP_EMAILS: 'true' };
    const before = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
    try {
      Object.entries(env).forEach(([key, value]) => vi.stubEnv(key, value));
      vi.stubEnv('TRANSACTIONAL_RESEND_PROVIDER', 'fake');
      expect((await submitPilot()).status).toBe(503);
      vi.stubEnv('TRANSACTIONAL_RESEND_PROVIDER', 'disabled');
      expect((await submitPilot(input, 'https://other.invalid')).status).toBe(403);
      for (const extra of [{ phone: '' }, { serviceAddress: '123 Example Lane' }, { smsConsent: false }]) {
        expect((await submitPilot({ ...input, ...extra })).status).toBe(400);
      }
      const attempts = await Promise.all([submitPilot(), submitPilot()]);
      expect(attempts.map(r => r.status).sort()).toEqual([200, 201]);
      const receipt = { reference, status: 'received', estimatedLaborCents: 3000, rateVersion: visitMeteredRateVersion, requestOnly: true, testMode: true };
      for (const r of attempts) expect(await r.json()).toEqual(receipt);

      const saved = await db.from('projects').select('email,user_id,visit_claim_digest,visit_scheduled_start,intake_context').eq('id', reference).single();
      expect(saved.error).toBeNull();
      expect(saved.data).toMatchObject({ email, user_id: null, visit_claim_digest: null, visit_scheduled_start: null,
        intake_context: { requestMode: 'request_only_rehearsal', phone: null, serviceAddress: null, smsConsent: false, workflow: { state: 'received', revision: 0 } },
      });
      expect(saved.data?.intake_context?.tracking).toBeUndefined();
      expect(saved.data?.intake_context?.arrivalTracking).toBeUndefined();
      const anon = await getAnonClient().from('projects').select('id').eq('id', reference);
      expect(anon.error || anon.data?.length === 0).toBeTruthy();
      verifyAdmin.mockResolvedValueOnce({ error: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) });
      expect((await ownerList()).status).toBe(403);
      verifyAdmin.mockResolvedValueOnce({ user: { id: 'local-test-owner' } });
      const owner = await ownerList();
      expect(owner.status).toBe(200);
      const visits = (await owner.json()).visits;
      expect(visits.every((item: { requestOnly?: boolean }) => item.requestOnly === true)).toBe(true);
      expect(visits.find((item: { reference: string }) => item.reference === reference)).toMatchObject({
        requestOnly: true, replyEmail: email, actions: [], scheduledStart: null,
      });
      verifyAdmin.mockResolvedValueOnce({ user: { id: 'local-test-owner' } });
      expect((await act(reference, 'review', 0)).status).toBe(409);
      verifyAdmin.mockResolvedValueOnce({ error: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) });
      expect((await act(reference, 'record_manual_follow_up_test', 0)).status).toBe(403);
      verifyAdmin.mockResolvedValueOnce({ user: { id: 'local-test-owner' } });
      expect((await act(reference, 'record_manual_follow_up_test', 1)).status).toBe(409);
      verifyAdmin.mockResolvedValueOnce({ user: { id: 'local-test-owner' } });
      const recorded = await act(reference, 'record_manual_follow_up_test', 0);
      expect(recorded.status).toBe(200);
      const note = await recorded.json();
      expect(note).toMatchObject({ manualFollowUpAt: expect.any(String), testMode: true });
      verifyAdmin.mockResolvedValueOnce({ user: { id: 'local-test-owner' } });
      expect(await (await act(reference, 'record_manual_follow_up_test', 0)).json()).toEqual(note);
      const readback = await db.from('projects').select('visit_scheduled_start,intake_context').eq('id', reference).single();
      expect(readback.error).toBeNull();
      expect(readback.data).toMatchObject({ visit_scheduled_start: null, intake_context: {
        manualFollowUpAt: note.manualFollowUpAt, workflow: { state: 'received', revision: 0 },
      } });
      const operations = await db.from('provider_operations').select('id').like('idempotency_key', '%' + reference + '%');
      expect(operations.error).toBeNull();
      expect(operations.data).toEqual([]);
    } finally {
      await db.from('projects').delete().eq('id', reference);
      Object.entries(before).forEach(([key, value]) => vi.stubEnv(key, value));
    }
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
    vi.stubEnv('VISIT_STRIPE_SANDBOX_VISIT_ID', reference);
    try {
      const blocked = await act(reference, 'card_ready_test', 2);
      expect(blocked.status).toBe(409);
      expect(await blocked.json()).toMatchObject({ error: 'Sandbox billing is unavailable for the current test agreement.' });
    } finally {
      vi.stubEnv('VISIT_STRIPE_SANDBOX_VISIT_ID', undefined);
    }
    expect((await act(reference, 'card_ready_test', 2)).status).toBe(200);
    const arrival = await act(reference, 'arrive_test', 3);
    expect(arrival.status).toBe(200);
    expect(await arrival.json()).toEqual({ state: 'in_progress', revision: 4, testMode: true, notificationTest: 'simulated' });
    const arrivalCall = vi.mocked(sendVisitTestNotifications).mock.calls.find(([notice]) => notice.event === 'arrived' && notice.reference === reference);
    expect(arrivalCall?.[0].trackingCapability?.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const timerToken = arrivalCall![0].trackingCapability!.token;
    expect(timerToken).not.toBe(token);
    expect(await (await track(token)).json()).toEqual({ status: 'in_progress', testMode: true });
    const running = await getAdminClient().from('projects').select('intake_context').eq('id', id).single();
    expect(running.error).toBeNull();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse(running.data!.intake_context.workflow.startedAt) + 125_000);
    try {
      expect(await (await track(timerToken)).json()).toEqual({ status: 'in_progress', testMode: true, elapsedMinutes: 2 });
    } finally {
      clock.mockRestore();
    }
    expect((await act(reference, 'arrive_test', 3)).status).toBe(409);
    expect((await act(reference, 'checkout_test', 4)).status).toBe(200);
    expect(await (await track(token)).json()).toEqual({ status: 'completed', testMode: true });
    const finalTimer = await (await track(timerToken)).json();
    expect(finalTimer).toEqual({ status: 'completed', testMode: true, elapsedMinutes: expect.any(Number) });
    const retry = await submit(fixture);
    expect(retry.status).toBe(200);
    const reconciled = await retry.json();
    expect(reconciled.reference).toBe(id);
    expect(reconciled.simulatedClaimPath).toBeUndefined();
    expect((await submit({ ...fixture, minutes: 158 })).status).toBe(409);
    expect((await submit({ ...fixture, estimatedLaborCents: 1 })).status).toBe(400);
    expect((await submit({ ...fixture, minutes: 481 })).status).toBe(400);
    expect((await submit({ ...fixture, email: 'real@example.com' })).status).toBe(400);
    const stored = await getAdminClient().from('projects').select('status,intake_context').eq('id', id).single();
    expect(stored.error).toBeNull();
    expect(stored.data).toMatchObject({ status: 'submitted', intake_context: { kind: 'visit_request', estimatedMinutes: 157, estimatedLaborCents: 19700, workflow: { state: 'completed', simulatedArrivalCents: 10000, simulatedFinalCents: 0 } } });
    expect(JSON.stringify(stored.data)).not.toContain(token);
    expect(JSON.stringify(stored.data)).not.toContain(timerToken);
    const notices = await getAdminClient().from('provider_operations').select('idempotency_key,status,provider_reference,request_metadata').like('idempotency_key', 'visit-test:' + id + ':%');
    expect(notices.error).toBeNull();
    expect(notices.data).toHaveLength(7);
    expect(notices.data?.filter(row => row.idempotency_key.endsWith(':account_invite:customer'))).toHaveLength(1);
    expect(receipt.simulatedClaimPath).toMatch(/^\/visit\/claim#[0-9a-f-]{36}\.[A-Za-z0-9_-]{43}$/);
    expect(JSON.stringify(notices.data)).not.toContain(receipt.simulatedClaimPath.split('.')[1]);
    expect(notices.data?.filter(row => row.idempotency_key.endsWith(':arrived:customer'))).toHaveLength(1);
    expect(notices.data?.every(notice => notice.status === 'succeeded' && notice.provider_reference?.startsWith('fake-resend-'))).toBe(true);
    expect(JSON.stringify(notices.data)).not.toContain(token);
    expect(JSON.stringify(notices.data)).not.toContain(timerToken);
    const anonymousNotices = await getAnonClient().from('provider_operations').select('id').limit(1);
    expect(anonymousNotices.error || anonymousNotices.data?.length === 0).toBeTruthy();
    const anonymous = await getAnonClient().from('projects').select('id').eq('id', id);
    expect(anonymous.error || anonymous.data?.length === 0).toBeTruthy();
    const expired = await getAdminClient().from('projects').update({ intake_context: { ...stored.data?.intake_context, tracking: { ...stored.data?.intake_context.tracking, expiresAt: '2000-01-01T00:00:00Z' } } }).eq('id', id);
    expect(expired.error).toBeNull();
    expect((await track(token)).status).toBe(404);
    expect((await track(timerToken)).status).toBe(200);
    expect((await act(reference, 'revoke_tracking_test', 4)).status).toBe(409);
    expect((await act(reference, 'revoke_tracking_test', 5, 'https://wrong.example.invalid')).status).toBe(403);
    const revoked = await act(reference, 'revoke_tracking_test', 5);
    expect(await revoked.json()).toEqual({ state: 'completed', revision: 6, testMode: true, trackingRevoked: true });
    expect((await track(token)).status).toBe(404);
    expect((await track(timerToken)).status).toBe(404);
    expect((await act(reference, 'revoke_tracking_test', 6)).status).toBe(409);
    const afterRevocation = await getAdminClient().from('projects')
      .select('intake_context,visit_claim_digest').eq('id', id).single();
    expect(afterRevocation.data?.visit_claim_digest).toBeTruthy();
    expect(afterRevocation.data?.intake_context.workflow).toMatchObject({ state: 'completed', simulatedArrivalCents: 10000 });
  });
  it('allows one of two competing confirmations and requires drive plus break before another', async () => {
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
      const attempt = (requestId: string, time: string, driveMinutes?: number) => act(requestId, 'accept_test', 1, 'http://localhost', { date, time, driveMinutes });
      const results = await Promise.all(ids.map(requestId => attempt(requestId, '10:00')));
      expect(results.map(result => result.status).sort()).toEqual([200, 409]);
      const loser = results.findIndex(result => result.status === 409);
      expect(await results[loser].json()).toEqual({ error: 'That time overlaps another confirmed visit. Choose a different time.' });
      const rejected = await db.from('projects').select('visit_scheduled_start,intake_context').eq('id', ids[loser]).single();
      expect(rejected.error).toBeNull();
      expect(rejected.data).toMatchObject({ visit_scheduled_start: null, intake_context: { workflow: { revision: 1, state: 'under_review' } } });
      expect((await attempt(ids[loser], '20:00', 15)).status).toBe(400);
      expect((await attempt(ids[loser], '12:45')).status).toBe(409);
      const rush = await attempt(ids[loser], '12:30', 15);
      expect(rush.status).toBe(409);
      expect((await rush.json()).error).toContain('15 minutes of driving plus a separate 30-minute break');
      expect((await attempt(ids[loser], '12:45', 15)).status).toBe(200);
      const route = await db.from('projects').select('visit_route_check').eq('id', ids[loser]).single();
      expect(route.error).toBeNull();
      expect(route.data?.visit_route_check).toMatchObject({ neighborId: ids[loser === 0 ? 1 : 0], driveMinutes: 15 });
    } finally {
      const cleanup = await db.from('projects').delete().in('id', ids);
      vi.stubEnv('TRANSACTIONAL_RESEND_PROVIDER', 'fake');
      expect(cleanup.error).toBeNull();
    }
  });
  it('enforces both Eastern daily caps and releases capacity on a move or cancellation', async () => {
    verifyAdmin.mockResolvedValue({ user: { id: 'local-test-owner' } });
    vi.stubEnv('TRANSACTIONAL_RESEND_PROVIDER', 'disabled');
    const db = getAdminClient();
    const ids: string[] = [];
    async function request(minutes: number) {
      const requestId = randomUUID();
      ids.push(requestId);
      const created = await submit({ ...fixture, requestId, minutes });
      expect(created.status).toBe(201);
      const receipt = await created.json();
      expect((await act(requestId, 'review', 0)).status).toBe(200);
      return { id: requestId, path: String(receipt.trackingPath) };
    }
    const save = (id: string, date: string, time: string, action = 'accept_test', revision = 1) =>
      act(id, action, revision, 'http://localhost', { date, time, driveMinutes: 15 });
    const assertFull = async (result: Response) => {
      expect(result.status).toBe(409);
      expect(await result.json()).toEqual({ error: 'That Eastern day is full: up to two visits and eight booked hours. Choose another day.' });
    };
    try {
      const firstDay = upcomingDate(8);
      const secondDay = upcomingDate(9);
      const a = await request(60);
      const b = await request(60);
      const c = await request(60);
      expect((await save(a.id, firstDay, '09:00')).status).toBe(200);
      const attempts = await Promise.all([save(b.id, firstDay, '11:00'), save(c.id, firstDay, '13:00')]);
      expect(attempts.map(result => result.status).sort()).toEqual([200, 409]);
      const loser = attempts.findIndex(result => result.status === 409);
      await assertFull(attempts[loser]);
      expect((await save(a.id, secondDay, '16:00', 'reschedule_test', 2)).status).toBe(200);
      expect((await save([b, c][loser].id, firstDay, loser === 0 ? '11:00' : '13:00')).status).toBe(200);

      const long = await request(450);
      await assertFull(await save(long.id, secondDay, '07:45'));
      expect((await act(a.id, 'cancel_test', 3)).status).toBe(200);
      expect((await save(long.id, secondDay, '07:45')).status).toBe(200);

      const canceled = await db.from('projects').select('visit_scheduled_start,visit_scheduled_end,intake_context').eq('id', a.id).single();
      expect(canceled.error).toBeNull();
      expect(canceled.data).toMatchObject({
        visit_scheduled_start: null, visit_scheduled_end: null,
        intake_context: { workflow: { state: 'canceled', revision: 4, events: expect.arrayContaining([
          expect.objectContaining({ action: 'reschedule_test', state: 'accepted' }),
          expect.objectContaining({ action: 'cancel_test', state: 'canceled' }),
        ]) } },
      });
      const [reference, token] = a.path.split('#')[1].split('.');
      const tracked = await status(new NextRequest('http://localhost/api/visit-status', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reference, token }) }));
      expect(await tracked.json()).toEqual({ status: 'canceled', testMode: true });
    } finally {
      if (ids.length) {
        const cleanup = await db.from('projects').delete().in('id', ids);
        expect(cleanup.error).toBeNull();
      }
      vi.stubEnv('TRANSACTIONAL_RESEND_PROVIDER', 'fake');
    }
  });
  it('binds one unexpired invitation to its verified customer without broadening database access', async () => {
    const db = getAdminClient();
    const reference = randomUUID();
    const email = `visit-claim-${reference}@example.invalid`;
    const password = randomUUID() + 'x9';
    const created = await db.auth.admin.createUser({ email, password, email_confirm: true });
    expect(created.error).toBeNull();
    const user = created.data.user!;
    const expired = issueTestVisitClaim(new Date(Date.now() - 3_600_000));
    const tracking = issueTestTracking();
    const open = (token: string, origin = 'http://localhost') => claim(new NextRequest('http://localhost/api/visit-claims', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify({ reference, token }),
    }));
    try {
      expect((await db.from('projects').insert({
        id: reference, name: 'Fictional claim test', email, service: 'visit-request', message: 'Test only',
        intake_context: { kind: 'visit_request', tracking: tracking.record, workflow: { revision: 0, state: 'received', events: [] } },
        visit_claim_digest: expired.digest, visit_claim_expires_at: expired.expiresAt,
      })).error).toBeNull();
      const customer = getAnonClient();
      expect((await customer.auth.signInWithPassword({ email, password })).error).toBeNull();
      const fetched = await customer.auth.getUser();
      expect(fetched.error).toBeNull();
      const verified = fetched.data.user!;
      expect(verified.email_confirmed_at).toBeTruthy();

      verifyAuth.mockResolvedValue({ error: NextResponse.json({ error: 'Sign in' }, { status: 401 }) });
      expect((await open(expired.token)).status).toBe(401);
      verifyAuth.mockResolvedValue({ user: verified });
      expect((await open(expired.token)).status).toBe(404);
      const reissue = (revision = 0, origin = 'http://localhost') => act(reference, 'reissue_claim_test', revision, origin);
      verifyAdmin.mockResolvedValueOnce({ error: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) });
      expect((await reissue()).status).toBe(403);
      verifyAdmin.mockResolvedValue({ user: { id: 'local-test-owner' } });
      expect((await reissue(0, 'https://other.example.invalid')).status).toBe(403);
      expect((await reissue(1)).status).toBe(409);
      vi.stubEnv('TRANSACTIONAL_RESEND_PROVIDER', 'disabled');
      try { expect((await reissue()).status).toBe(404); }
      finally { vi.stubEnv('TRANSACTIONAL_RESEND_PROVIDER', 'fake'); }
      vi.mocked(sendVisitTestNotifications).mockResolvedValueOnce('failed');
      expect((await reissue()).status).toBe(503);
      const attempts = await Promise.all([reissue(), reissue()]);
      expect(attempts.map(result => result.status).sort()).toEqual([200, 409]);
      expect(await attempts.find(result => result.ok)!.json()).toEqual({ invitationReissued: true, notificationTest: 'simulated', testMode: true });
      expect((await reissue()).status).toBe(409);
      expect((await open(expired.token)).status).toBe(404);
      const issued = vi.mocked(sendVisitTestNotifications).mock.calls.filter(([notice]) => notice.reference === reference && notice.event === 'account_invite_reissued');
      expect(issued).toHaveLength(2);
      const rawToken = issued[1][0].claimPath!.split('.')[1];
      const rawInvite = { token: rawToken, digest: visitClaimDigest(rawToken) };
      expect((await open(rawInvite.token, 'https://other.example.invalid')).status).toBe(403);
      const operations = await db.from('provider_operations').select('idempotency_key,provider_reference,request_metadata')
        .like('idempotency_key', 'visit-test:' + reference + ':%');
      expect(operations.error).toBeNull();
      expect(operations.data).toHaveLength(1);
      expect(operations.data![0].provider_reference).toMatch(/^fake-resend-/);
      expect(JSON.stringify(operations.data)).not.toContain(rawToken);

      const args = { p_reference: reference, p_user: user.id, p_verified_email: email, p_digest: rawInvite.digest };
      expect((await getAnonClient().rpc('claim_visit_request', args)).error).not.toBeNull();
      expect((await customer.rpc('claim_visit_request', args)).error).not.toBeNull();
      verifyAuth.mockResolvedValue({ user: { ...verified, email_confirmed_at: undefined } });
      expect((await open(rawInvite.token)).status).toBe(404);
      verifyAuth.mockResolvedValue({ user: { ...verified, email: 'different@example.invalid' } });
      expect((await open(rawInvite.token)).status).toBe(404);
      verifyAuth.mockResolvedValue({ user: verified });
      expect((await open(tracking.token)).status).toBe(404);
      const results = await Promise.all([open(rawInvite.token), open(rawInvite.token)]);
      expect(results.map(result => result.status).sort()).toEqual([200, 404]);
      expect(await results.find(result => result.ok)!.json()).toEqual({ linked: true });
      expect((await open(rawInvite.token)).status).toBe(404);
      expect((await reissue()).status).toBe(409);

      const stored = await db.from('projects').select('user_id,visit_claim_digest,visit_claim_expires_at,intake_context').eq('id', reference).single();
      expect(stored.error).toBeNull();
      expect(stored.data).toMatchObject({ user_id: user.id, visit_claim_digest: null, visit_claim_expires_at: null, intake_context: { tracking: tracking.record } });
      expect((await customer.from('projects').select('id').eq('id', reference)).data ?? []).toEqual([]);

      // Link renewal is deliberately separate from the one-use account claim.
      const previousCache = process.env.SKIP_CACHE;
      vi.stubEnv('SKIP_CACHE', 'true');
      const renew = (origin = 'http://localhost') => renewStatus(new NextRequest('http://localhost/api/visit-status/renew', {
        method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ reference }),
      }));
      try {
        const context = { ...stored.data!.intake_context, workflow: { revision: 0, state: 'received', events: [] } };
        expect((await db.from('projects').update({ intake_context: context }).eq('id', reference)).error).toBeNull();
        expect((await renew()).status).toBe(409);
        expect((await db.from('projects').update({ intake_context: { ...context,
          tracking: { ...tracking.record, expiresAt: '2000-01-01T00:00:00Z' },
        } }).eq('id', reference)).error).toBeNull();

        expect((await renew('https://wrong.example.invalid')).status).toBe(403);
        verifyAuth.mockResolvedValue({ user: { ...verified, id: randomUUID() } });
        expect((await renew()).status).toBe(404);
        verifyAuth.mockResolvedValue({ user: verified });
        const replacements = await Promise.all([renew(), renew()]);
        expect(replacements.map(result => result.status).sort()).toEqual([200, 409]);
        const replacement = replacements.find(result => result.ok)!;
        expect(replacement.headers.get('Cache-Control')).toBe('private, no-store');
        const renewed = await replacement.json();
        expect(Date.parse(renewed.expiresAt)).toBeGreaterThan(Date.now());
        const newToken = renewed.trackingPath.split('.')[1];
        const track = (token: string) => status(new NextRequest('http://localhost/api/visit-status', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reference, token }),
        }));
        expect((await track(tracking.token)).status).toBe(404);
        expect(await (await track(newToken)).json()).toEqual({ status: 'received', testMode: true });
        const afterRenewal = await db.from('projects').select('intake_context,visit_claim_digest').eq('id', reference).single();
        expect(afterRenewal.data?.visit_claim_digest).toBeNull();
        expect(afterRenewal.data?.intake_context.tracking.expiresAt).toBe(renewed.expiresAt);
        expect(JSON.stringify(afterRenewal.data)).not.toContain(newToken);
      } finally { vi.stubEnv('SKIP_CACHE', previousCache); }
    } finally {
      const operations = await db.from('provider_operations').select('id').like('idempotency_key', 'visit-test:' + reference + ':%');
      const operationIds = (operations.data ?? []).map(row => row.id);
      if (operationIds.length) {
        await db.from('resend_transactional_messages').delete().in('operation_id', operationIds);
        await db.from('provider_operations').delete().in('id', operationIds);
      }
      await db.from('projects').delete().eq('id', reference);
      await db.auth.admin.deleteUser(user.id);
    }
  });
  it('allows one pending request from the linked account without changing the confirmed visit', async () => {
    const db = getAdminClient();
    const reference = randomUUID();
    const email = 'visit-change-' + reference + '@example.invalid';
    const created = await db.auth.admin.createUser({ email, password: randomUUID() + 'x9', email_confirm: true });
    expect(created.error).toBeNull();
    const user = created.data.user!;
    const oldCache = process.env.SKIP_CACHE;
    const oldEmail = process.env.TRANSACTIONAL_RESEND_PROVIDER;
    vi.stubEnv('SKIP_CACHE', 'true');
    vi.stubEnv('TRANSACTIONAL_RESEND_PROVIDER', 'disabled');
    try {
      expect((await submit({ ...fixture, requestId: reference, email, minutes: 60 })).status).toBe(201);
      expect((await db.from('projects').update({ user_id: user.id }).eq('id', reference)).error).toBeNull();
      verifyAdmin.mockResolvedValue({ user: { id: 'local-test-owner' } });
      expect((await act(reference, 'review', 0)).status).toBe(200);
      const readVisit = async () => {
        const row = await db.from('projects').select('visit_scheduled_start,visit_change_request,intake_context').eq('id', reference).single();
        expect(row.error).toBeNull();
        return row.data!;
      };
      const slot = { date: upcomingDate(19), time: '10:00' };
      expect((await act(reference, 'suggest_time_test', 1, 'http://localhost', { ...slot, time: '02:00' })).status).toBe(400);
      expect((await act(reference, 'suggest_time_test', 1, 'http://localhost', slot)).status).toBe(200);
      const beforeReply = await readVisit();
      expect(beforeReply).toMatchObject({ visit_scheduled_start: null, intake_context: { workflow: { state: 'under_review', revision: 2 } } });
      const suggestionId = beforeReply.intake_context.timeSuggestion.id;
      const reply = (id: string, answer = 'works') => changeVisit(new NextRequest('http://localhost/api/visit-requests/change', {
        method: 'POST', headers: { Origin: 'http://localhost', 'Content-Type': 'application/json' },
        body: JSON.stringify({ reference, suggestionId: id, reply: answer }),
      }));
      expect((await act(reference, 'accept_test', 2, 'http://localhost', slot)).status).toBe(409);
      verifyAuth.mockResolvedValueOnce({ user: { ...user, id: randomUUID() } });
      expect((await reply(suggestionId)).status).toBe(404);
      verifyAuth.mockResolvedValue({ user });
      expect((await reply(randomUUID())).status).toBe(409);
      expect((await reply(suggestionId)).status).toBe(200);
      expect((await reply(suggestionId, 'different')).status).toBe(409);
      expect((await readVisit()).visit_scheduled_start).toBeNull();
      expect((await act(reference, 'accept_test', 3, 'http://localhost', { ...slot, time: '11:00' })).status).toBe(409);
      expect((await act(reference, 'accept_test', 3, 'http://localhost', slot)).status).toBe(200);
      const scheduledStart = (await readVisit()).visit_scheduled_start;
      const request = (kind = 'cancel', start = scheduledStart, origin = 'http://localhost') =>
        changeVisit(new NextRequest('http://localhost/api/visit-requests/change', {
          method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin },
          body: JSON.stringify({ reference, scheduledStart: start, kind }),
        }));
      verifyAuth.mockResolvedValueOnce({ error: NextResponse.json({ error: 'Sign in' }, { status: 401 }) });
      expect((await request()).status).toBe(401);
      verifyAuth.mockResolvedValueOnce({ user: { ...user, id: randomUUID() } });
      expect((await request()).status).toBe(404);
      verifyAuth.mockResolvedValue({ user });
      expect((await request('cancel', scheduledStart, 'https://other.example.invalid')).status).toBe(403);
      expect((await request('cancel', '2030-01-01T12:00:00Z')).status).toBe(409);

      const attempts = await Promise.all([request(), request('reschedule')]);
      expect(attempts.map(value => value.status).sort()).toEqual([201, 409]);
      const pending = (await readVisit()).visit_change_request;
      expect(await (await request(pending.kind)).json()).toEqual({ pending: pending.kind });
      const before = await readVisit();
      expect(before).toMatchObject({ visit_scheduled_start: scheduledStart, intake_context: { workflow: { revision: 4, state: 'accepted' } } });
      const anonymous = await getAnonClient().from('projects').select('visit_change_request').eq('id', reference);
      expect(anonymous.error || anonymous.data?.length === 0).toBeTruthy();
      const dismiss = (changeId: string) => ownerAction(new NextRequest('http://localhost/api/visit-requests/owner', {
        method: 'POST', headers: { Origin: 'http://localhost', 'Content-Type': 'application/json' },
        body: JSON.stringify({ reference, revision: 4, changeId, action: 'dismiss_change_test' }),
      }));
      expect((await dismiss(randomUUID())).status).toBe(409);
      expect((await dismiss(pending.id)).status).toBe(200);
      expect((await readVisit()).visit_change_request).toBeNull();
      expect((await request()).status).toBe(201);
      expect((await act(reference, 'cancel_test', 4)).status).toBe(200);
      expect(await readVisit()).toMatchObject({ visit_scheduled_start: null, visit_change_request: null, intake_context: { workflow: { state: 'canceled' } } });
      expect((await request()).status).toBe(409);
    } finally {
      await db.from('projects').delete().eq('id', reference);
      await db.auth.admin.deleteUser(user.id);
      vi.stubEnv('TRANSACTIONAL_RESEND_PROVIDER', oldEmail);
      vi.stubEnv('SKIP_CACHE', oldCache);
    }
  });
  it('lets the verified customer book the exact priced proposal without setting up billing', async () => {
    const db = getAdminClient();
    const reference = randomUUID();
    const neighbor = randomUUID();
    const email = 'visit-book-' + reference + '@example.invalid';
    const created = await db.auth.admin.createUser({ email, password: randomUUID() + 'x9', email_confirm: true });
    expect(created.error).toBeNull();
    const user = created.data.user!;
    const oldCache = process.env.SKIP_CACHE;
    const oldEmail = process.env.TRANSACTIONAL_RESEND_PROVIDER;
    const oldMetered = process.env.VISIT_METERED_CONSENT_TEST_MODE;
    const oldConsent = process.env.VISIT_BILLING_CONSENT_TEST_MODE;
    const oldStripe = process.env.STRIPE_INVOICE_PROVIDER;
    const oldSkipEmails = process.env.SKIP_EMAILS;
    vi.stubEnv('SKIP_CACHE', 'true');
    vi.stubEnv('TRANSACTIONAL_RESEND_PROVIDER', 'disabled');
    const state = async () => {
      const result = await db.from('projects').select('visit_scheduled_start,visit_scheduled_end,intake_context').eq('id', reference).single();
      expect(result.error).toBeNull();
      return result.data!;
    };
    const respond = (suggestionId: string, reply: string) => changeVisit(new NextRequest('http://localhost/api/visit-requests/change', {
      method: 'POST', headers: { Origin: 'http://localhost', 'Content-Type': 'application/json' },
      body: JSON.stringify({ reference, suggestionId, reply }),
    }));
    try {
      expect((await submit({ ...fixture, requestId: reference, email, minutes: 60 })).status).toBe(201);
      expect((await db.from('projects').update({ user_id: user.id }).eq('id', reference)).error).toBeNull();
      verifyAdmin.mockResolvedValue({ user: { id: 'local-test-owner' } });
      expect((await act(reference, 'review', 0)).status).toBe(200);
      const offer = { date: upcomingDate(21), time: '10:00', quotedTravelMinutes: 15 };
      expect((await act(reference, 'suggest_time_test', 1, 'http://localhost', offer)).status).toBe(200);
      const first = (await state()).intake_context.timeSuggestion;
      expect(first.priceEstimate.travelCents).toBe(1500);
      verifyAuth.mockResolvedValue({ user });
      expect((await respond(first.id, 'different')).status).toBe(200);
      expect((await respond(first.id, 'book')).status).toBe(409);
      expect((await state()).visit_scheduled_start).toBeNull();
      expect((await act(reference, 'suggest_time_test', 3, 'http://localhost', { ...offer, time: '11:00' })).status).toBe(200);
      const second = (await state()).intake_context.timeSuggestion;
      verifyAuth.mockResolvedValueOnce({ user: { ...user, id: randomUUID() } });
      expect((await respond(second.id, 'book')).status).toBe(404);
      expect((await respond(first.id, 'book')).status).toBe(409);
      // A second fictional record books the same window after Abe's offer.
      // Confirm neither customer data nor any reservation leaks into the rejected reply.
      expect((await submit({ ...fixture, requestId: neighbor, email: 'neighbor-' + neighbor + '@example.invalid', minutes: 60 })).status).toBe(201);
      expect((await act(neighbor, 'review', 0)).status).toBe(200);
      expect((await act(neighbor, 'accept_test', 1, 'http://localhost', { date: offer.date, time: '11:00' })).status).toBe(200);
      const blocked = await respond(second.id, 'book');
      expect(blocked.status).toBe(409);
      expect(await blocked.json()).toEqual({
        reason: 'slot_unavailable', error: 'That time is no longer available. Ask Abe for another time.',
      });
      expect(await state()).toMatchObject({ visit_scheduled_start: null, intake_context: { workflow: { state: 'under_review', revision: 4 } } });
      expect((await db.from('projects').delete().eq('id', neighbor)).error).toBeNull();
      expect(await (await respond(second.id, 'book')).json()).toEqual({ reply: 'works', booked: true });
      expect(await (await respond(second.id, 'book')).json()).toEqual({ reply: 'works', booked: true });
      const saved = await state();
      expect(Date.parse(saved.visit_scheduled_start)).toBe(Date.parse(second.start));
      expect(Date.parse(saved.visit_scheduled_end)).toBe(Date.parse(second.end));
      expect(saved.intake_context.workflow).toMatchObject({ state: 'accepted', revision: 5 });
      expect(saved.intake_context).not.toHaveProperty('billingApprovalRevision');
      expect(saved.intake_context).not.toHaveProperty('meteredBillingOffer');
      vi.stubEnv('STRIPE_INVOICE_PROVIDER', 'disabled');
      vi.stubEnv('SKIP_EMAILS', 'true');
      vi.stubEnv('VISIT_BILLING_CONSENT_TEST_MODE', 'true');
      vi.stubEnv('VISIT_METERED_CONSENT_TEST_MODE', 'true');
      const terms = (revision: number, travel = 20) => act(reference, 'offer_booked_terms_test', revision,
        'http://localhost', { bookedTermsCaps: { travel, work: 75 } });
      expect((await terms(4)).status).toBe(409);
      expect((await terms(5, 14)).status).toBe(400);
      expect(await (await terms(5)).json()).toEqual({ offered: true, revision: 6, testMode: true });
      const withTerms = await state();
      expect(withTerms.visit_scheduled_start).toBe(saved.visit_scheduled_start);
      expect(withTerms.visit_scheduled_end).toBe(saved.visit_scheduled_end);
      expect(withTerms.intake_context.meteredBillingOffer).toMatchObject({ approvalRevision: 6,
        estimateMinutes: { travel: 15, work: 60 }, capMinutes: { travel: 20, work: 75 },
      });
      expect(withTerms.intake_context).not.toHaveProperty('meteredBillingConsentHistory');
      expect((await terms(6)).status).toBe(409);
      expect((await act(reference, 'meter_step_test', 6, 'http://localhost', { meterStep: 'depart' })).status).toBe(409);
    } finally {
      await db.from('projects').delete().in('id', [reference, neighbor]);
      await db.auth.admin.deleteUser(user.id);
      vi.stubEnv('STRIPE_INVOICE_PROVIDER', oldStripe);
      vi.stubEnv('SKIP_EMAILS', oldSkipEmails);
      vi.stubEnv('VISIT_BILLING_CONSENT_TEST_MODE', oldConsent);
      vi.stubEnv('VISIT_METERED_CONSENT_TEST_MODE', oldMetered);
      vi.stubEnv('TRANSACTIONAL_RESEND_PROVIDER', oldEmail);
      vi.stubEnv('SKIP_CACHE', oldCache);
    }
  });
  it('records metered assent and owner clock events in the linked fictional visit without billing', async () => {
    const db = getAdminClient();
    const reference = randomUUID();
    const email = `metered-${reference}@example.invalid`;
    const { data, error } = await db.auth.admin.createUser({ email, password: randomUUID() + 'n9', email_confirm: true });
    expect(error).toBeNull();
    const user = data.user!;
    const env = { VISIT_BILLING_CONSENT_TEST_MODE: 'true', VISIT_METERED_CONSENT_TEST_MODE: 'true',
      STRIPE_INVOICE_PROVIDER: 'disabled', TRANSACTIONAL_RESEND_PROVIDER: 'disabled', SKIP_EMAILS: 'true', NEXT_PUBLIC_SITE_URL: 'http://localhost' };
    const before = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
    const choice = { reference, approvalRevision: 2, termsVersion: visitMeteredRateVersion, accepted: true };
    const record = (body: object, origin = 'http://localhost') => recordConsent(new NextRequest('http://localhost/api/visit-billing/consent', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(body),
    }));
    const step = (revision: number, meterStep: string) => ownerAction(new NextRequest('http://localhost/api/visit-requests/owner', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://localhost' },
      body: JSON.stringify({ reference, revision, action: 'meter_step_test', meterStep }),
    }));
    const feedback = (rating: string) => leaveFeedback(new NextRequest('http://localhost/api/visit-requests/feedback', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://localhost' },
      body: JSON.stringify({ reference, rating }),
    }));
    const savedVisit = async () => {
      const row = await db.from('projects').select('intake_context,visit_scheduled_start,visit_scheduled_end').eq('id', reference).single();
      expect(row.error).toBeNull();
      return row.data!;
    };
    try {
      Object.entries(env).forEach(([key, value]) => vi.stubEnv(key, value));
      verifyAdmin.mockResolvedValue({ user: { id: 'local-test-owner' } });
      verifyAuth.mockResolvedValue({ user });
      const intake = await submit({ ...fixture, requestId: reference, minutes: 30, email });
      expect(intake.status).toBe(201);
      const received = await intake.json();
      expect(received).toMatchObject({ estimatedLaborCents: 3000, rateVersion: visitMeteredRateVersion });
      expect((await savedVisit()).intake_context).toMatchObject({
        estimatedMinutes: 30, estimatedLaborCents: 3000, rateVersion: visitMeteredRateVersion,
      });
      const retry = await submit({ ...fixture, requestId: reference, minutes: 30, email });
      expect(retry.status).toBe(200);
      expect(await retry.json()).toMatchObject({ estimatedLaborCents: 3000, rateVersion: visitMeteredRateVersion });
      const token = received.trackingPath.split('.')[1];
      expect((await db.from('projects').update({ user_id: user.id }).eq('id', reference)).error).toBeNull();
      expect((await act(reference, 'review', 0)).status).toBe(200);
      expect((await act(reference, 'accept_test', 1, 'http://localhost', { date: upcomingDate(13), time: '10:00' })).status).toBe(409);
      expect((await savedVisit()).intake_context.workflow).toMatchObject({ state: 'under_review', revision: 1 });
      const meteredQuote = { estimateMinutes: { travel: 15, work: 30 }, capMinutes: { travel: 20, work: 35 } };
      const slot = { date: upcomingDate(13), time: '10:00', meteredQuote };
      const path = 'http://localhost';
      expect((await act(reference, 'accept_test', 1, path, { ...slot,
        meteredQuote: { ...meteredQuote, capMinutes: { travel: 10, work: 35 } },
      })).status).toBe(400);
      expect((await act(reference, 'accept_test', 1, path, slot)).status).toBe(200);
      const saved = await savedVisit();
      const meteredBillingOffer = {
        approvalRevision: 2, scope: fixture.goals, rates: visitMeteredRates, ...meteredQuote,
        startsAt: new Date(saved.visit_scheduled_start!).toISOString(),
        endsAt: new Date(saved.visit_scheduled_end!).toISOString(),
      };
      expect(Date.parse(meteredBillingOffer.endsAt) - Date.parse(meteredBillingOffer.startsAt)).toBe(60 * 60_000);
      expect(meteredBillingOffer.capMinutes.work).toBe(35);
      expect(saved.intake_context.meteredBillingOffer).toEqual(meteredBillingOffer);
      const ownerVisits = (await (await ownerList()).json()).visits;
      const owned = ownerVisits.find((visit: { reference: string }) => visit.reference === reference);
      expect(owned).toMatchObject({ metered: true, canQuoteMetered: true, meteredOffer: meteredBillingOffer, estimatedLaborCents: null });
      expect(owned.actions).not.toContain('card_ready_test');

      const awaiting = await status(new NextRequest('http://localhost/api/visit-status', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reference, token }),
      }));
      expect(await awaiting.json()).toEqual({ status: 'quote_ready', testMode: true });
      vi.stubEnv('VISIT_METERED_CONSENT_TEST_MODE', 'false');
      expect((await record(choice)).status).toBe(404);
      vi.stubEnv('VISIT_METERED_CONSENT_TEST_MODE', 'true');
      expect((await record(choice, 'https://unrelated.invalid')).status).toBe(403);
      expect((await record({ ...choice, accepted: false })).status).toBe(400);
      expect((await record({ ...choice, approvalRevision: 1 })).status).toBe(409);
      expect((await record({ ...choice, termsVersion: 'visit-labor-v1' })).status).toBe(409);
      verifyAuth.mockResolvedValueOnce({ user: { ...user, id: randomUUID() } });
      expect((await record(choice)).status).toBe(404);
      expect((await step(2, 'depart')).status).toBe(409);
      const competing = await Promise.all([record(choice), record(choice)]);
      expect(competing.some(result => result.status === 200)).toBe(true);
      expect(competing.every(result => [200, 409].includes(result.status))).toBe(true);
      expect(await (await record(choice)).json()).toEqual({ recorded: true });
      const current = (await savedVisit()).intake_context;
      expect(current.workflow).toMatchObject({ revision: 3, state: 'accepted' });
      expect(current.billingConsentHistory).toBeUndefined();
      expect(current.meteredBillingConsentHistory).toHaveLength(1);
      expect(current.meteredBillingConsentHistory[0]).toMatchObject({ ...meteredBillingOffer, userId: user.id });
      expect((await act(reference, 'card_ready_test', 3)).status).toBe(409);
      const tracked = await status(new NextRequest('http://localhost/api/visit-status', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reference, token }),
      }));
      expect(await tracked.json()).toEqual({ status: 'accepted', testMode: true });
      expect((await act(reference, 'reschedule_test', 3, path, { date: slot.date, time: '11:30' })).status).toBe(409);
      expect((await act(reference, 'reschedule_test', 3, path, { ...slot, time: '11:30' })).status).toBe(200);
      expect((await record(choice)).status).toBe(409);
      expect((await record({ ...choice, approvalRevision: 4 })).status).toBe(200);
      expect((await savedVisit()).intake_context.meteredBillingConsentHistory).toHaveLength(2);
      const epoch = Date.now();
      const clock = vi.spyOn(Date, 'now').mockReturnValue(epoch);
      try {
        expect((await step(5, 'arrive')).status).toBe(409);
        vi.stubEnv('TRANSACTIONAL_RESEND_PROVIDER', 'fake');
        const departures = await Promise.all([step(5, 'depart'), step(5, 'depart')]);
        expect(departures.map(result => result.status).sort()).toEqual([200, 409]);
        expect(await departures.find(result => result.status === 200)!.json()).toMatchObject({ notificationTest: 'simulated' });
        const departureNotices = vi.mocked(sendVisitTestNotifications).mock.calls.filter(([notice]) => notice.reference === reference && notice.event === 'metered_departed');
        expect(departureNotices).toEqual([[{ reference, email, event: 'metered_departed' }]]);
        const trackMeter = (candidate: string) => status(new NextRequest('http://localhost/api/visit-status', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reference, token: candidate }),
        }));
        expect(await (await trackMeter(token)).json()).toEqual({ status: 'on_my_way', testMode: true });
        expect((await trackMeter('A'.repeat(43))).status).toBe(404);

        expect((await act(reference, 'reschedule_test', 6, path, { ...slot, time: '13:00' })).status).toBe(409);
        clock.mockReturnValue(epoch + 5 * 60_000);
        const arrival = await step(6, 'arrive');
        expect(arrival.status).toBe(200);
        expect(await arrival.json()).toMatchObject({ revision: 7, notificationTest: 'simulated', meter: { stage: 'waiting', contactByMs: epoch + 25 * 60_000 } });
        expect((await step(6, 'arrive')).status).toBe(409);
        const notices = vi.mocked(sendVisitTestNotifications).mock.calls.filter(([notice]) => notice.reference === reference && notice.event === 'metered_arrived');
        expect(notices).toHaveLength(1);
        const timerToken = notices[0][0].trackingCapability!.token;
        expect(timerToken).not.toBe(token);
        expect(await (await trackMeter(token)).json()).toEqual({ status: 'arrived', testMode: true });
        expect(await (await trackMeter(timerToken)).json()).toEqual({ status: 'arrived', testMode: true, elapsedMinutes: 5 });

        expect((await feedback('happy')).status).toBe(404);
        expect((await step(7, 'no_answer')).status).toBe(409);
        expect((await step(7, 'with_customer')).status).toBe(200);
        clock.mockReturnValue(epoch + 15 * 60_000);
        expect((await step(8, 'pause')).status).toBe(200);
        expect(await (await trackMeter(token)).json()).toEqual({ status: 'paused', testMode: true });
        clock.mockReturnValue(epoch + 25 * 60_000);
        expect((await step(9, 'resume')).status).toBe(200);
        clock.mockReturnValue(epoch + 30 * 60_000);
        const checkout = await step(10, 'checkout');
        expect(checkout.status).toBe(200);
        expect(await checkout.json()).toMatchObject({ revision: 11, meter: { stage: 'checked_out', elapsedSeconds: 1200 } });
        expect((await step(10, 'checkout')).status).toBe(409);
        expect(await (await trackMeter(token)).json()).toEqual({ status: 'visit_ended', testMode: true });
        clock.mockReturnValue(epoch + 40 * 60_000);
        const ownerAfterReload = (await (await ownerList()).json()).visits.find((visit: { reference: string }) => visit.reference === reference);
        expect(ownerAfterReload.meter).toMatchObject({ stage: 'checked_out', elapsedSeconds: 1200 });
        const final = (await savedVisit()).intake_context;
        expect(final.meteredVisitClock.events).toHaveLength(6);
        expect(final.testReceipt).toBeUndefined();
        expect(final.meteredCheckoutPreview).toEqual({
          kind: 'fictional_metered_checkout', agreementId: final.meteredBillingConsentHistory[1].agreementId,
          endedAtMs: epoch + 30 * 60_000, travelMinutes: 5, onSiteMinutes: 15,
          travelCents: 500, onSiteCents: 1500, totalCents: 2000,
        });
        const operations = await db.from('provider_operations').select('idempotency_key').like('idempotency_key', '%' + reference + '%');
        expect(operations.error).toBeNull();
        expect(operations.data).toHaveLength(2);
        expect(operations.data).toEqual(expect.arrayContaining([
          { idempotency_key: 'visit-test:' + reference + ':metered_departed:customer' },
          { idempotency_key: 'visit-test:' + reference + ':metered_arrived:customer' },
        ]));
        expect(final.workflow.simulatedFinalCents).toBeUndefined();
        expect(JSON.stringify(final)).not.toContain(timerToken);
        expect(await (await trackMeter(timerToken)).json()).toEqual({ status: 'visit_ended', testMode: true, elapsedMinutes: 20 });
        expect((await act(reference, 'revoke_tracking_test', 11)).status).toBe(200);
        expect((await trackMeter(timerToken)).status).toBe(404);
        expect((await trackMeter(token)).status).toBe(404);

        verifyAuth.mockResolvedValueOnce({ user: { ...user, id: randomUUID() } });
        expect((await feedback('happy')).status).toBe(404);
        vi.stubEnv('VISIT_METERED_CONSENT_TEST_MODE', 'false');
        expect((await feedback('happy')).status).toBe(404);
        vi.stubEnv('VISIT_METERED_CONSENT_TEST_MODE', 'true');
        const ratings = await Promise.all([feedback('happy'), feedback('happy')]);
        expect(ratings.map(result => result.status).sort()).toEqual([200, 201]);
        expect((await feedback('unhappy')).status).toBe(409);
        const reloaded = (await savedVisit()).intake_context;
        expect(reloaded.visitFeedback).toMatchObject({ rating: 'happy' });
        expect(reloaded.meteredCheckoutPreview).toEqual(final.meteredCheckoutPreview);
        const shown = (await (await ownerList()).json()).visits.find((visit: { reference: string }) => visit.reference === reference);
        expect(shown.feedback).toBe('happy');
        const afterFeedback = await db.from('provider_operations').select('idempotency_key').like('idempotency_key', '%' + reference + '%');
        expect(afterFeedback.error).toBeNull();
        expect(afterFeedback.data).toHaveLength(2);
        expect(afterFeedback.data).toEqual(expect.arrayContaining(operations.data ?? []));
      } finally { clock.mockRestore(); }


    } finally {
      const operations = await db.from('provider_operations').select('id').like('idempotency_key', 'visit-test:' + reference + ':%');
      const operationIds = (operations.data ?? []).map(row => row.id);
      if (operationIds.length) {
        await db.from('resend_transactional_messages').delete().in('operation_id', operationIds);
        await db.from('provider_operations').delete().in('id', operationIds);
      }
      await db.from('projects').delete().eq('id', reference);
      await db.auth.admin.deleteUser(user.id);
      Object.entries(before).forEach(([key, value]) => vi.stubEnv(key, value));
    }
  });
  it('runs one fictional guarded Stripe visit from request to recovered arrival and receipt', async () => {
    const db = getAdminClient();
    const reference = randomUUID();
    const email = `visit-sandbox-${reference}@example.invalid`;
    const userResult = await db.auth.admin.createUser({ email, password: randomUUID() + 'n9', email_confirm: true });
    expect(userResult.error).toBeNull();
    const user = userResult.data.user!;
    const savedEnv = new Map<string, string | undefined>();
    const setEnv = (values: Record<string, string>) => {
      for (const [name, value] of Object.entries(values)) {
        if (!savedEnv.has(name)) savedEnv.set(name, process.env[name]);
        vi.stubEnv(name, value);
      }
    };
    const site = 'http://localhost';
    const request = (path: string, body?: object) => new NextRequest(site + path, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: site },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const savedVisit = async () => {
      const result = await db.from('projects').select('intake_context').eq('id', reference).single();
      expect(result.error).toBeNull();
      return result.data!.intake_context;
    };
    const readLedger = () => db.from('provider_operations')
      .select('operation_type,status,provider_reference,request_metadata')
      .like('idempotency_key', 'visit-billing:sandbox:' + reference + ':%');
    try {
      setEnv({
        NEXT_PUBLIC_SITE_URL: site, VISIT_BILLING_CONSENT_TEST_MODE: 'true', OFFLINE_ASSEMBLY_PROOF: 'true',
        STRIPE_INVOICE_PROVIDER: 'disabled', TRANSACTIONAL_RESEND_PROVIDER: 'disabled', SKIP_CACHE: 'true', SKIP_EMAILS: 'true',
      });
      verifyAdmin.mockResolvedValue({ user: { id: 'local-test-operator' } });
      verifyAuth.mockResolvedValue({ user });
      expect((await submit({ ...fixture, requestId: reference, minutes: 120, email })).status).toBe(201);
      expect((await db.from('projects').update({ user_id: user.id }).eq('id', reference)).error).toBeNull();
      expect((await act(reference, 'review', 0)).status).toBe(200);
      expect((await act(reference, 'accept_test', 1, site, { date: upcomingDate(9), time: '10:00' })).status).toBe(200);
      expect((await recordConsent(request('/api/visit-billing/consent', {
        reference, approvalRevision: 2, termsVersion: 'visit-labor-v1', accepted: true,
      }))).status).toBe(200);
      const { agreementId } = (await savedVisit()).billingConsentHistory[0];
      const customer = 'cus_Disposable';
      const method = 'pm_Disposable';
      const sessionId = 'cs_test_Disposable';
      const setupId = 'seti_Disposable';
      const checkoutUrl = 'https://checkout.stripe.com/c/pay/' + sessionId;
      const tags = { visit_id: reference, visit_agreement_id: agreementId, visit_payment_purpose: 'setup' };
      const session = {
        id: sessionId, object: 'checkout.session', livemode: false, mode: 'setup', status: 'open',
        amount_total: null, payment_intent: null, payment_status: 'no_payment_required', customer,
        client_reference_id: reference, setup_intent: null, metadata: tags, url: checkoutUrl,
      };
      const intents = new Map<string, Record<string, unknown>>();
      const create = vi.fn(async (params: { metadata: { visit_payment_purpose: string }; confirm: boolean }) => {
        expect(params.confirm).toBe(false);
        const id = params.metadata.visit_payment_purpose === 'arrival' ? 'pi_DisposableArrival' : 'pi_DisposableCheckout';
        const intent = { ...params, id, object: 'payment_intent', livemode: false, status: 'requires_confirmation', amount_received: 0 };
        intents.set(id, intent);
        return intent;
      });
      const confirm = vi.fn(async (id: string) => {
        const draft = intents.get(id)!;
        const paid = { ...draft, status: 'succeeded', amount_received: draft.amount };
        intents.set(id, paid);
        if (id === 'pi_DisposableArrival') throw new Error('Fictional timeout after successful confirmation');
        return paid;
      });
      const retrieve = vi.fn(async (id: string) => intents.get(id));
      stripeSdk.mockReturnValue({
        checkout: { sessions: { create: vi.fn().mockResolvedValue(session),
          retrieve: vi.fn().mockResolvedValue({ ...session, status: 'complete', setup_intent: setupId, url: null }) } },
        setupIntents: { retrieve: vi.fn().mockResolvedValue({
          id: setupId, object: 'setup_intent', livemode: false, status: 'succeeded',
          customer, payment_method: method, usage: 'off_session', metadata: tags,
        }) },
        paymentIntents: { create, confirm, retrieve },
      });
      setEnv({
        OFFLINE_ASSEMBLY_PROOF: 'false', VISIT_STRIPE_SANDBOX_MODE: 'approved-test',
        VISIT_STRIPE_SANDBOX_SECRET_KEY: 'rk_test_SDKDoubleOnly', VISIT_STRIPE_SANDBOX_VISIT_ID: reference,
        VISIT_STRIPE_SANDBOX_AGREEMENT_ID: agreementId, VISIT_STRIPE_SANDBOX_CUSTOMER_ID: customer,
        VISIT_STRIPE_SANDBOX_SETTLEMENT_MODE: 'approved-test', VISIT_STRIPE_SANDBOX_ARRIVAL_EXECUTION: 'approved-test',
        VISIT_STRIPE_SANDBOX_CHECKOUT_EXECUTION: 'approved-test',
      });
      expect((await act(reference, 'card_ready_test', 3)).status).toBe(409);
      expect(await (await cardSetup(request('/api/visit-billing/sandbox-setup?action=start'))).json()).toEqual({ checkoutUrl });
      expect(await (await cardSetup(request('/api/visit-billing/sandbox-setup?action=verify'))).json()).toEqual({ setup: 'verified' });
      expect(create).not.toHaveBeenCalled();
      expect((await act(reference, 'card_ready_test', 3)).status).toBe(200);
      expect((await act(reference, 'arrive_test', 4)).status).toBe(503);
      const interrupted = await savedVisit();
      expect(interrupted.workflow).toMatchObject({ state: 'card_ready', revision: 4 });
      expect(interrupted.workflow.startedAt).toBeUndefined();
      expect(interrupted.billingArrivalClaim).toBe(agreementId);
      expect((await readLedger()).data).toContainEqual(expect.objectContaining({
        operation_type: 'visit_arrival_charge_sandbox', status: 'pending', provider_reference: 'pi_DisposableArrival',
      }));
      expect((await act(reference, 'arrive_test', 4)).status).toBe(200);
      expect((await act(reference, 'arrive_test', 4)).status).toBe(409);
      const startedAt = (await savedVisit()).workflow.startedAt;
      expect(typeof startedAt).toBe('string');
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(Date.parse(startedAt) + 75 * 60_000));
      expect((await act(reference, 'checkout_test', 5)).status).toBe(200);
      expect((await act(reference, 'checkout_test', 5)).status).toBe(409);
      const completed = await savedVisit();
      expect(completed.workflow).toMatchObject({ state: 'completed', revision: 6 });
      expect(readTestVisitReceipt(completed.testReceipt, completed.workflow)).toMatchObject({
        laborCents: 11500, arrivalCents: 10000, finalCents: 1500, billableMinutes: 75,
      });
      const ledger = await readLedger();
      expect(ledger.error).toBeNull();
      expect(ledger.data).toHaveLength(4);
      for (const [phase, amount, providerId] of [['arrival', 10000, 'pi_DisposableArrival'], ['checkout', 1500, 'pi_DisposableCheckout']]) {
        expect(ledger.data).toContainEqual(expect.objectContaining({
          operation_type: 'visit_' + phase + '_charge_sandbox', status: 'succeeded', provider_reference: providerId,
          request_metadata: expect.objectContaining({ amount_cents: amount, sandbox: true }),
        }));
      }
      expect(create).toHaveBeenCalledTimes(2);
      expect(confirm).toHaveBeenCalledTimes(2);
      expect(vi.mocked(sendVisitTestNotifications).mock.calls.filter(([notice]) => notice.reference === reference
        && ['card_ready', 'arrived', 'receipt'].includes(notice.event))).toEqual([]);
    } finally {
      vi.useRealTimers();
      stripeSdk.mockReset();
      for (const [name, original] of savedEnv) vi.stubEnv(name, original);
      await db.from('provider_operations').delete().like('idempotency_key', 'visit-billing:sandbox:' + reference + ':%');
      await db.from('projects').delete().eq('id', reference);
      await db.auth.admin.deleteUser(user.id);
    }
  }, 20_000);

  it('fails closed outside local test mode', async () => {
    vi.stubEnv('VISIT_REQUEST_TEST_MODE', 'false');
    expect((await submit(fixture)).status).toBe(503);
    expect((await claim(new NextRequest('http://localhost/api/visit-claims', { method: 'POST' }))).status).toBe(404);
    vi.stubEnv('VISIT_REQUEST_TEST_MODE', 'true');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example.invalid');
    expect((await submit(fixture)).status).toBe(503);
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://127.0.0.1:54321');
  });
});
