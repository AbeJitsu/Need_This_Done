import { NextRequest } from 'next/server';
import { afterEach, expect, it, vi } from 'vitest';

const fakes = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn(), admin: vi.fn(), auth: vi.fn() }));
vi.mock('server-only', () => ({}));
const stripeTestLedger = vi.hoisted(() => ({ record: vi.fn(), read: vi.fn(), prepareIntent: vi.fn(), confirmIntent: vi.fn(), reconcileIntent: vi.fn(), findIntent: vi.fn() }));
vi.mock('@/lib/operational-pre-booking-stripe-test', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/operational-pre-booking-stripe-test')>(),
  confirmOperationalBookedStripeTestIntent: stripeTestLedger.confirmIntent,
  reconcileOperationalBookedStripeTestIntent: stripeTestLedger.reconcileIntent,
  findOperationalBookedStripeTestIntent: stripeTestLedger.findIntent,
  createOperationalBookedStripeTestIntent: stripeTestLedger.prepareIntent,
}));
vi.mock('@/lib/operational-visit-stripe-test-ledger', () => ({
  recordVerifiedOperationalVisitStripeTestLink: stripeTestLedger.record,
  readRecordedOperationalVisitStripeTestResult: stripeTestLedger.read,
}));
vi.mock('@/lib/supabase', () => ({ getSupabaseAdmin: () => ({ from: fakes.from, rpc: fakes.rpc }) }));
vi.mock('@/lib/api-auth', () => ({ verifyAdmin: fakes.admin, verifyAuth: fakes.auth }));
vi.mock('@/lib/rate-limit', () => ({ RATE_LIMITS: { API_GENERAL: {} }, checkRateLimit: async () => ({ allowed: true }) }));
vi.mock('@/lib/visit-reservation-check', () => ({ checkVisitReservation: async () => ({ ok: true, routeCheck: null }) }));

import { GET as cardRehearsalRead, POST as cardRehearsalSimulate } from '@/app/api/visit-billing/operational-test-card-setup/route';
import { POST as operatorTest } from '@/app/api/visit-billing/operational-stripe-test-operator/route';
import { POST as claim } from '@/app/api/visit-claims/route';
import { issueOperationalVisitInvitation } from '@/lib/operational-visit-invitation';
import { renderVisitEmail } from '@/lib/visit-email-content';
import { visitClaimDigest } from '@/lib/visit-tracking';
import { POST as create } from '@/app/api/visit-requests/operational/route';
import { GET as inbox } from '@/app/api/visit-requests/operational/owner/route';
import { POST as invite } from '@/app/api/visit-requests/owner/access-invitation/[reference]/route';
import { GET as quote, POST as book } from '@/app/api/visit-requests/operational/booking/[reference]/route';
import { GET as readChange, POST as change } from '@/app/api/visit-requests/operational/change/[reference]/route';
import { operationalChangeRow, readOperationalChange, readOperationalReschedulePreference } from '@/lib/operational-visit-change';
import { POST as clock } from '@/app/api/visit-requests/owner/clock/[reference]/route';
import { GET as receipt, POST as feedback } from '@/app/api/visit-requests/operational/receipt/[reference]/route';
import { APPROVED_CLOUD_SUPABASE_URL } from '@/lib/request-only-staging-profile.mjs';
import { operationalVisitTextConsentVersion } from '@/lib/visit-request';
import { prepareOperationalVisitTestCardSetup, verifyOperationalVisitTestCardSetup } from '@/lib/operational-visit-test-card-setup';
import { saveOperationalVisitTestCardEvidence } from '@/lib/operational-visit-test-card-evidence-store';
import { compareAndSaveLocalOperationalTestCardEvidence } from '@/lib/operational-visit-test-card-local-store';
import { operationalVisitTestCardSetupMarker } from '@/lib/operational-visit-test-card-evidence-store';
import { associateOperationalBookedStripeTestCard, operationalBookedStripeTestCardKey,
  verifiedOperationalPreBookingStripeTest } from '@/lib/operational-pre-booking-stripe-test';
import { projectOperationalVisitTestSettlement } from '@/lib/operational-visit-test-settlement';
import { projectOperationalSignedInVisitClock } from '@/lib/operational-signed-in-visit-clock';
import { planFictionalBookingHold } from '@/lib/operational-booking-hold-checkout-rehearsal';
import { readFrozenOperationalVisitCheckout, receiptRow } from '@/lib/operational-visit-receipt';
import { visitMeteredRates } from '@/lib/visit-pricing';

const origin = 'https://service.example';
const uid = (i: number) => '00000000-0000-4000-8000-00000000000' + i;
const reference = uid(1), owner = uid(2), customer = uid(3);
const email = 'customer@example.org';
const params = { params: Promise.resolve({ reference }) };
const path = '/api/visit-requests/';
const post = (route: string, body?: object) => new Request(origin + path + route, {
  method: 'POST', headers: { origin, 'content-type': 'application/json' },
  body: body && JSON.stringify(body),
});
const get = (route: string) => new Request(origin + path + route);
async function expectStatus(response: Response, status: number) {
  const body = await response.json();
  expect(response.status, JSON.stringify(body)).toBe(status);
  return body;
}
// One record is carried forward. Stop at the first failed handoff and
// annotate the original assertion; subsequent steps have not been reached.
async function checkpoint<T>(name: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (cause) {
    if (cause instanceof Error && cause.message.startsWith('CALMER first failed checkpoint: ')) throw cause;
    throw new Error('CALMER first failed checkpoint: ' + name, { cause });
  }
}

afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); vi.resetAllMocks(); });

