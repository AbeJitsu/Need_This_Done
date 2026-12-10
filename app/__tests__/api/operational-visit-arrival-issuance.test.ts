import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
const mocks = vi.hoisted(() => ({ verifyAdmin: vi.fn(), getSupabaseAdmin: vi.fn(), send: vi.fn() }));
vi.mock('@/lib/api-auth', () => ({ verifyAdmin: mocks.verifyAdmin }));
vi.mock('@/lib/supabase', () => ({ getSupabaseAdmin: mocks.getSupabaseAdmin }));
vi.mock('@/lib/transactional-email-service', () => ({ sendDurableTransactionalEmail: mocks.send }));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: vi.fn().mockResolvedValue({ allowed: true }), RATE_LIMITS: { API_GENERAL: {} },
}));
import { NextRequest } from 'next/server';
import { POST as readStatus } from '@/app/api/visit-status/route';
import { POST } from '@/app/api/visit-requests/owner/arrival-link/[reference]/simulate/route';
import { simulateOperationalArrivalIssuance } from '@/lib/operational-visit-arrival-issuance';
import { prepareTestMeteredOffer, snapshotTestMeteredConsent } from '@/lib/visit-billing-consent';
import { issueTestTracking, verifiedVisitTrackingScope } from '@/lib/visit-tracking';
import { initialVisitWorkflow } from '@/lib/visit-workflow';
import type { DurableTransactionalEmail } from '@/lib/transactional-email-service';

const reference = '00000000-0000-4000-8000-000000000001';
const userId = '00000000-0000-4000-8000-000000000002';
const agreementId = '00000000-0000-4000-8000-000000000003';
const bookingId = '00000000-0000-4000-8000-000000000004';
const ownerId = '00000000-0000-4000-8000-000000000005';
const email = 'customer@example.invalid';
const siteUrl = 'http://127.0.0.1:3000';
const now = Date.parse('2026-10-01T14:07:00Z');
const start = new Date(now - 10 * 60_000).toISOString();
const end = new Date(now + 60 * 60_000).toISOString();
const scope = 'Private request';
const status = issueTestTracking(new Date(now));
function snapshot() {
  const offer = prepareTestMeteredOffer({ estimateMinutes: { travel: 1, work: 30 }, capMinutes: { travel: 1, work: 30 } },
    { revision: 2, scope, start, end });
  return {
    id: reference, user_id: userId, email, updated_at: start,
    visit_scheduled_start: start, visit_scheduled_end: end, visit_change_request: null,
    intake_context: {
      kind: 'visit_request', requestMode: 'operational_visit_v1', goals: scope,
      workflow: { ...initialVisitWorkflow(start), state: 'in_progress', revision: 3, startedAt: new Date(now - 130_000).toISOString() },
      tracking: status.record,
      billingApprovalRevision: 2, meteredBillingOffer: offer,
      meteredBillingConsentHistory: [snapshotTestMeteredConsent(offer, { agreementId, userId, consentedAt: start })],
      timeSuggestion: { id: bookingId, start, end, date: '2026-10-01', time: '10:00', reply: 'works' },
      customerBookedSuggestionId: bookingId,
      operationalVisitClock: { version: 1, bookingId, approvalRevision: 2, agreementId, events: [
        { action: 'depart', atMs: now - 130_000, actorId: ownerId },
        { action: 'arrive', atMs: now - 65_000, actorId: ownerId },
      ] },
    },
  };
}
const input = (saved: unknown = snapshot()) => ({ reference, verifiedAccountEmail: email, siteUrl, now, saved });

async function guestCheckpoint<T>(name: string, run: () => T | Promise<T>): Promise<T> {
  try { return await run(); }
  catch (cause) { throw new Error('CALMER first failed checkpoint: ' + name, { cause }); }
}

