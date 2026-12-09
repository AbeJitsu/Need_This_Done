import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ admin: vi.fn(), from: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/api-auth', () => ({ verifyAdmin: mocks.admin }));
vi.mock('@/lib/supabase', () => ({ getSupabaseAdmin: () => ({ from: mocks.from }) }));

import { POST } from '@/app/api/visit-requests/owner/clock/[reference]/route';
import { protectedVisitNoticeAtRevision } from '@/lib/protected-visit-notice-intents';
import { projectOperationalVisitArrival } from '@/lib/operational-visit-arrival';
import { APPROVED_CLOUD_SUPABASE_URL } from '@/lib/request-only-staging-profile.mjs';
import { prepareTestMeteredOffer, snapshotTestMeteredConsent } from '@/lib/visit-billing-consent';
import { initialVisitWorkflow } from '@/lib/visit-workflow';

const origin = 'https://service.example';
const reference = '00000000-0000-4000-8000-000000000001';
const owner = '00000000-0000-4000-8000-000000000002';
const userId = '00000000-0000-4000-8000-000000000003';
const bookingId = '00000000-0000-4000-8000-000000000004';
const agreementId = '00000000-0000-4000-8000-000000000005';
const base = new Date('2026-12-09T15:00:00Z');
const start = new Date(base.getTime() - 600_000).toISOString();
const end = new Date(base.getTime() + 3_600_000).toISOString();

function fixture() {
  const goals = 'An ordinary visit';
  const approvalRevision = 2;
  const offer = prepareTestMeteredOffer(
    { estimateMinutes: { travel: 8, work: 30 }, capMinutes: { travel: 10, work: 40 } },
    { revision: approvalRevision, scope: goals, start, end },
  );
  const agreement = snapshotTestMeteredConsent(offer, { agreementId, userId, consentedAt: start });
  return {
    id: reference, user_id: userId, visit_scheduled_start: start, visit_scheduled_end: end,
    updated_at: start, visit_change_request: null,
    intake_context: {
      goals, kind: 'visit_request', requestMode: 'operational_visit_v1',
      workflow: { ...initialVisitWorkflow(start), state: 'accepted', revision: 3 },
      timeSuggestion: { id: bookingId, start, end, date: '2026-12-09', time: '09:50', reply: 'works' },
      customerBookedSuggestionId: bookingId, billingApprovalRevision: approvalRevision,
      meteredBillingOffer: offer, meteredBillingConsentHistory: [agreement],
    },
  };
}

function request(body: object, source = origin) {
  return POST(new Request(origin + '/api/visit-requests/owner/clock/' + reference, {
    method: 'POST', headers: { origin: source, 'content-type': 'application/json' }, body: JSON.stringify(body),
  }), { params: Promise.resolve({ reference }) });
}

function database(initial = fixture()) {
  let row = initial;
  const read = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), maybeSingle: vi.fn(async () => ({ data: row })) };
  const write = { eq: vi.fn().mockReturnThis(), is: vi.fn().mockReturnThis(), select: vi.fn().mockReturnThis(), maybeSingle: vi.fn() };
  const update = vi.fn((patch: object) => {
    row = { ...row, ...patch };
    write.maybeSingle.mockResolvedValueOnce({ data: row });
    return write;
  });
  mocks.from.mockReturnValue({ ...read, update });
  return { read, write, update, current: () => row };
}