it('follows one fictional record through handoffs including a simulated account invitation and claim', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-09T13:00:00Z'));
  for (const [key, value] of Object.entries({
    CALMER_OPERATIONAL_VISIT_INTAKE_ENABLED: 'true', CALMER_OPERATIONAL_VISIT_OWNER_INBOX_ENABLED: 'true',
    CALMER_OPERATIONAL_VISIT_CONTACT_ENABLED: 'true', OFFLINE_ASSEMBLY_PROOF: 'true',
    CALMER_OPERATIONAL_VISIT_ACCESS_ENABLED: 'true', CALMER_OPERATIONAL_VISIT_INVITATION_ENABLED: 'true',
    CALMER_OPERATIONAL_VISIT_BOOKING_ENABLED: 'true', CALMER_OPERATIONAL_VISIT_CLOCK_ENABLED: 'true',
    CALMER_OPERATIONAL_VISIT_CHANGE_ENABLED: 'true',
    CALMER_OPERATIONAL_VISIT_RECEIPT_ENABLED: 'true', CALMER_REQUEST_PILOT_OWNER_ID: owner,
    ENV_TARGET: 'cloud', VERCEL_ENV: 'production', NEXT_PUBLIC_SITE_URL: origin, SKIP_CACHE: 'false',
    NEXT_PUBLIC_SUPABASE_URL: APPROVED_CLOUD_SUPABASE_URL, REDIS_URL: 'redis://example.org',
    SKIP_EMAILS: 'true', TRANSACTIONAL_RESEND_PROVIDER: 'disabled', STRIPE_INVOICE_PROVIDER: 'disabled',
  })) vi.stubEnv(key, value);
  fakes.admin.mockResolvedValue({ user: { id: owner } });
  const verified = { user: { id: customer, email, email_confirmed_at: '2026-12-01T00:00:00Z' } };
  fakes.auth.mockResolvedValue(verified);

  let row: Record<string, unknown>;
  let updateAttempts = 0;
  let loseNextIntentClaimReadback = false;
  let loseNextConfirmationReadback = false;
  let nextCheckoutCasLoss: 'same' | 'missing' | 'conflicting' | undefined;
  fakes.from.mockImplementation(table => {
    expect(table).toBe('projects');
    let projection = '';
    let patch: Record<string, unknown> | undefined;
    const q = {
      select: (fields: string) => { projection = fields; return q; },
      eq: () => q, is: () => q, in: () => q, gt: () => q, order: () => q,
      insert: (value: Record<string, unknown>) => {
        row = { updated_at: new Date().toISOString(), visit_scheduled_start: null, visit_scheduled_end: null, visit_change_request: null,
          visit_claim_digest: null, visit_claim_expires_at: null, ...structuredClone(value) };
        return q;
      },
      limit: async () => ({ data: [Object.fromEntries(projection.split(',').map(field => {
        const [alias, source = alias] = field.split(':');
        const segments = source.split(/->>?/);
        const value = segments.reduce<unknown>((node, key) => (node as Record<string, unknown> | undefined)?.[key], row);
        return [alias, structuredClone(value)];
      }))] }),
      single: async () => ({ data: { id: row.id } }),
      update: (value: Record<string, unknown>) => { updateAttempts++; patch = value; return q; },
      maybeSingle: async () => {
        const context = patch?.intake_context as Record<string, unknown> | undefined;
        if (patch && context?.operationalBookedStripeTestIntentProgress && loseNextIntentClaimReadback) {
          loseNextIntentClaimReadback = false;
          row = { ...row, ...structuredClone(patch) };
          return { data: null };
        }
        if (patch && context?.operationalBookedStripeTestConfirmation && loseNextConfirmationReadback) {
          loseNextConfirmationReadback = false;
          row = { ...row, ...structuredClone(patch) };
          return { data: null };
        }
        if (patch && context?.operationalVisitTestCheckout && nextCheckoutCasLoss) {
          const loss = nextCheckoutCasLoss;
          nextCheckoutCasLoss = undefined;
          if (loss === 'same') row = { ...row, ...structuredClone(patch) };
          if (loss === 'conflicting') {
            row = { ...row, ...structuredClone(patch), intake_context: { ...context,
              operationalVisitTestCheckout: { ...context.operationalVisitTestCheckout as object, totalCents: 1 } } };
          }
          return { data: null };
        }
        if (patch) row = { ...row, ...structuredClone(patch) };
        return { data: Object.fromEntries(projection.split(',').map(key => [key, structuredClone(row[key])])) };
      },
    };
    return q;
  });
  fakes.rpc.mockImplementation(async (procedure, args) => {
    expect(procedure).toBe('claim_operational_visit_request');
    expect(args).not.toHaveProperty('token');
    const match = row.id === args.p_reference && args.p_user === customer && row.user_id === null
      && row.email === args.p_verified_email && row.visit_claim_digest === args.p_digest
      && Date.parse(String(row.visit_claim_expires_at)) > Date.now();
    if (match) row = { ...row, user_id: args.p_user, visit_claim_digest: null, visit_claim_expires_at: null };
    return { data: match };
  });
  await checkpoint('01 Request saved', async () => {
    expect(await expectStatus(await create(post('operational', {
      requestId: reference, categories: ['home'], goals: 'Organize a shelf.', minutes: 30,
      date: '2026-12-10', preferredTime: '10:30', block: 'Flexible', participation: 'Flexible',
      zip: '34442', name: 'Sample Customer', email,
      serviceAddress: '123 Fictional Lane', phone: '352-555-0101', smsConsent: true,
    })), 201)).toEqual({ reference, status: 'received', appointmentConfirmed: false });
    expect(row!.intake_context).toMatchObject({
      preferredTime: '10:30', serviceAddress: '123 Fictional Lane', phone: '352-555-0101',
      smsConsent: true, smsConsentVersion: operationalVisitTextConsentVersion,
    });
  });
  await checkpoint('02 Owner inbox and disabled email boundary', async () => {
    const ownerInbox = await expectStatus(await inbox(get('operational/owner')), 200);
    expect(ownerInbox.visits[0]).toMatchObject({ reference });
    expect(JSON.stringify(ownerInbox)).not.toContain('123 Fictional Lane');
    expect(JSON.stringify(ownerInbox)).not.toContain('352-555-0101');
    expect(await expectStatus(await invite(post('owner/access-invitation/' + reference), params), 503))
      .toEqual({ invitation: 'not_started', delivery: 'disabled' });
  });
  const bookingPath = 'operational/booking/' + reference;
  const proposal = { action: 'propose', revision: 0, date: '2026-12-10', time: '10:30',
    quotedTravelMinutes: 8, caps: { travel: 10, work: 45 } };
  await checkpoint('03 Private invitation and account claim', async () => {
    await expectStatus(await book(post(bookingPath, proposal), params), 404);

    // Only this process plays the role of a mailbox and the SQL transport.
    // The real issuance helper and claim HTTP handler still run.
    const prepared = await issueOperationalVisitInvitation({ reference, siteUrl: origin, saved: row! }, async patch => {
      row = { ...row, ...structuredClone(patch) };
      return row;
    });
    if (prepared.state !== 'prepared') throw new Error('Could not prepare mock invitation: ' + prepared.state);
    expect(prepared.privateNotices.recipient).toBe(email);
    const claimUrl = prepared.privateNotices.claim.action?.url;
    if (!claimUrl) throw new Error('Simulated invitation has no claim link');
    const mailbox = await renderVisitEmail('customer_account_invite', { claim: claimUrl }, true);
    expect(mailbox.subject).toMatch(/^\[Test\]/);
    const link = new URL(claimUrl);
    expect(link.pathname).toBe('/visit/claim');
    const [, token] = link.hash.slice(1).split('.');
    expect(mailbox.text.includes(token)).toBe(true);
    expect(row!.visit_claim_digest).toBe(visitClaimDigest(token));
    expect(JSON.stringify(row!).includes(token)).toBe(false);
    const redeem = () => claim(new NextRequest(origin + '/api/visit-claims', {
      method: 'POST', headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({ reference, token }),
    }));
    fakes.auth.mockResolvedValueOnce({ user: { ...verified.user, email: 'different@example.org' } });
    // Wrong account does not consume the invitation.
    expect((await redeem()).status).toBe(404);
    expect(await expectStatus(await redeem(), 200)).toEqual({ linked: true });
    expect((await redeem()).status).toBe(404);
    expect(row!.user_id).toBe(customer);
    expect(row!.visit_claim_digest).toBeNull();
  });
  const linkedFixture = structuredClone(row!);
  // Keep the provider disabled from start to finish.
  await checkpoint('04 Quote accepted and booking recorded', async () => {
    const proposed = await expectStatus(await book(post(bookingPath, proposal), params), 200);
    expect(await expectStatus(await quote(get(bookingPath), params), 200)).toMatchObject({ revision: 1 });
    expect(await expectStatus(await book(post(bookingPath, {
      action: 'accept', revision: 1, suggestionId: proposed.suggestionId,
      termsVersion: visitMeteredRates.version, acceptNoChargeTerms: true,
    }), params), 200)).toMatchObject({ booked: true, revision: 2, charge: 'disabled' });
  });
  await checkpoint('04b Test card evidence belongs to the accepted booking', async () => {
    const input = { row: receiptRow.parse(row), user: verified.user, ownerId: owner,
      customerId: 'cus_Fictional1', siteUrl: 'http://127.0.0.1:3000', now: Date.now() };
    const plan = prepareOperationalVisitTestCardSetup(input);
    expect(plan).not.toBeNull();
    if (!plan) throw new Error('No accepted-booking test setup plan');
    expect(plan.parameters).toMatchObject({ mode: 'setup', client_reference_id: reference });
    expect(plan.parameters).not.toHaveProperty('line_items');
    expect(plan.parameters).not.toHaveProperty('payment_intent_data');
    const metadata = plan.parameters.metadata;
    const session = { id: 'cs_test_Fictional1', object: 'checkout.session', livemode: false,
      status: 'complete', mode: 'setup', payment_status: 'no_payment_required', payment_intent: null,
      client_reference_id: reference, customer: input.customerId, setup_intent: 'seti_Fictional1', metadata };
    const intent = { id: session.setup_intent, object: 'setup_intent', livemode: false,
      status: 'succeeded', customer: input.customerId, payment_method: 'pm_Fictional1', usage: 'off_session', metadata };
    expect(verifyOperationalVisitTestCardSetup({ ...input, user: { ...verified.user, id: uid(4) } },
      session.id, { session, intent })).toBeNull();
    expect(verifyOperationalVisitTestCardSetup(input, session.id,
      { session, intent: { ...intent, metadata: { ...metadata, visit_booking_id: uid(5) } } })).toBeNull();
    expect(verifyOperationalVisitTestCardSetup(input, session.id,
      { session: { ...session, livemode: true }, intent })).toBeNull();
    const setupProof = verifyOperationalVisitTestCardSetup(input, session.id, { session, intent });
    expect(setupProof).toMatchObject({ mode: 'test_setup_only', visitId: reference, userId: customer });
    expect(JSON.stringify(setupProof)).not.toMatch(/cs_test_|seti_|pm_|cus_/);
    const evidence = { session, intent };
    // The real compare/write transport refuses the cloud profile, even though
    // this test's database is mocked.
    const calls = fakes.from.mock.calls.length;
    expect((await cardRehearsalRead(new Request(input.siteUrl + '/api/visit-billing/operational-test-card-setup'))).status).toBe(404);
    expect(await saveOperationalVisitTestCardEvidence(input, session.id, evidence, compareAndSaveLocalOperationalTestCardEvidence))
      .toEqual({ outcome: 'conflict' });
    expect(fakes.from.mock.calls.length).toBe(calls);
    vi.stubEnv('ENV_TARGET', 'local');
    vi.stubEnv('VERCEL_ENV', 'preview');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://127.0.0.1:54321');
    vi.stubEnv('CALMER_LOCAL_TEST_CARD_EVIDENCE_VISIT_ID', reference);
    vi.stubEnv('CALMER_LOCAL_TEST_CARD_EVIDENCE_USER_ID', customer);
    vi.stubEnv('CALMER_LOCAL_TEST_CARD_BROWSER_ENABLED', 'true');
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', input.siteUrl);
    try {
      const url = input.siteUrl + '/api/visit-billing/operational-test-card-setup';
      const read = () => cardRehearsalRead(new Request(url));
      const simulate = (from = input.siteUrl) => cardRehearsalSimulate(new Request(url, { method: 'POST', headers: { origin: from } }));
      const initialState = { setup: 'not_verified', payment: 'not_collected' };
      const finalState = { setup: 'test_setup_verified', payment: 'not_collected' };
      expect(await expectStatus(await read(), 200)).toEqual(initialState);
      const before = fakes.from.mock.calls.length;
      fakes.auth.mockResolvedValueOnce({ user: { ...verified.user, id: uid(4) } });
      expect((await simulate()).status).toBe(404);
      expect((await simulate('https://outside.invalid')).ok).toBe(false);
      expect(fakes.from.mock.calls.length).toBe(before);
      expect(await expectStatus(await simulate(), 200)).toEqual(finalState);
      const verifiedRow = receiptRow.parse(row);
      expect(verifiedRow.intake_context.operationalVisitTestCardSetup).toEqual(setupProof);
      expect(await expectStatus(await read(), 200)).toEqual(finalState);
      const afterSave = fakes.from.mock.calls.length;
      expect(await saveOperationalVisitTestCardEvidence({ ...input, row: verifiedRow }, session.id, evidence,
        compareAndSaveLocalOperationalTestCardEvidence)).toEqual({ outcome: 'verified' });
      expect(fakes.from.mock.calls.length).toBe(afterSave);
    } finally {
      vi.stubEnv('ENV_TARGET', 'cloud');
      vi.stubEnv('VERCEL_ENV', 'production');
      vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', APPROVED_CLOUD_SUPABASE_URL);
      vi.stubEnv('CALMER_LOCAL_TEST_CARD_EVIDENCE_VISIT_ID', '');
      vi.stubEnv('CALMER_LOCAL_TEST_CARD_EVIDENCE_USER_ID', '');
      vi.stubEnv('CALMER_LOCAL_TEST_CARD_BROWSER_ENABLED', 'false');
      vi.stubEnv('NEXT_PUBLIC_SITE_URL', origin);
    }
  });
  const acceptedFixture = structuredClone(row!);
  const clockPath = 'owner/clock/' + reference;
  await checkpoint('05 Travel, arrival, pause, resume, checkout', async () => {
    for (const [index, step] of ['depart', 'arrive', 'with_customer', 'pause', 'resume', 'checkout'].entries()) {
      vi.setSystemTime(new Date('2026-12-10T15:30:00Z').getTime() + [0, 8, 9, 13, 15, 24][index] * 60_000);
      expect(await expectStatus(await clock(post(clockPath, { step, revision: 2 + index,
        ...(step === 'checkout' ? { confirmCheckout: true } : {}) }), params), 200)).toMatchObject({ revision: 3 + index });
      const persisted = receiptRow.parse(row);
      const context = persisted.intake_context;
      const expectedStatus = ['on_my_way', 'arrived', 'with_customer', 'paused', 'with_customer', 'visit_ended'][index];
      const expectedMinutes = [0, 8, 9, 13, 13, 22][index];
      expect(projectOperationalSignedInVisitClock(context, persisted, customer, owner, Date.now()))
        .toEqual({ status: expectedStatus, elapsedMinutes: expectedMinutes, testMode: false });
      const preview = { cancellationPreview: true };
      if (step === 'depart') {
        const at = Date.now();
        expect(projectOperationalSignedInVisitClock(context, persisted, customer, owner, at + 2 * 60_000 + 59_999, preview))
          .toMatchObject({ elapsedMinutes: 2, cancellationPreview: { travelMinutes: 2, travelCents: 200 } });
        expect(projectOperationalSignedInVisitClock(context, persisted, customer, owner, at + 13 * 60_000, preview))
          .toMatchObject({ elapsedMinutes: 13, cancellationPreview: { travelMinutes: 10, travelCents: 1000 } });
        expect(projectOperationalSignedInVisitClock({ ...context, operationalHostedCardTestFixture: true },
          persisted, customer, owner, at + 120_000, preview)).not.toHaveProperty('cancellationPreview');
        expect(projectOperationalSignedInVisitClock(context, persisted, uid(4), owner, at + 120_000, preview)).toBeNull();
      } else {
        expect(projectOperationalSignedInVisitClock(context, persisted, customer, owner, Date.now(), preview))
          .not.toHaveProperty('cancellationPreview');
      }
      expect(projectOperationalSignedInVisitClock(context, persisted, uid(4), owner, Date.now())).toBeNull();
      expect(projectOperationalSignedInVisitClock(context, persisted, customer, uid(4), Date.now())).toBeNull();
    }
  });
  const receiptPath = 'operational/receipt/' + reference;
  await checkpoint('06 Another account cannot read the receipt', async () => {
    fakes.auth.mockResolvedValueOnce({ user: { ...verified.user, id: uid(4), email: 'other@example.org' } });
    const response = await receipt(get(receiptPath), params);
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: 'Visit receipt unavailable.' });
  });
  await checkpoint('07 Linked customer sees itemized receipt', async () => {
    expect(await expectStatus(await receipt(get(receiptPath), params), 200))
      .toMatchObject({ revision: 8, outcome: 'completed', travelMinutes: 8, payment: 'not_collected' });
  });
  await checkpoint('07b Test card setup is not a collected payment', async () => {
    const saved = receiptRow.parse(row);
    const setup = saved.intake_context.operationalVisitTestCardSetup;
    expect(projectOperationalVisitTestSettlement(saved, owner, Date.now()))
      .toMatchObject({ outcome: 'test_setup_verified', payment: 'not_collected' });
    expect(projectOperationalVisitTestSettlement({ ...saved, intake_context: { ...saved.intake_context,
      operationalVisitTestCardSetup: { ...(setup as Record<string, unknown>), visitId: uid(4) } } }, owner, Date.now()))
      .toMatchObject({ outcome: 'setup_unverified', payment: 'not_collected' });
  });
  await checkpoint('07c Protected simulated checkout saves the matching total and reloads without payment', async () => {
    const url = 'http://localhost:3000/api/visit-billing/operational-test-card-setup';
    const read = () => cardRehearsalRead(new Request(url));
    const simulate = (step?: 'stage' | 'verify') => cardRehearsalSimulate(new Request(url, {
      method: 'POST', headers: { origin: 'http://localhost:3000', ...(step ? { 'x-calmer-local-checkout-step': step } : {}) },
    }));
    const settings = {
      ENV_TARGET: 'local', VERCEL_ENV: 'preview', NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321',
      CALMER_LOCAL_TEST_CARD_EVIDENCE_VISIT_ID: reference, CALMER_LOCAL_TEST_CARD_EVIDENCE_USER_ID: customer,
      CALMER_LOCAL_TEST_CARD_BROWSER_ENABLED: 'true', NEXT_PUBLIC_SITE_URL: 'http://localhost:3000',
    };
    const previous = Object.fromEntries(Object.keys(settings).map(key => [key, process.env[key]]));
    for (const [key, value] of Object.entries(settings)) vi.stubEnv(key, value);
    try {
      const saved = projectOperationalVisitTestSettlement(receiptRow.parse(row), owner, Date.now());
      if (saved.outcome !== 'test_setup_verified') throw new Error('Saved test setup missing');
      const pending = { setup: 'test_setup_verified', payment: 'not_collected', checkout: 'not_rehearsed', totalCents: saved.totalCents };
      const staged = { ...pending, checkout: 'test_checkout_staged' };
      const done = { ...pending, checkout: 'simulated_checkout_verified' };
      expect(await expectStatus(await read(), 200)).toEqual(pending);
      fakes.auth.mockResolvedValueOnce({ user: { ...verified.user, id: uid(4) } });
      expect((await simulate('stage')).status).toBe(404);

      const beforeStaging = structuredClone(row!);
      const beforeStageUpdates = updateAttempts;
      expect((await simulate()).status).toBe(400);
      expect((await simulate('verify')).status).toBe(409);
      expect(updateAttempts).toBe(beforeStageUpdates);
      expect(row!).toEqual(beforeStaging);
      expect(await expectStatus(await simulate('stage'), 200)).toEqual(staged);
      expect(updateAttempts - beforeStageUpdates).toBe(1);
      expect(await expectStatus(await read(), 200)).toEqual(staged);
      const beforeSettlement = structuredClone(row!);
      const stagedContext = receiptRow.parse(beforeSettlement).intake_context;
      const { mode: _setupMode, ...setupScope } = stagedContext.operationalVisitTestCardSetup as Record<string, unknown>;
      expect(stagedContext.operationalVisitTestCheckoutAttempt).toEqual({
        ...setupScope, mode: 'simulated_attempt_only', currency: 'usd', endedAtMs: Date.parse('2026-12-10T15:54:00Z'),
        travelCents: saved.travelCents, onSiteCents: saved.onSiteCents, totalCents: saved.totalCents,
      });
      expect(stagedContext).not.toHaveProperty('operationalVisitTestCheckout');
      expect(JSON.stringify(stagedContext.operationalVisitTestCheckoutAttempt)).not.toMatch(/pi_|cus_|pm_|seti_|cs_test_/);
      expect(await expectStatus(await simulate('stage'), 200)).toEqual(staged);
      expect(updateAttempts - beforeStageUpdates).toBe(1);
      expect(row!).toEqual(beforeSettlement);

      expect(await expectStatus(await simulate('verify'), 200)).toEqual(done);
      expect(updateAttempts - beforeStageUpdates).toBe(2);
      expect(await expectStatus(await read(), 200)).toEqual(done);
      const persisted = structuredClone(row!);
      expect(await expectStatus(await simulate('verify'), 200)).toEqual(done);
      expect(updateAttempts - beforeStageUpdates).toBe(2);
      expect(row!).toEqual(persisted);

      // A single winning update can persist the exact evidence even when
      // this request loses the conditional write; the loser may only reread.
      for (const loss of ['same', 'missing', 'conflicting'] as const) {
        row = structuredClone(beforeSettlement);
        nextCheckoutCasLoss = loss;
        const readsAndWrites = fakes.from.mock.calls.length;
        const updates = updateAttempts;
        const response = await simulate('verify');
        if (loss === 'same') {
          expect(await expectStatus(response, 200)).toEqual(done);
          expect(row).toEqual(persisted);
        } else {
          expect(response.status).toBe(409);
          if (loss === 'missing') expect(row).toEqual(beforeSettlement);
          else expect(receiptRow.parse(row).intake_context.operationalVisitTestCheckout)
            .toMatchObject({ totalCents: 1 });
        }
        expect(updateAttempts - updates).toBe(1);
        expect(fakes.from.mock.calls.length - readsAndWrites).toBe(3);
      }
      row = persisted;

      // A previously verified result is not reusable if the stored total drifts.
      row = { ...row!, intake_context: { ...receiptRow.parse(row).intake_context,
        operationalVisitTestCheckout: { ...receiptRow.parse(row).intake_context.operationalVisitTestCheckout as object,
          totalCents: saved.totalCents + 1 } } };
      expect((await simulate('verify')).status).toBe(409);
      expect((await read()).status).toBe(409);
      row = persisted;
    } finally {
      nextCheckoutCasLoss = undefined;
      for (const [key, value] of Object.entries(previous)) vi.stubEnv(key, value);
    }
  });
  await checkpoint('07c1 Fictional hold checkout, tip, and next visit stay on the same owned receipt', async () => {
    const localOrigin = 'http://localhost:3000';
    const fictionalEmail = 'customer@example.invalid';
    const url = localOrigin + path + receiptPath;
    const initialRow = structuredClone(row!);
    const initialReceipt = receiptRow.parse(initialRow);
    const finished = readFrozenOperationalVisitCheckout(initialReceipt, owner, Date.now(), 'no_charge');
    if (!finished) throw new Error('Missing frozen checkout');
    const startsAtMs = Date.parse(finished.booking.start);
    // Model the local rehearsal handoff with the exact same booked row and
    // frozen clock. The $50 hold-to-reservation writer has its own ordinary
    // booking route checks; this checkpoint exercises the customer receipt.
    const hold = planFictionalBookingHold({ visitId: reference, userId: customer,
      proposalId: finished.booking.id, startsAtMs, quoteRevision: finished.agreement.approvalRevision },
    Date.parse(finished.booking.end), Date.parse(finished.agreement.consentedAt));
    if (!hold) throw new Error('Missing matching fictional hold');
    row = { ...row, email: fictionalEmail,
      intake_context: { ...initialReceipt.intake_context, ...hold, operationalBookingHoldCheckoutFixture: true } };
    const settings = {
      ENV_TARGET: 'local', VERCEL_ENV: 'preview', NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321',
      NEXT_PUBLIC_SITE_URL: localOrigin, VISIT_REQUEST_TEST_MODE: 'true', TRANSACTIONAL_RESEND_PROVIDER: 'fake',
      CALMER_LOCAL_TEST_CARD_EVIDENCE_VISIT_ID: reference, CALMER_LOCAL_TEST_CARD_EVIDENCE_USER_ID: customer,
      CALMER_OPERATIONAL_VISIT_LIFECYCLE_SIMULATION_ENABLED: 'true', CALMER_OPERATIONAL_VISIT_CLOCK_NOTICE_SIMULATION_ENABLED: 'true',
      CALMER_BOOKING_HOLD_CHECKOUT_REHEARSAL_ENABLED: 'true',
    };
    const previous = Object.fromEntries(Object.keys(settings).map(key => [key, process.env[key]]));
    for (const [key, value] of Object.entries(settings)) vi.stubEnv(key, value);
    fakes.auth.mockResolvedValue({ user: { ...verified.user, email: fictionalEmail } });
    try {
      const binding = { revision: finished.revision, totalCents: finished.checkout.totalCents };
      const act = (action: object) => feedback(new Request(url, { method: 'POST',
        headers: { origin: localOrigin, 'content-type': 'application/json' }, body: JSON.stringify({ ...binding, ...action }) }), params);
      const load = async () => await expectStatus(await receipt(new Request(url), params), 200);
      expect((await load()).fictionalHoldCheckout).toMatchObject({ stage: 'review_total' });
      const nextVisit = { action: 'save_fictional_next_visit', nextVisit: { choice: 'not_now' } };
      expect((await act(nextVisit)).status).toBe(409);
      await expectStatus(await act({ action: 'simulate_booking_hold_checkout', approveExactTestTotal: true }), 201);
      expect((await load()).fictionalHoldCheckout).toMatchObject({ stage: 'choose_tip' });
      await expectStatus(await act({ action: 'simulate_booking_hold_tip', confirmExactTestTip: true, percent: 0, tipCents: 0 }), 201);
      const saved = await expectStatus(await act(nextVisit), 201);
      expect(saved).toMatchObject({ reserved: false, charge: 'disabled' });
      expect(await expectStatus(await act(nextVisit), 200)).toEqual(saved);
      expect(await load()).toMatchObject({ payment: 'not_collected', fictionalHoldCheckout: {
        stage: 'tip_saved', tip: { percent: 0, cents: 0 }, nextVisit: { choice: 'not_now' },
      } });
      expect(row.visit_scheduled_start).toBe(initialRow.visit_scheduled_start);
      fakes.auth.mockResolvedValueOnce({ user: { ...verified.user, id: uid(4), email: fictionalEmail } });
      expect((await receipt(new Request(url), params)).status).toBe(404);
    } finally {
      row = initialRow;
      fakes.auth.mockResolvedValue(verified);
      for (const [key, value] of Object.entries(previous)) vi.stubEnv(key, value);
    }
  });
  await checkpoint('07d Only the pinned operator can register and verify an existing test payment', async () => {
    const operatorOrigin = 'http://localhost:3000';
    const operatorSettings = {
      ENV_TARGET: 'local', VERCEL_ENV: 'preview', NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321',
      NEXT_PUBLIC_SITE_URL: operatorOrigin, VISIT_REQUEST_TEST_MODE: 'true', OFFLINE_ASSEMBLY_PROOF: 'false',
      CALMER_OPERATIONAL_TEST_STRIPE_READBACK_ENABLED: 'true', CALMER_OPERATIONAL_TEST_STRIPE_OPERATOR_ENABLED: 'true',
      CALMER_OPERATIONAL_TEST_STRIPE_PROVISION_ENABLED: 'true', VISIT_STRIPE_SANDBOX_MODE: '',
      CALMER_OPERATIONAL_VISIT_BOOKING_ENABLED: 'true', CALMER_OPERATIONAL_VISIT_REQUIRE_CARD_SETUP: 'true',
      CALMER_PRE_BOOKING_STRIPE_TEST_ENABLED: 'true', CALMER_PRE_BOOKING_STRIPE_TEST_CUSTOMER_ID: 'cus_Sample',
      CALMER_OPERATIONAL_TEST_PAYMENT_CONSENT_ENABLED: 'true', CALMER_OPERATIONAL_TEST_STRIPE_INTENT_CREATE_ENABLED: 'true',
      CALMER_OPERATIONAL_TEST_STRIPE_INTENT_CONFIRM_ENABLED: 'false',
      CALMER_OPERATIONAL_TEST_STRIPE_INTENT_LINK_RECOVERY_ENABLED: 'false',
      VISIT_STRIPE_SANDBOX_SECRET_KEY: 'rk_test_FictionalOnly',
      CALMER_LOCAL_TEST_CARD_EVIDENCE_VISIT_ID: reference, CALMER_LOCAL_TEST_CARD_EVIDENCE_USER_ID: customer,
      CALMER_OPERATIONAL_TEST_STRIPE_INTENT_ID: 'pi_Sample',
      CALMER_OPERATIONAL_TEST_STRIPE_CUSTOMER_ID: 'cus_Sample',
      CALMER_OPERATIONAL_TEST_STRIPE_PAYMENT_METHOD_ID: 'pm_Sample',
    };
    const previous = Object.fromEntries(Object.keys(operatorSettings).map(key => [key, process.env[key]]));
    for (const [key, value] of Object.entries(operatorSettings)) vi.stubEnv(key, value);
    const saved = structuredClone(row!);
    const call = (action: 'register' | 'verify' | 'inspect_booked_checkout' | 'stage_booked_checkout' | 'prepare_booked_intent' | 'confirm_booked_intent' | 'reconcile_booked_intent' | 'recover_booked_intent_link', body?: string, originOverride = operatorOrigin) =>
      operatorTest(new Request(operatorOrigin + '/api/visit-billing/operational-stripe-test-operator', {
        method: 'POST', headers: { origin: originOverride, 'x-calmer-stripe-test-operation': action },
        body,
      }));
    try {
      stripeTestLedger.record.mockResolvedValue('recorded');
      stripeTestLedger.read.mockResolvedValue('verified_test_result');
      vi.stubEnv('CALMER_OPERATIONAL_TEST_STRIPE_OPERATOR_ENABLED', 'false');
      expect((await call('verify')).status).toBe(404);
      vi.stubEnv('CALMER_OPERATIONAL_TEST_STRIPE_OPERATOR_ENABLED', 'true');
      expect((await call('register', undefined, 'https://other.example')).status).toBe(404);
      fakes.admin.mockResolvedValueOnce({ user: { id: customer } });
      expect((await call('register')).status).toBe(404);
      expect((await call('register', JSON.stringify({ intentId: 'pi_Override' }))).status).toBe(400);
      expect(stripeTestLedger.record).not.toHaveBeenCalled();
      expect(stripeTestLedger.read).not.toHaveBeenCalled();

      const context = receiptRow.parse(saved).intake_context;
      row = { ...saved, intake_context: { ...context, operationalVisitTestCheckoutAttempt: {
        ...context.operationalVisitTestCheckoutAttempt as object, totalCents: 1,
      } } };
      expect((await call('verify')).status).toBe(409);
      expect(stripeTestLedger.read).not.toHaveBeenCalled();
      row = saved;
      expect(await expectStatus(await call('register'), 200)).toEqual({ result: 'recorded', payment: 'not_collected' });
      const { mode: _attemptMode, ...scope } = context.operationalVisitTestCheckoutAttempt as Record<string, unknown>;
      expect(stripeTestLedger.record).toHaveBeenCalledExactlyOnceWith(scope, {
        scope, intentId: 'pi_Sample', customerId: 'cus_Sample', paymentMethodId: 'pm_Sample',
      });
      expect(await expectStatus(await call('verify'), 200)).toEqual({ result: 'verified_test_result', payment: 'not_collected' });
      expect(stripeTestLedger.read).toHaveBeenCalledExactlyOnceWith(scope);
      expect(row).toEqual(saved);

      await checkpoint('07e Booked test card reaches the saved checkout amount without payment', async () => {
        const inspect = () => call('inspect_booked_checkout');
        fakes.admin.mockResolvedValueOnce({ user: { id: customer } });
        expect((await inspect()).status).toBe(404);
        expect(await expectStatus(await inspect(), 409)).toEqual({ result: 'setup_unverified', payment: 'not_collected' });

        // The booking route independently tests genuine server readback using a
        // mocked SDK. Here stage that exact association on this completed fixture.
        const { mode: _mode, ...booking } = operationalVisitTestCardSetupMarker.parse(context.operationalVisitTestCardSetup);
        const quoteBinding = { visitId: booking.visitId, userId: booking.userId,
          suggestionId: booking.bookingId, revision: booking.approvalRevision };
        const proof = verifiedOperationalPreBookingStripeTest(quoteBinding, 'cs_test_CheckoutFixture', {
          outcome: 'verified', witness: { ...quoteBinding, kind: 'booking_card_test_v1' },
        });
        expect(proof).not.toBeNull();
        const linked = associateOperationalBookedStripeTestCard(booking, proof);
        expect(linked).not.toBeNull();
        row = { ...saved, intake_context: { ...context, [operationalBookedStripeTestCardKey]: linked } };
        const snapshot = structuredClone(row);
        expect(await expectStatus(await inspect(), 200)).toEqual({
          result: 'checkout_amount_verified', totalCents: scope.totalCents, payment: 'not_collected',
        });
        expect(row).toEqual(snapshot);

        await checkpoint('07f Customer approves exact total and owner stages one test attempt', async () => {
          const stage = () => call('stage_booked_checkout');
          const consentUrl = operatorOrigin + path + receiptPath;
          const approve = (totalCents: number) => feedback(new Request(consentUrl, {
            method: 'POST', headers: { origin: operatorOrigin, 'content-type': 'application/json' },
            body: JSON.stringify({ action: 'approve_test_payment', revision: 8, totalCents }),
          }), params);
          const before = updateAttempts;
          expect((await stage()).status).toBe(409);
          expect((await approve(Number(scope.totalCents) + 1)).status).toBe(409);
          expect(updateAttempts).toBe(before);
          expect(await expectStatus(await approve(Number(scope.totalCents)), 201))
            .toMatchObject({ testPaymentApproval: 'approved', payment: 'not_collected', revision: 8 });
          expect(await expectStatus(await receipt(new Request(consentUrl), params), 200))
            .toMatchObject({ testPaymentApproval: 'approved', payment: 'not_collected' });
          expect(await expectStatus(await stage(), 200)).toEqual({ result: 'checkout_attempt_staged', payment: 'not_collected' });
          const staged = structuredClone(row);
          expect(updateAttempts).toBe(before + 2);
          expect(await expectStatus(await stage(), 200)).toEqual({ result: 'checkout_attempt_staged', payment: 'not_collected' });
          expect(updateAttempts).toBe(before + 2);
          expect(row).toEqual(staged);

          await checkpoint('07g A saved claim allows at most one unconfirmed Stripe test intent', async () => {
            const prepare = () => call('prepare_booked_intent');
            vi.stubEnv('CALMER_OPERATIONAL_TEST_STRIPE_INTENT_CREATE_ENABLED', 'false');
            expect((await prepare()).status).toBe(404);
            expect(stripeTestLedger.prepareIntent).not.toHaveBeenCalled();
            vi.stubEnv('CALMER_OPERATIONAL_TEST_STRIPE_INTENT_CREATE_ENABLED', 'true');
            loseNextIntentClaimReadback = true;
            expect((await prepare()).status).toBe(409);
            expect((await prepare()).status).toBe(409);
            expect(stripeTestLedger.prepareIntent).not.toHaveBeenCalled();
            expect(updateAttempts).toBe(before + 3);
            row = staged; // Test fixture only: independently rehearse a provider timeout.
            stripeTestLedger.prepareIntent.mockResolvedValueOnce({ outcome: 'unverified' });
            expect(await expectStatus(await prepare(), 409)).toEqual({
              result: 'checkout_intent_in_review', payment: 'not_collected',
            });
            expect(updateAttempts).toBe(before + 4);
            expect((await prepare()).status).toBe(409);
            expect(stripeTestLedger.prepareIntent).toHaveBeenCalledTimes(1);
            expect(updateAttempts).toBe(before + 4);

            await checkpoint('07g1 Recover a lost prepared test intent without creating another', async () => {
              const recover = () => call('recover_booked_intent_link');
              const savedClaim = structuredClone(row);
              const writesBefore = updateAttempts;
              expect((await recover()).status).toBe(404);
              vi.stubEnv('CALMER_OPERATIONAL_TEST_STRIPE_INTENT_LINK_RECOVERY_ENABLED', 'true');
              row = staged;
              expect((await recover()).status).toBe(404);
              row = savedClaim;
              expect((await call('recover_booked_intent_link', '{}')).status).toBe(400);
              expect((await call('recover_booked_intent_link', undefined, 'https://outside.example')).status).toBe(404);
              fakes.admin.mockResolvedValueOnce({ user: { id: customer } });
              expect((await recover()).status).toBe(404);
              expect(stripeTestLedger.findIntent).not.toHaveBeenCalled();
              stripeTestLedger.findIntent.mockResolvedValueOnce({ outcome: 'unverified' })
                .mockResolvedValueOnce({ outcome: 'intent_prepared', intentId: 'pi_CheckoutRecovered' });
              expect(await expectStatus(await recover(), 409)).toEqual({
                result: 'checkout_intent_in_review', payment: 'not_collected',
              });
              expect(updateAttempts).toBe(writesBefore);
              const expected = { result: 'checkout_intent_prepared', payment: 'not_collected' };
              expect(await expectStatus(await recover(), 200)).toEqual(expected);
              expect(await expectStatus(await recover(), 200)).toEqual(expected);
              expect(updateAttempts).toBe(writesBefore + 1);
              expect(stripeTestLedger.findIntent).toHaveBeenCalledTimes(2);
              expect(stripeTestLedger.findIntent).toHaveBeenLastCalledWith(
                expect.objectContaining({ scope: expect.objectContaining({ totalCents: scope.totalCents }) }),
                expect.stringMatching(/^[a-f0-9]{64}$/),
              );
              expect(stripeTestLedger.prepareIntent).toHaveBeenCalledOnce();
              expect(stripeTestLedger.confirmIntent).not.toHaveBeenCalled();
            });

            // Independently rehearse successful provider readback using the
            // original staged fixture. No actual reset exists in the app.
            row = staged;
            stripeTestLedger.prepareIntent.mockClear().mockResolvedValue({ outcome: 'intent_prepared', intentId: 'pi_CheckoutFixture' });
            expect(await expectStatus(await prepare(), 200)).toEqual({
              result: 'checkout_intent_prepared', payment: 'not_collected',
            });
            expect(stripeTestLedger.prepareIntent).toHaveBeenCalledExactlyOnceWith(
              expect.objectContaining({ scope: expect.objectContaining({ totalCents: scope.totalCents }) }),
              expect.stringMatching(/^[a-f0-9]{64}$/),
            );
            expect(updateAttempts).toBe(before + 7);
            expect(await expectStatus(await prepare(), 200)).toEqual({
              result: 'checkout_intent_prepared', payment: 'not_collected',
            });
            expect(stripeTestLedger.prepareIntent).toHaveBeenCalledTimes(1);
            expect(updateAttempts).toBe(before + 7);
          });
          await checkpoint('07h Only a durable claim can confirm the linked Stripe test payment', async () => {
            const confirm = () => call('confirm_booked_intent');
            const linked = structuredClone(row);
            const inReview = { result: 'checkout_confirmation_in_review', payment: 'not_collected' };
            const verifiedResult = { result: 'checkout_test_payment_verified', payment: 'not_collected' };
            expect((await confirm()).status).toBe(404);
            expect((await call('reconcile_booked_intent')).status).toBe(404);
            vi.stubEnv('CALMER_OPERATIONAL_TEST_STRIPE_INTENT_CONFIRM_ENABLED', 'true');
            expect((await call('confirm_booked_intent', '{}')).status).toBe(400);
            expect((await call('confirm_booked_intent', undefined, 'https://outside.example')).status).toBe(404);
            fakes.admin.mockResolvedValueOnce({ user: { id: customer } });
            expect((await confirm()).status).toBe(404);
            row = staged;
            expect((await confirm()).status).toBe(409);
            row = linked;
            loseNextConfirmationReadback = true;
            expect(await expectStatus(await confirm(), 409)).toEqual(inReview);
            expect(await expectStatus(await confirm(), 409)).toEqual(inReview);
            expect(stripeTestLedger.confirmIntent).not.toHaveBeenCalled();
            expect(await expectStatus(await receipt(new Request(consentUrl), params), 200))
              .not.toHaveProperty('testPaymentStatus');
            row = linked;
            stripeTestLedger.confirmIntent.mockResolvedValueOnce({ outcome: 'unverified' });
            expect(await expectStatus(await confirm(), 409)).toEqual(inReview);
            expect(await expectStatus(await confirm(), 409)).toEqual(inReview);
            expect(stripeTestLedger.confirmIntent).toHaveBeenCalledOnce();
            await checkpoint('07i Recovery reads the exact test payment without confirming it again', async () => {
              const reconcile = () => call('reconcile_booked_intent');
              const frozenClaim = structuredClone(row);
              const writesBeforeRecovery = updateAttempts;
              row = linked;
              expect((await reconcile()).status).toBe(404);
              row = frozenClaim;
              expect((await call('reconcile_booked_intent', '{}')).status).toBe(400);
              fakes.admin.mockResolvedValueOnce({ user: { id: customer } });
              expect((await reconcile()).status).toBe(404);
              const savedClaim = receiptRow.parse(frozenClaim).intake_context;
              row = { ...frozenClaim, intake_context: { ...savedClaim, operationalVisitTestPaymentConsent: null } };
              expect((await reconcile()).status).toBe(404);
              expect(stripeTestLedger.reconcileIntent).not.toHaveBeenCalled();
              row = frozenClaim;
              stripeTestLedger.reconcileIntent.mockResolvedValueOnce({ outcome: 'unverified' })
                .mockResolvedValueOnce({ outcome: 'test_payment_verified' });
              expect(await expectStatus(await reconcile(), 409)).toEqual(inReview);
              expect(updateAttempts).toBe(writesBeforeRecovery);
              expect(await expectStatus(await reconcile(), 200)).toEqual(verifiedResult);
              expect(updateAttempts).toBe(writesBeforeRecovery + 1);
              expect(await expectStatus(await reconcile(), 200)).toEqual(verifiedResult);
              expect(updateAttempts).toBe(writesBeforeRecovery + 1);
              expect(stripeTestLedger.reconcileIntent).toHaveBeenCalledTimes(2);
              expect(stripeTestLedger.reconcileIntent).toHaveBeenLastCalledWith(
                expect.objectContaining({ scope: expect.objectContaining({ totalCents: scope.totalCents }) }),
                expect.stringMatching(/^[a-f0-9]{64}$/), 'pi_CheckoutFixture',
              );
              expect(stripeTestLedger.confirmIntent).toHaveBeenCalledOnce();
              expect(await expectStatus(await receipt(new Request(consentUrl), params), 200))
                .toMatchObject({ testPaymentStatus: 'verified', payment: 'not_collected' });
            });
            row = linked;
            stripeTestLedger.confirmIntent.mockClear().mockImplementationOnce(async () => {
              loseNextConfirmationReadback = true;
              return { outcome: 'test_payment_verified' };
            });
            expect(await expectStatus(await confirm(), 409)).toEqual(inReview);
            // The write happened but the response was lost. A reload only reads it back.
            expect(await expectStatus(await confirm(), 200)).toEqual(verifiedResult);
            const customerReceipt = await expectStatus(await receipt(new Request(consentUrl), params), 200);
            expect(customerReceipt).toMatchObject({ testPaymentApproval: 'approved', testPaymentStatus: 'verified', payment: 'not_collected' });
            expect(JSON.stringify(customerReceipt)).not.toContain('pi_CheckoutFixture');
            expect(stripeTestLedger.confirmIntent).toHaveBeenCalledExactlyOnceWith(
              expect.objectContaining({ scope: expect.objectContaining({ totalCents: scope.totalCents }) }),
              expect.stringMatching(/^[a-f0-9]{64}$/), 'pi_CheckoutFixture',
            );
          });
        });
        expect(stripeTestLedger.record).toHaveBeenCalledTimes(1);
        expect(stripeTestLedger.read).toHaveBeenCalledTimes(1);
      });
    } finally {
      row = saved;
      for (const [key, value] of Object.entries(previous)) vi.stubEnv(key, value);
    }
  });
  await checkpoint('08 Feedback and optional tip recorded without payment', async () => {
    await expectStatus(await feedback(post(receiptPath, { action: 'rating', revision: 8, rating: 'happy' }), params), 201);
    const review = { permission: 'anonymous', comment: 'Helpful.' };
    await expectStatus(await feedback(post(receiptPath, { action: 'review', revision: 9, review }), params), 201);
    await expectStatus(await feedback(post(receiptPath, { action: 'tip', revision: 10, percent: 15 }), params), 201);
    expect(await expectStatus(await receipt(get(receiptPath), params), 200))
      .toMatchObject({ revision: 11, rating: 'happy', review, tip: { percent: 15 }, payment: 'not_collected' });
    const { protectedNoticeIntents } = row!.intake_context as { protectedNoticeIntents: Array<{ delivery: string }> };
    expect(protectedNoticeIntents.length).toBeGreaterThan(0);
    expect(protectedNoticeIntents.every(intent => intent.delivery === 'disabled')).toBe(true);
  });
  await checkpoint('09 Not for now persists without booking another visit', async () => {
    await expectStatus(await feedback(post(receiptPath, { action: 'dismiss_rebooking', revision: 11 }), params), 201);
    expect(await expectStatus(await receipt(get(receiptPath), params), 200))
      .toMatchObject({ revision: 12, rebookingDismissed: true, tip: { percent: 15 }, payment: 'not_collected' });
    expect(row!.id).toBe(reference);
  });
  await checkpoint('10 Terminal checkout outcomes are read-only and show no collection', async () => {
    const completedFixture = structuredClone(row!);
    const localOrigin = 'http://localhost:3000';
    const url = localOrigin + '/api/visit-billing/operational-test-card-setup';
    const read = () => cardRehearsalRead(new Request(url));
    const rehearse = (step?: 'stage' | 'verify') => cardRehearsalSimulate(new Request(url, {
      method: 'POST', headers: { origin: localOrigin, ...(step ? { 'x-calmer-local-checkout-step': step } : {}) },
    }));
    const localSettings = {
      ENV_TARGET: 'local', VERCEL_ENV: 'preview', NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321',
      CALMER_LOCAL_TEST_CARD_EVIDENCE_VISIT_ID: reference, CALMER_LOCAL_TEST_CARD_EVIDENCE_USER_ID: customer,
      CALMER_LOCAL_TEST_CARD_BROWSER_ENABLED: 'true', NEXT_PUBLIC_SITE_URL: localOrigin,
    };
    const previous = Object.fromEntries(Object.keys(localSettings).map(key => [key, process.env[key]]));
    const scenarios = [
      { steps: ['depart', 'arrive', 'with_customer', 'checkout'], elapsed: [0, 0, 0, 0], outcome: 'nothing_due' },
      { steps: ['depart', 'arrive', 'no_answer'], elapsed: [0, 8, 28], outcome: 'no_answer' },
    ];
    try {
      for (const { steps, elapsed, outcome } of scenarios) {
        row = structuredClone(acceptedFixture);
        for (const [index, step] of steps.entries()) {
          vi.setSystemTime(Date.parse('2026-12-10T15:30:00Z') + elapsed[index] * 60_000);
          await expectStatus(await clock(post(clockPath, { step, revision: 2 + index,
            ...(step === 'checkout' ? { confirmCheckout: true } : {}) }), params), 200);
        }
        const terminal = structuredClone(row);
        for (const [key, value] of Object.entries(localSettings)) vi.stubEnv(key, value);
        const result = { checkout: outcome, payment: 'not_collected' };
        expect(await expectStatus(await read(), 200)).toEqual(result);
        expect(await expectStatus(await rehearse(), 200)).toEqual(result);
        expect(await expectStatus(await rehearse('stage'), 200)).toEqual(result);
        expect(await expectStatus(await rehearse('verify'), 200)).toEqual(result);
        expect(row).toEqual(terminal);
        row = { ...row, intake_context: { ...receiptRow.parse(row).intake_context,
          operationalVisitTestCheckout: { old: true } } };
        expect((await rehearse()).status).toBe(409);
        for (const [key, value] of Object.entries(previous)) vi.stubEnv(key, value);
      }
    } finally {
      row = completedFixture;
      for (const [key, value] of Object.entries(previous)) vi.stubEnv(key, value);
    }
  });
  await checkpoint('11 Alternate-time request reaches the owner inbox without exposing the proposed time', async () => {
    row = structuredClone(linkedFixture);
    vi.setSystemTime(new Date('2026-12-09T13:00:00Z'));
    const first = await expectStatus(await book(post(bookingPath, proposal), params), 200);
    const ownerQueue = async () => (await expectStatus(await inbox(get('operational/owner')), 200)).visits[0];
    expect(await ownerQueue()).not.toHaveProperty('alternateTimeRequested');
    const alternate = { date: '2026-12-11', time: '11:45' };
    expect(await expectStatus(await book(post(bookingPath, {
      action: 'decline', revision: 1, suggestionId: first.suggestionId, alternate,
    }), params), 200)).toMatchObject({ alternateRequested: true, revision: 2 });
    const entry = await ownerQueue();
    expect(entry).toMatchObject({ reference, alternateTimeRequested: true });
    expect(JSON.stringify(entry)).not.toContain(alternate.date);
    expect(JSON.stringify(entry)).not.toContain(alternate.time);
    await expectStatus(await book(post(bookingPath, { ...proposal, revision: 2, ...alternate }), params), 200);
    expect(await ownerQueue()).not.toHaveProperty('alternateTimeRequested');
  });
  await checkpoint('12 Reschedule preference keeps the original reservation until acceptance', async () => {
    row = structuredClone(acceptedFixture);
    vi.setSystemTime(new Date('2026-12-09T13:00:00Z'));
    const changePath = 'operational/change/' + reference;
    const preferred = { date: '2026-12-11', time: '11:45' };
    const initialStart = row.visit_scheduled_start;
    const initialEnd = row.visit_scheduled_end;
    expect(await expectStatus(await change(post(changePath, { action: 'request', kind: 'reschedule',
      revision: 2, preferred }), params), 200)).toMatchObject({ outcome: 'requested', revision: 3, charge: 'disabled' });
    expect(row.visit_scheduled_start).toBe(initialStart);
    expect(row.visit_scheduled_end).toBe(initialEnd);
    const customerView = await expectStatus(await readChange(get(changePath), params), 200);
    expect(customerView.pending).toMatchObject({ kind: 'reschedule', preferred });
    const ownerView = readOperationalChange(operationalChangeRow.parse(row), Date.now());
    expect(ownerView && readOperationalReschedulePreference(ownerView)).toEqual(preferred);
    expect(await expectStatus(await change(post(changePath, { ...proposal, action: 'suggest', ...preferred,
      revision: 3, changeId: customerView.pending.id }), params), 200)).toMatchObject({ outcome: 'replacement_offered' });
    expect(row.visit_scheduled_start).toBe(initialStart);
    const offered = await expectStatus(await readChange(get(changePath), params), 200);
    expect(await expectStatus(await change(post(changePath, { action: 'replace', revision: 4,
      changeId: offered.pending.id, suggestionId: offered.replacement.id,
      termsVersion: visitMeteredRates.version, acceptNoChargeTerms: true }), params), 200))
      .toMatchObject({ outcome: 'rescheduled', revision: 5, charge: 'disabled' });
    expect(row.visit_scheduled_start).toBe(offered.replacement.startsAt);
    const updated = await expectStatus(await readChange(get(changePath), params), 200);
    expect(updated.pending).toBeNull();
  });
  // The browser walkthrough also covers launching a blank repeat request.
});