describe('ordinary arrival link simulation', () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); vi.clearAllMocks(); });
  it('keeps the route closed if switched off, non-loopback, or no fake transport', async () => {
    const request = (origin = siteUrl) => new Request(origin + '/api/arrival', { method: 'POST', headers: { origin } });
    const params = { params: Promise.resolve({ reference }) };
    expect((await POST(request(), params)).status).toBe(404);
    for (const [key, value] of Object.entries({
      CALMER_OPERATIONAL_VISIT_ARRIVAL_SIMULATION_ENABLED: 'true', SKIP_EMAILS: 'true',
      TRANSACTIONAL_RESEND_PROVIDER: 'fake', CALMER_REQUEST_PILOT_OWNER_ID: ownerId,
    })) vi.stubEnv(key, value);
    expect((await POST(request('https://hosted.example'), params)).status).toBe(404);
    vi.stubEnv('TRANSACTIONAL_RESEND_PROVIDER', 'disabled');
    expect((await POST(request(), params)).status).toBe(404);
    expect(mocks.verifyAdmin).not.toHaveBeenCalled();
    expect(mocks.getSupabaseAdmin).not.toHaveBeenCalled();
  });

  it('opens the exact issued fake arrival fragment through the real scoped status API', async () => {
    for (const [key, value] of Object.entries({
      ENV_TARGET: 'local', VERCEL_ENV: 'development', VISIT_REQUEST_TEST_MODE: 'true',
      NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321', NEXT_PUBLIC_SITE_URL: siteUrl,
      OFFLINE_ASSEMBLY_PROOF: 'true', SKIP_EMAILS: 'true',
      TRANSACTIONAL_RESEND_PROVIDER: 'fake', STRIPE_INVOICE_PROVIDER: 'disabled',
      CALMER_OPERATIONAL_VISIT_ARRIVAL_SIMULATION_ENABLED: 'true',
      CALMER_OPERATIONAL_VISIT_ARRIVAL_STATUS_ENABLED: 'true',
      CALMER_OPERATIONAL_VISIT_CLOCK_ENABLED: 'true',
      CALMER_OPERATIONAL_VISIT_LIFECYCLE_SIMULATION_ENABLED: 'true',
      CALMER_OPERATIONAL_VISIT_CLOCK_NOTICE_SIMULATION_ENABLED: 'true',
      CALMER_REQUEST_PILOT_OWNER_ID: ownerId,
      CALMER_LOCAL_TEST_CARD_EVIDENCE_VISIT_ID: reference,
      CALMER_LOCAL_TEST_CARD_EVIDENCE_USER_ID: userId,
    })) vi.stubEnv(key, value);
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    let row = { ...snapshot(), intake_context: snapshot().intake_context as Record<string, unknown> };
    const query = {
      select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), is: vi.fn().mockReturnThis(),
      update: vi.fn((patch: { intake_context: Record<string, unknown> }) => {
        row = { ...row, ...patch };
        return query;
      }),
      maybeSingle: vi.fn(async () => ({ data: row })),
    };
    const getUserById = vi.fn(async () => ({ data: { user: { id: userId, email, email_confirmed_at: start } } }));
    mocks.verifyAdmin.mockResolvedValue({ user: { id: ownerId } });
    mocks.getSupabaseAdmin.mockReturnValue({ from: () => query, auth: { admin: { getUserById } } });
    mocks.send.mockImplementation(async (message: DurableTransactionalEmail) => 'fake-resend-' + message.operationKey);

    const [issuedReference, arrivalToken] = await guestCheckpoint('01 Saved arrival issues one private fake link', async () => {
      const issue = await POST(new Request(siteUrl + '/api/visit-requests/owner/arrival-link/' + reference + '/simulate', {
        method: 'POST', headers: { origin: siteUrl, 'sec-fetch-site': 'same-origin' },
      }), { params: Promise.resolve({ reference }) });
      expect(issue.status).toBe(200);
      expect(await issue.json()).toEqual({ outcome: 'simulated', delivery: 'simulated_only' });
      expect(mocks.send).toHaveBeenCalledTimes(1);
      const fragment = (mocks.send.mock.calls[0][0] as DurableTransactionalEmail).text.match(/\/visit#([^\s]+)/)?.[1] ?? '';
      const [issuedReference, arrivalToken] = fragment.split('.');
      expect(issuedReference).toBe(reference);
      expect(arrivalToken).toHaveLength(43);
      expect(JSON.stringify(row)).not.toContain(arrivalToken);
      return [issuedReference, arrivalToken];
    });

    const lookup = (token: string, origin = siteUrl) => readStatus(new NextRequest(siteUrl + '/api/visit-status', {
      method: 'POST', headers: { origin, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' },
      body: JSON.stringify({ reference: issuedReference, token }),
    }));
    await guestCheckpoint('02 Issued guest link reads the saved timer', async () => {
      const arrival = await lookup(arrivalToken);
      expect(arrival.status).toBe(200);
      expect(await arrival.json()).toEqual({ status: 'arrived', elapsedMinutes: 2, testMode: true });
    });
    await guestCheckpoint('03 General link and wrong owner stay outside the timer', async () => {
      const general = await lookup(status.token);
      expect(general.status).toBe(200);
      expect(await general.json()).toEqual({ status: 'in_progress', testMode: true });
      expect((await lookup(arrivalToken, 'http://localhost:3000')).status).toBe(404);
      vi.stubEnv('CALMER_OPERATIONAL_VISIT_ARRIVAL_SIMULATION_ENABLED', 'false');
      expect((await lookup(arrivalToken)).status).toBe(404);
      expect(await (await lookup(status.token)).json()).toEqual({ status: 'in_progress', testMode: true });
      vi.stubEnv('CALMER_OPERATIONAL_VISIT_ARRIVAL_SIMULATION_ENABLED', 'true');

      const scopedContext = row.intake_context;
      const savedClock = snapshot().intake_context.operationalVisitClock;
      row.intake_context = { ...scopedContext, operationalVisitClock: { ...savedClock,
        events: savedClock.events.map(event => ({ ...event, actorId: userId })),
      } };
      expect((await lookup(arrivalToken)).status).toBe(404);
      row.intake_context = scopedContext;
    });
    await guestCheckpoint('04 Expired guest link stops working', async () => {
      clock.mockReturnValue(now + 24 * 60 * 60 * 1000);
      const expired = await lookup(arrivalToken);
      expect(expired.status).toBe(404);
      expect(await expired.json()).toEqual({ error: 'This tracking link is unavailable.' });
    });
  });

  it('requires available custody, matching recipient and an actual arrival', async () => {
    const ports = { compareAndSave: vi.fn(), takeCustody: vi.fn() };
    expect(await simulateOperationalArrivalIssuance(input(), null)).toBe('disabled');
    expect(await simulateOperationalArrivalIssuance({ ...input(), verifiedAccountEmail: 'other@example.invalid' }, ports)).toBe('unavailable');
    const row = snapshot();
    row.intake_context.operationalVisitClock.events.pop();
    expect(await simulateOperationalArrivalIssuance(input(row), ports)).toBe('unavailable');
    expect(ports.compareAndSave).not.toHaveBeenCalled();
    expect(ports.takeCustody).not.toHaveBeenCalled();
  });

  it('saves only digest and sends only the committed arrival-scoped capability', async () => {
    const row = snapshot();
    let saved: Record<string, unknown> | undefined;
    const ports = {
      compareAndSave: vi.fn(async (_previous: unknown, next: Record<string, unknown>) => {
        saved = next;
        return { ...row, intake_context: next };
      }),
      takeCustody: vi.fn(async (message: DurableTransactionalEmail) => 'fake-resend-' + message.operationKey),
    };
    expect(await simulateOperationalArrivalIssuance(input(row), ports)).toBe('simulated');
    const message = ports.takeCustody.mock.calls[0][0];
    const token = message.text.match(/\/visit#[a-f0-9-]{36}\.([A-Za-z0-9_-]{43})/)?.[1] ?? '';
    expect(token).toHaveLength(43);
    expect(JSON.stringify(saved)).not.toContain(token);
    expect(verifiedVisitTrackingScope({ tracking: saved?.tracking, arrivalTracking: saved?.arrivalTracking }, token, now)).toBe('arrival');
    expect(verifiedVisitTrackingScope({ tracking: saved?.tracking, arrivalTracking: saved?.arrivalTracking }, status.token, now)).toBe('status');
    expect(await simulateOperationalArrivalIssuance(input({ ...row, intake_context: saved }), ports)).toBe('already_recorded');
    expect(ports.takeCustody).toHaveBeenCalledTimes(1);
  });

  it('does not deliver after lost compare or mismatched saved state', async () => {
    const ports = { compareAndSave: vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(snapshot()), takeCustody: vi.fn() };
    expect(await simulateOperationalArrivalIssuance(input(), ports)).toBe('conflict');
    expect(await simulateOperationalArrivalIssuance(input(), ports)).toBe('needs_review');
    expect(ports.takeCustody).not.toHaveBeenCalled();
  });
});