describe('ordinary owner clock', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(base);
    for (const [key, value] of Object.entries({
      ENV_TARGET: 'cloud', VERCEL_ENV: 'production', NEXT_PUBLIC_SUPABASE_URL: APPROVED_CLOUD_SUPABASE_URL,
      NEXT_PUBLIC_SITE_URL: origin, CALMER_REQUEST_PILOT_OWNER_ID: owner, REDIS_URL: 'redis://example.org',
      CALMER_OPERATIONAL_VISIT_ACCESS_ENABLED: 'true', CALMER_OPERATIONAL_VISIT_CLOCK_ENABLED: 'true', SKIP_CACHE: 'false',
      SKIP_EMAILS: 'true', TRANSACTIONAL_RESEND_PROVIDER: 'disabled', STRIPE_INVOICE_PROVIDER: 'disabled',
    })) vi.stubEnv(key, value);
    mocks.admin.mockResolvedValue({ user: { id: owner } });
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

  it('fails closed before database access without its flag, exact origin, pinned owner or disabled providers', async () => {
    const action = { revision: 3, step: 'depart' };
    vi.stubEnv('CALMER_OPERATIONAL_VISIT_CLOCK_ENABLED', '');
    expect((await request(action)).status).toBe(404);
    vi.stubEnv('CALMER_OPERATIONAL_VISIT_CLOCK_ENABLED', 'true');
    expect((await request(action, 'https://other.example')).status).toBe(404);
    vi.stubEnv('STRIPE_INVOICE_PROVIDER', 'stripe');
    expect((await request(action)).status).toBe(404);
    vi.stubEnv('STRIPE_INVOICE_PROVIDER', 'disabled');
    mocks.admin.mockResolvedValueOnce({ user: { id: userId } });
    expect((await request(action)).status).toBe(404);
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it('records trusted ordered events, projects arrival, closes without a charge or provider handoff', async () => {
    const db = database();
    const stamp = (mins: number) => vi.setSystemTime(base.getTime() + mins * 60_000);
    const run = async (revision: number, step: string, stage: string, paused = false) => {
      const response = await request({ revision, step, ...(step === 'checkout' ? { confirmCheckout: true } : {}) });
      expect(response.status).toBe(200);
      expect(response.headers.get('cache-control')).toBe('private, no-store');
      expect(await response.json()).toEqual({ stage, paused, revision: revision + 1, payment: 'disabled' });
    };
    await run(3, 'depart', 'travel');
    stamp(8); await run(4, 'arrive', 'waiting');
    const arrival = db.current();
    expect(protectedVisitNoticeAtRevision(arrival.intake_context, 5)).toMatchObject({ event: 'arrive', delivery: 'disabled' });
    expect(projectOperationalVisitArrival(arrival.intake_context, arrival, 'in_progress', Date.now()))
      .toEqual({ status: 'arrived', elapsedMinutes: 8, testMode: false });
    stamp(9); await run(5, 'with_customer', 'with_customer');
    stamp(10); await run(6, 'pause', 'with_customer', true);
    stamp(13); await run(7, 'resume', 'with_customer');
    stamp(15); await run(8, 'checkout', 'checked_out');
    const terminal = db.current();
    expect(protectedVisitNoticeAtRevision(terminal.intake_context, 9)).toMatchObject({ event: 'checkout', delivery: 'disabled' });
    expect(terminal.intake_context.workflow.state).toBe('completed');
    expect(terminal.intake_context).not.toHaveProperty('protectedCheckoutHandoff');
    expect(terminal.intake_context).not.toHaveProperty('arrivalTracking');
    expect(db.write.eq).toHaveBeenCalledWith('intake_context', JSON.stringify(fixture().intake_context));
    expect(db.write.eq).toHaveBeenCalledWith('user_id', userId);
    expect(db.write.is).toHaveBeenCalledWith('visit_change_request', null);
    expect((await request({ revision: 9, step: 'resume' })).status).toBe(409);
    expect(db.update).toHaveBeenCalledTimes(6);
  });

  it('allows a no-answer close only after the waiting threshold without collecting payment', async () => {
    const db = database();
    expect((await request({ revision: 3, step: 'depart' })).status).toBe(200);
    vi.setSystemTime(base.getTime() + 60_000);
    expect((await request({ revision: 4, step: 'arrive' })).status).toBe(200);
    vi.setSystemTime(base.getTime() + 20 * 60_000);
    expect((await request({ revision: 5, step: 'no_answer' })).status).toBe(409);
    vi.setSystemTime(base.getTime() + 21 * 60_000);
    const closed = await request({ revision: 5, step: 'no_answer' });
    expect(await closed.json()).toEqual({ stage: 'no_answer', paused: false, revision: 6, payment: 'disabled' });
    expect(db.current().intake_context.workflow.state).toBe('completed');
    expect(db.current().intake_context).not.toHaveProperty('meteredCheckoutPreview');
  });

  it('rejects stale revision, wrong initial transition, and missing consent before writing', async () => {
    const row = fixture();
    row.intake_context.meteredBillingConsentHistory = [];
    const db = database(row);
    expect((await request({ revision: 2, step: 'depart' })).status).toBe(409);
    expect((await request({ revision: 3, step: 'arrive' })).status).toBe(409);
    expect((await request({ revision: 3, step: 'depart' })).status).toBe(409);
    expect(db.update).not.toHaveBeenCalled();
  });

  it('does not accept browser event time or unconfirmed checkout', async () => {
    const db = database();
    expect((await request({ revision: 3, step: 'depart', atMs: 0 })).status).toBe(400);
    expect((await request({ revision: 3, step: 'checkout' })).status).toBe(400);
    expect(db.update).not.toHaveBeenCalled();
  });

  it('requires exact committed readback and reports a stale CAS separately', async () => {
    const db = database();
    db.write.maybeSingle.mockResolvedValueOnce({ data: null });
    expect((await request({ revision: 3, step: 'depart' })).status).toBe(409);
    const fresh = database();
    fresh.write.maybeSingle.mockResolvedValueOnce({ data: fixture() });
    expect((await request({ revision: 3, step: 'depart' })).status).toBe(503);
  });
});
