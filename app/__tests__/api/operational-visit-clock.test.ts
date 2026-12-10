import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ admin: vi.fn(), from: vi.fn(), after: vi.fn(), simulate: vi.fn(), Stripe: vi.fn() }));
vi.mock('stripe', () => ({ default: mocks.Stripe }));
vi.mock('server-only', () => ({}));
vi.mock('next/server', async importOriginal => ({
  ...await importOriginal<typeof import('next/server')>(), after: mocks.after,
}));
vi.mock('@/lib/operational-clock-notice-simulation', () => ({
  simulateSavedOperationalClockNotice: mocks.simulate,
}));
vi.mock('@/lib/api-auth', () => ({ verifyAdmin: mocks.admin }));
vi.mock('@/lib/supabase', () => ({ getSupabaseAdmin: () => ({ from: mocks.from }) }));

import { GET, POST } from '@/app/api/visit-requests/owner/clock/[reference]/route';
import { protectedVisitNoticeAtRevision } from '@/lib/protected-visit-notice-intents';
import { projectOperationalVisitArrival } from '@/lib/operational-visit-arrival';
import { APPROVED_CLOUD_SUPABASE_URL } from '@/lib/request-only-staging-profile.mjs';
import { prepareTestMeteredOffer, snapshotTestMeteredConsent } from '@/lib/visit-billing-consent';
import { initialVisitWorkflow } from '@/lib/visit-workflow';

import { associateOperationalBookedStripeTestCard, operationalBookedStripeTestCardKey, verifiedOperationalPreBookingStripeTest } from '@/lib/operational-pre-booking-stripe-test';
import { visitMeteredRates } from '@/lib/visit-pricing';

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

const localOrigin = 'http://127.0.0.1:3000';

function localProfile() {
  for (const [key, value] of Object.entries({
    ENV_TARGET: 'local', VERCEL_ENV: 'development', NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321',
    NEXT_PUBLIC_SITE_URL: localOrigin, VISIT_REQUEST_TEST_MODE: 'true', OFFLINE_ASSEMBLY_PROOF: 'true',
    CALMER_OPERATIONAL_VISIT_LIFECYCLE_SIMULATION_ENABLED: 'true',
    CALMER_OPERATIONAL_VISIT_CLOCK_NOTICE_SIMULATION_ENABLED: 'true',
    CALMER_LOCAL_TEST_CARD_EVIDENCE_VISIT_ID: reference, CALMER_LOCAL_TEST_CARD_EVIDENCE_USER_ID: userId,
    TRANSACTIONAL_RESEND_PROVIDER: 'fake',
  })) vi.stubEnv(key, value);
}

function request(body: object, source = origin, target = origin, ref = reference, suffix = '') {
  return POST(new Request(target + '/api/visit-requests/owner/clock/' + ref + suffix, {
    method: 'POST', headers: { origin: source, 'content-type': 'application/json' }, body: JSON.stringify(body),
  }), { params: Promise.resolve({ reference: ref }) });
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
    expect(mocks.after).not.toHaveBeenCalled();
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
  it('refuses a local clock mutation unless the entire fictional profile and its three pins match', async () => {
    localProfile();
    const action = { revision: 3, step: 'depart' };
    const localRequest = () => request(action, localOrigin, localOrigin);
    const wrong = {
      CALMER_OPERATIONAL_VISIT_CLOCK_NOTICE_SIMULATION_ENABLED: 'false',
      CALMER_OPERATIONAL_VISIT_LIFECYCLE_SIMULATION_ENABLED: 'false',
      CALMER_OPERATIONAL_VISIT_CLOCK_ENABLED: 'false',
      VISIT_REQUEST_TEST_MODE: 'false',
      VERCEL_ENV: 'production',
      ENV_TARGET: 'cloud',
      NEXT_PUBLIC_SUPABASE_URL: APPROVED_CLOUD_SUPABASE_URL,
      NEXT_PUBLIC_SITE_URL: localOrigin + '/?',
      OFFLINE_ASSEMBLY_PROOF: 'false',
      SKIP_EMAILS: 'false',
      STRIPE_INVOICE_PROVIDER: 'stripe',
      TRANSACTIONAL_RESEND_PROVIDER: 'resend',
      CALMER_REQUEST_PILOT_OWNER_ID: 'invalid',
      CALMER_LOCAL_TEST_CARD_EVIDENCE_USER_ID: owner,
      CALMER_LOCAL_TEST_CARD_EVIDENCE_VISIT_ID: 'invalid',
    };
    for (const [key, value] of Object.entries(wrong)) {
      const previous = process.env[key];
      vi.stubEnv(key, value);
      expect((await localRequest()).status, key).toBe(404);
      vi.stubEnv(key, previous);
    }
    expect((await request(action, origin, localOrigin)).status).toBe(404);
    expect((await request(action, localOrigin, localOrigin, bookingId)).status).toBe(404);
    expect((await request(action, localOrigin, localOrigin, reference, '?')).status).toBe(404);
    mocks.admin.mockResolvedValueOnce({ user: { id: userId } });
    expect((await localRequest()).status).toBe(404);
    expect(mocks.from).not.toHaveBeenCalled();
    const db = database({ ...fixture(), user_id: bookingId });
    expect((await localRequest()).status).toBe(404);
    expect(db.read.eq).toHaveBeenCalledWith('user_id', userId);
    expect(db.update).not.toHaveBeenCalled();
    expect(mocks.after).not.toHaveBeenCalled();
  });

  it('schedules only committed fake milestones and keeps success if the fake task fails', async () => {
    localProfile();
    const db = database();
    const run = (revision: number, step: string, extra = {}) => request({ revision, step, ...extra }, localOrigin, localOrigin);
    expect((await run(3, 'depart')).status).toBe(200);
    expect(mocks.after).toHaveBeenCalledTimes(1);
    expect(mocks.simulate).not.toHaveBeenCalled();
    mocks.simulate.mockRejectedValueOnce(new Error('simulated ledger unavailable'));
    await expect(mocks.after.mock.calls[0][0]()).resolves.toBeUndefined();
    expect(mocks.simulate).toHaveBeenLastCalledWith({ reference, userId, revision: 4, event: 'depart', ownerId: owner });

    expect((await run(3, 'depart')).status).toBe(409);
    vi.setSystemTime(base.getTime() + 60_000);
    expect((await run(4, 'pause')).status).toBe(200);
    expect((await run(5, 'resume')).status).toBe(200);
    expect(mocks.after).toHaveBeenCalledTimes(1);

    db.write.maybeSingle.mockResolvedValueOnce({ data: null });
    expect((await run(6, 'arrive')).status).toBe(409);
    expect(mocks.after).toHaveBeenCalledTimes(1);

    const fresh = database();
    fresh.write.maybeSingle.mockResolvedValueOnce({ data: fixture() });
    expect((await run(3, 'depart')).status).toBe(503);
    expect(mocks.after).toHaveBeenCalledTimes(1);
    database();
    mocks.after.mockImplementationOnce(() => { throw new Error('after unavailable'); });
    expect((await run(3, 'depart')).status).toBe(200);
  });

  it.each(['checkout', 'no_answer'])('passes the exact saved arrival and %s revision to the fictional task', async terminal => {
    localProfile();
    database();
    const run = (revision: number, step: string) => request({
      revision, step, ...(step === 'checkout' ? { confirmCheckout: true } : {}),
    }, localOrigin, localOrigin);
    expect((await run(3, 'depart')).status).toBe(200);
    vi.setSystemTime(base.getTime() + 60_000);
    expect((await run(4, 'arrive')).status).toBe(200);
    let revision = 5;
    if (terminal === 'checkout') {
      expect((await run(revision++, 'with_customer')).status).toBe(200);
    }
    vi.setSystemTime(base.getTime() + 21 * 60_000);
    expect((await run(revision, terminal)).status).toBe(200);
    expect(mocks.after).toHaveBeenCalledTimes(3);
    await mocks.after.mock.calls[1][0]();
    expect(mocks.simulate).toHaveBeenLastCalledWith({ reference, userId, revision: 5, event: 'arrive', ownerId: owner });
    await mocks.after.mock.calls[2][0]();
    expect(mocks.simulate).toHaveBeenLastCalledWith({ reference, userId, revision: revision + 1, event: terminal, ownerId: owner });
  });

});

describe('marked Stripe-test preview owner clock', () => {
  const host = 'calmer-fixture-git-preview.vercel.app';
  const preview = 'https://' + host;
  const hostedFixture = () => {
    const row = fixture();
    const binding = { visitId: reference, userId, suggestionId: bookingId, revision: 2 };
    const saved = verifiedOperationalPreBookingStripeTest(binding, 'cs_test_Fixture', {
      outcome: 'verified', witness: { ...binding, kind: 'booking_card_test_v1' },
    }, 'hosted-preview');
    const association = associateOperationalBookedStripeTestCard({
      visitId: reference, userId, bookingId, agreementId, approvalRevision: 2, rateVersion: visitMeteredRates.version,
    }, saved, 'hosted-preview');
    expect(association).not.toBeNull();
    return { ...row, intake_context: {
      ...row.intake_context, operationalHostedCardTestFixture: true, operationalBookingPaymentMode: 'no_charge',
      [operationalBookedStripeTestCardKey]: association,
    } };
  };
  const view = (source = preview, target = preview, ref = reference, suffix = '') => GET(new Request(
    target + '/api/visit-requests/owner/clock/' + ref + suffix,
    { headers: { origin: source, 'sec-fetch-site': 'same-origin' } },
  ), { params: Promise.resolve({ reference: ref }) });
  beforeEach(() => {
    vi.resetAllMocks();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(base);
    for (const [key, value] of Object.entries({
      ENV_TARGET: 'cloud', VERCEL_ENV: 'preview', NEXT_PUBLIC_SUPABASE_URL: APPROVED_CLOUD_SUPABASE_URL,
      NEXT_PUBLIC_SITE_URL: preview, VERCEL_URL: host, VERCEL_PROJECT_PRODUCTION_URL: 'calmer-live.vercel.app',
      OFFLINE_ASSEMBLY_PROOF: 'false', SKIP_EMAILS: 'true', TRANSACTIONAL_RESEND_PROVIDER: 'disabled',
      STRIPE_INVOICE_PROVIDER: 'disabled', VISIT_STRIPE_SANDBOX_SECRET_KEY: 'rk_test_Fixture',
      CALMER_OPERATIONAL_VISIT_BOOKING_ENABLED: 'true', CALMER_OPERATIONAL_VISIT_REQUIRE_CARD_SETUP: 'true',
      CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_ENABLED: 'true', CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_OWNER_CLOCK_ENABLED: 'true',
      CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_VISIT_ID: reference, CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_USER_ID: userId,
      CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_OWNER_ID: owner, CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_CUSTOMER_ID: 'cus_Fixture',
    })) vi.stubEnv(key, value);
    mocks.admin.mockResolvedValue({ user: { id: owner } });
  });
  afterEach(() => {
    expect(mocks.Stripe).not.toHaveBeenCalled();
    expect(mocks.simulate).not.toHaveBeenCalled();
    expect(mocks.after).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it('reads and records the exact saved fixture and shows terminal state after checkout', async () => {
    const db = database(hostedFixture());
    const response = await view();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ revision: 3, actions: ['depart'], stage: 'ready', paused: false,
      elapsedSeconds: 0, payment: 'disabled' });
    expect(db.read.eq).toHaveBeenCalledWith('user_id', userId);
    expect(db.read.eq).toHaveBeenCalledWith('intake_context->>operationalHostedCardTestFixture', 'true');
    for (const [offset, step] of ['depart', 'arrive', 'with_customer', 'checkout'].entries()) {
      vi.setSystemTime(base.getTime() + offset * 60_000);
      const body = { revision: 3 + offset, step, ...(step === 'checkout' ? { confirmCheckout: true } : {}) };
      const result = await request(body, preview, preview);
      expect(result.status).toBe(200);
      const reply = await result.json();
      expect(reply.payment).toBe('disabled');
      expect(db.write.eq).toHaveBeenCalledWith('intake_context->>operationalHostedCardTestFixture', 'true');
    }
    expect(db.current().intake_context).not.toHaveProperty('protectedNoticeIntents');
    expect(await (await view()).json()).toEqual({ stage: 'checked_out', paused: false, revision: 7,
      elapsedSeconds: 180, actions: [], payment: 'disabled' });
  });

  it('rejects other origins, references, users, missing fixture association, and stale revisions', async () => {
    const row = hostedFixture();
    expect((await view('https://elsewhere.example')).status).toBe(404);
    expect((await view(preview, preview, userId)).status).toBe(404);
    expect((await view(preview, preview, reference, '?other=1')).status).toBe(404);
    mocks.admin.mockResolvedValueOnce({ user: { id: userId } });
    expect((await view()).status).toBe(404);
    expect(mocks.from).not.toHaveBeenCalled();
    const unmarked = database(fixture());
    expect((await view()).status).toBe(404);
    expect((await request({ revision: 3, step: 'depart' }, preview, preview)).status).toBe(404);
    expect(unmarked.update).not.toHaveBeenCalled();
    const marked = database(row);
    expect((await request({ revision: 1, step: 'depart' }, preview, preview)).status).toBe(409);
    expect(marked.update).not.toHaveBeenCalled();
  });

  it('cannot fall back to the ordinary endpoint for marked fixtures', async () => {
    const db = database(hostedFixture());
    for (const [key, value] of Object.entries({
      CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_OWNER_CLOCK_ENABLED: 'false',
      VERCEL_ENV: 'production', NEXT_PUBLIC_SITE_URL: origin, CALMER_REQUEST_PILOT_OWNER_ID: owner,
      CALMER_OPERATIONAL_VISIT_CLOCK_ENABLED: 'true', CALMER_OPERATIONAL_VISIT_ACCESS_ENABLED: 'true',
      REDIS_URL: 'redis://example.org', SKIP_CACHE: 'false',
    })) vi.stubEnv(key, value);
    expect((await request({ revision: 3, step: 'depart' })).status).toBe(404);
    expect(db.update).not.toHaveBeenCalled();
  });
});
