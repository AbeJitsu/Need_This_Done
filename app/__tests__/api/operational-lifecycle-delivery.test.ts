import Stripe from 'stripe';
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { verifyAdmin, db, send, readSettlement, settlementSettings, refreshPaidWitness, refreshHoldPaidWitness } = vi.hoisted(() => ({
  verifyAdmin: vi.fn(), db: vi.fn(), send: vi.fn(), readSettlement: vi.fn(), settlementSettings: vi.fn(), refreshPaidWitness: vi.fn(), refreshHoldPaidWitness: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/api-auth', () => ({ verifyAdmin }));
vi.mock('@/lib/supabase', () => ({ getSupabaseAdmin: db }));
vi.mock('@/lib/transactional-email-service', () => ({ sendDurableTransactionalEmail: send }));

vi.mock('@/lib/ordinary-visit-test-settlement-status', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/ordinary-visit-test-settlement-status')>(),
  ordinaryTestSettlementSettings: settlementSettings, loadOrdinaryVisitTestSettlementStatus: readSettlement,
}));
import { simulateSavedOperationalPaidReceipt } from '@/lib/operational-paid-receipt-simulation';
import { closedOperationalVisitCheckoutScope } from '@/lib/operational-visit-booked-stripe-test-checkout';
import { ordinaryTestSettlementMetadata, planOrdinaryTestSettlement } from '@/lib/ordinary-visit-test-settlement-event';
import { attemptType, ordinaryTestSettlementAttemptKey } from '@/lib/ordinary-visit-test-settlement-attempt';
import { transactionalEmailAdapter } from '@/lib/provider-adapters';
import type { DurableTransactionalEmail } from '@/lib/transactional-email-service';
vi.mock('@/lib/ordinary-stripe-confirm-payment', () => ({ readOrdinaryStripePaidWitness: refreshPaidWitness }));
vi.mock('@/lib/ordinary-stripe-live-booking-hold', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/ordinary-stripe-live-booking-hold')>(),
  readOrdinaryStripeLiveBookingHoldCaptureWitness: refreshHoldPaidWitness,
}));
vi.mock('@/lib/ordinary-stripe-live-card-adapter', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/ordinary-stripe-live-card-adapter')>(),
  ordinaryLiveCardSetupEnabled: () => true,
}));
import { ordinaryLiveHoldFinalCaptureKey, ordinaryLiveHoldPaidWitnessKey } from '@/lib/ordinary-stripe-live-booking-hold';
import { ordinaryLiveBookingHoldAttemptKey, ordinaryLiveBookingHoldConsentKey, ordinaryLiveBookingHoldDispatchKey } from '@/lib/ordinary-live-booking-hold-gate';
import { createOrdinaryBookingHoldConsent, planOrdinaryVisitBookingHold } from '@/lib/ordinary-visit-booking-hold';
import { confirmationDispatchKey, ordinaryPaidWitnessKey } from '@/lib/ordinary-live-paid-witness';
import { prepareOrdinaryPaidReceiptEmail } from '@/lib/ordinary-paid-receipt-email';
import { bindOrdinaryBookedLiveCard, ordinaryBookedLiveCardKey } from '@/lib/ordinary-booked-live-card';
import { ordinaryVisitPaymentReview, planOrdinaryVisitPaymentApproval } from '@/lib/ordinary-visit-payment-approval';
import { planOrdinaryVisitPaymentStage } from '@/lib/ordinary-visit-payment-stage';
import { planOrdinaryFinalPaymentAuthorization } from '@/lib/ordinary-final-payment-authorization';
import { ordinaryUnconfirmedStripeKey } from '@/lib/ordinary-visit-unconfirmed-stripe';
import { readOperationalPaidReceiptReadiness } from '@/lib/operational-paid-receipt-readiness';
import { readOperationalLifecycleReadiness } from '@/lib/operational-lifecycle-readiness';
import { POST } from '@/app/api/visit-requests/owner/lifecycle-delivery/[reference]/send/route';
import type { OperationalLifecycleNoticeKind } from '@/lib/operational-lifecycle-notice-kind';
import { protectedVisitNoticePatch } from '@/lib/protected-visit-notice-intents';
import { APPROVED_CLOUD_SUPABASE_URL } from '@/lib/request-only-staging-profile.mjs';

import { validTracking } from '@/lib/visit-tracking';
import { planOperationalVisitClock } from '@/lib/operational-visit-clock';
import { prepareTestMeteredOffer, snapshotTestMeteredConsent } from '@/lib/visit-billing-consent';
import { planOperationalReceiptFeedback, type ReceiptRow } from '@/lib/operational-visit-receipt';
import { advanceTestVisit, initialVisitWorkflow } from '@/lib/visit-workflow';
import { customerApprovedCheckoutMode, visitTotalReviewTermsKey, visitTotalReviewTermsVersion } from '@/lib/visit-payment-review';

const owner = '00000000-0000-4000-8000-000000000002';
const reference = '00000000-0000-4000-8000-000000000001';
const customer = '00000000-0000-4000-8000-000000000003';
const providerId = '00000000-0000-4000-8000-000000000004';
const origin = 'https://preview.example.invalid';
const context = { params: Promise.resolve({ reference }) };
const email = 'customer@example.com';
const input = (confirmation = '"quote_ready:3"', requestOrigin = origin) => new Request(
  origin + '/api/visit-requests/owner/lifecycle-delivery/' + reference + '/send',
  { method: 'POST', headers: { origin: requestOrigin, 'if-match': confirmation, 'sec-fetch-site': 'same-origin' } },
);
function saved(event: OperationalLifecycleNoticeKind = 'quote_ready', currentRevision = 3) {
  return { user_id: customer, email, updated_at: '2026-12-09T18:00:00Z', intake_context: {
    workflow: { revision: currentRevision }, ...protectedVisitNoticePatch({}, event, 3),
  } };
}
function checkoutRow(mode: 'no_charge' | typeof customerApprovedCheckoutMode = 'no_charge', steps = 4) {
  const minute = 60_000;
  const base = Date.parse('2026-12-09T15:00:00Z');
  const stamp = (offset: number) => new Date(base + offset * minute).toISOString();
  const match = { start: stamp(-10), end: stamp(60), scope: 'Visit', revision: 2 };
  const bookingId = '00000000-0000-4000-8000-000000000005';
  const agreementId = '00000000-0000-4000-8000-000000000006';
  const offer = prepareTestMeteredOffer({ estimateMinutes: { travel: 8, work: 30 }, capMinutes: { travel: 10, work: 40 } }, match);
  const agreement = snapshotTestMeteredConsent(offer, { agreementId, userId: customer, consentedAt: match.start });
  const row: ReceiptRow = {
    id: reference, user_id: customer, email, updated_at: stamp(31), visit_scheduled_start: match.start, visit_scheduled_end: match.end,
    visit_change_request: null, intake_context: {
      kind: 'visit_request', requestMode: 'operational_visit_v1', operationalBookingPaymentMode: 'no_charge',
      goals: match.scope, workflow: { ...initialVisitWorkflow(match.start), state: 'accepted', revision: 3 },
      timeSuggestion: { id: bookingId, start: match.start, end: match.end, date: '2026-12-09', time: '09:50', reply: 'works' },
      customerBookedSuggestionId: bookingId, billingApprovalRevision: 2,
      meteredBillingOffer: offer, meteredBillingConsentHistory: [agreement],
    },
  };
  (['depart', 'arrive', 'with_customer', 'checkout'] as const).slice(0, steps).forEach((step, i) => {
    const next = planOperationalVisitClock(row, { step, revision: 3 + i, ...(step === 'checkout' ? { confirmCheckout: true } : {}) },
      owner, base + [0, 8, 9, 20][i] * minute);
    if (!next) throw new Error('Invalid clock fixture: ' + step);
    row.intake_context = next.next;
  });
  if (steps === 4) row.intake_context = { ...row.intake_context, ...protectedVisitNoticePatch(row.intake_context, 'checkout', 7) };
  if (mode === customerApprovedCheckoutMode) {
    row.intake_context.operationalBookingPaymentMode = mode;
    row.intake_context[visitTotalReviewTermsKey] = {
      version: visitTotalReviewTermsVersion, visitId: reference, userId: customer, bookingId, agreementId,
      approvalRevision: 2, rateVersion: offer.rates.version, acceptedAt: match.start,
    };
  }
  return row;
}
const operationKey = (event: string) => 'visit-v2:' + reference + (event === 'checkout' ? ':7:' : ':3:') + event + ':customer';
const project = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), is: vi.fn().mockReturnThis(),
  update: vi.fn().mockReturnThis(), maybeSingle: vi.fn() };
const operations = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), limit: vi.fn() };
const getUserById = vi.fn();
const entry = (event: string, subject: string) => ({
  idempotency_key: operationKey(event), status: 'succeeded', provider_reference: providerId,
  request_metadata: { domain_reference: operationKey(event), subject, recipient_hash: createHash('sha256').update(email).digest('hex') },
});

describe('guarded operational quote and checkout notice dispatch', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    for (const [key, value] of Object.entries({
      CALMER_OPERATIONAL_VISIT_LIFECYCLE_DELIVERY_ENABLED: 'true', CALMER_OPERATIONAL_VISIT_ACCESS_ENABLED: 'true',
      CALMER_OPERATIONAL_VISIT_BOOKING_ENABLED: 'true', CALMER_OPERATIONAL_VISIT_CHANGE_ENABLED: 'true',
      CALMER_OPERATIONAL_VISIT_RECEIPT_ENABLED: 'true',  STRIPE_INVOICE_PROVIDER: 'disabled',
      CALMER_OPERATIONAL_VISIT_ARRIVAL_STATUS_ENABLED: 'true', CALMER_REQUEST_PILOT_OWNER_ID: owner, NEXT_PUBLIC_SITE_URL: origin, SKIP_EMAILS: 'false',
      TRANSACTIONAL_RESEND_PROVIDER: 'live', OFFLINE_ASSEMBLY_PROOF: 'false', RESEND_API_KEY: 'mock-only',
      RESEND_FROM_EMAIL: 'owner@example.com', SKIP_CACHE: 'false', REDIS_URL: 'mock-only',
      ENV_TARGET: 'cloud', VERCEL_ENV: 'production', NEXT_PUBLIC_SUPABASE_URL: APPROVED_CLOUD_SUPABASE_URL,
    })) vi.stubEnv(key, value);
    verifyAdmin.mockResolvedValue({ user: { id: owner } });
    project.maybeSingle.mockReset().mockResolvedValue({ data: saved() });
    operations.limit.mockReset().mockResolvedValue({ data: [] });
    getUserById.mockReset().mockResolvedValue({ data: { user: { id: customer, email, email_confirmed_at: 'verified' } } });
    db.mockReturnValue({ from: (name: string) => name === 'projects' ? project : operations, auth: { admin: { getUserById } } });
    send.mockResolvedValue(providerId);
  });
  afterEach(() => vi.unstubAllEnvs());

  it.each([
    ['quote_ready', 'Your visit quote is ready'],
    ['checkout', 'How did the visit go?'],
    ['arrive', 'We’ve arrived'],
    ['depart', 'We’re on the way'],
    ['no_answer', 'We couldn’t reach you'],
    ['booked', 'Your visit is confirmed'],
    ['replacement_offered', 'A new time is available for your visit'],
    ['rescheduled', 'Your visit time changed'],
    ['canceled', 'Your visit was canceled'],
  ] as const)('hands %s to the mocked adapter and confirms exact ledger evidence', async (event, subject) => {
    const row = event === 'checkout' ? checkoutRow() : saved(event);
    const revision = event === 'checkout' ? 7 : 3;
    project.maybeSingle.mockResolvedValue({ data: row });
    operations.limit.mockResolvedValueOnce({ data: [] }).mockResolvedValue({ data: [entry(event, subject)] });
    const result = await POST(input('"' + event + ':' + revision + '"'), context);
    expect(result.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await result.json()).toEqual({ outcome: 'accepted', delivery: 'provider_accepted' });
    expect(project.eq).toHaveBeenCalledWith('intake_context->>requestMode', 'operational_visit_v1');
    expect(project.eq).toHaveBeenCalledWith('intake_context', JSON.stringify(row.intake_context));
    expect(send).toHaveBeenCalledTimes(1);
    const destination = origin + (event === 'checkout' ? '/my-visits?receipt=' : '/my-visits?visit=') + reference;
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ to: email, operationKey: operationKey(event), subject,
      html: expect.stringContaining(destination), text: expect.stringContaining(destination), redactProviderFailure: true }));
    expect((await POST(input('"' + event + ':' + revision + '"'), context)).status).toBe(200);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it.each([
    'CALMER_ORDINARY_STRIPE_TEST_BOOKING_HOLD_RECEIPT_ENABLED',
    'CALMER_ORDINARY_STRIPE_TEST_CARD_SETUP_ENABLED',
    'CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_ENABLED',
  ])('keeps ordinary checkout email off when %s takes over the receipt page', async flag => {
    const row = checkoutRow();
    project.maybeSingle.mockResolvedValue({ data: row });
    vi.stubEnv(flag, 'true');
    expect((await POST(input('"checkout:7"'), context)).status).toBe(404);
    expect(send).not.toHaveBeenCalled();
    vi.stubEnv('SKIP_EMAILS', 'true');
    vi.stubEnv('TRANSACTIONAL_RESEND_PROVIDER', 'disabled');
    vi.stubEnv('CALMER_LIFECYCLE_DELIVERY_READINESS_ENABLED', 'true');
    expect(await readOperationalLifecycleReadiness(reference, owner, 'checkout')).toEqual({
      readiness: 'disabled', revision: 7, delivery: 'disabled',
    });
    expect(operations.limit).not.toHaveBeenCalled();
    vi.stubEnv(flag, 'false');
    expect(await readOperationalLifecycleReadiness(reference, owner, 'checkout')).toEqual({
      readiness: 'prepared', revision: 7, delivery: 'disabled',
    });
    expect(send).not.toHaveBeenCalled();
  });

  it('prepares owner-declined customer email only for the exact linked, unreserved closure', async () => {
    const at = '2026-12-09T18:00:00Z';
    const workflow = advanceTestVisit(initialVisitWorkflow(at), 'decline', at, owner);
    if (!workflow) throw Error('Expected decline');
    const row = { id: reference, user_id: customer, email, updated_at: at,
      visit_scheduled_start: null, visit_scheduled_end: null, visit_change_request: null,
      intake_context: { workflow, ...protectedVisitNoticePatch({}, 'declined', 1) } };
    const declined = () => POST(input('"declined:1"'), context);
    project.maybeSingle.mockResolvedValueOnce({ data: { ...row, user_id: null } })
      .mockResolvedValueOnce({ data: { ...row, visit_scheduled_start: at } })
      .mockResolvedValueOnce({ data: { ...row, intake_context: { ...row.intake_context,
        workflow: { ...workflow, state: 'accepted' } } } }).mockResolvedValue({ data: row });
    expect((await declined()).status).toBe(404);
    expect((await declined()).status).toBe(409);
    expect((await declined()).status).toBe(409);
    expect((await POST(input('"declined:2"'), context)).status).toBe(409);
    expect(getUserById).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    vi.stubEnv('SKIP_EMAILS', 'true');
    vi.stubEnv('TRANSACTIONAL_RESEND_PROVIDER', 'disabled');
    vi.stubEnv('CALMER_LIFECYCLE_DELIVERY_READINESS_ENABLED', 'true');
    expect(await readOperationalLifecycleReadiness(reference, owner, 'declined')).toEqual({
      readiness: 'prepared', revision: 1, delivery: 'disabled',
    });
    expect((await declined()).status).toBe(404);
    vi.stubEnv('SKIP_EMAILS', 'false');
    vi.stubEnv('TRANSACTIONAL_RESEND_PROVIDER', 'live');
    const key = 'visit-v2:' + reference + ':1:declined:customer';
    operations.limit.mockResolvedValueOnce({ data: [] }).mockResolvedValue({ data: [{
      idempotency_key: key, status: 'succeeded', provider_reference: providerId,
      request_metadata: { domain_reference: key, subject: 'We couldn’t confirm your request',
        recipient_hash: createHash('sha256').update(email).digest('hex') },
    }] });
    expect(await (await declined()).json()).toEqual({ outcome: 'accepted', delivery: 'provider_accepted' });
    expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      to: email, operationKey: key, text: expect.stringContaining(origin + '/visit'),
    }));
    expect(await (await declined()).json()).toEqual({ outcome: 'already_accepted', delivery: 'provider_accepted' });
    expect(send).toHaveBeenCalledOnce();
  });

  it('sends one private guest timer link only after committing the exact arrived visit digest', async () => {
    let row = checkoutRow('no_charge', 2);
    project.maybeSingle.mockImplementation(async () => ({ data: row }));
    const run = (revision = 5) => POST(input('"arrival_link:' + revision + '"'), context);
    expect((await run()).status).toBe(404);
    vi.stubEnv('CALMER_OPERATIONAL_ARRIVAL_LINK_DELIVERY_ENABLED', 'true');
    vi.stubEnv('CALMER_OPERATIONAL_VISIT_CLOCK_ENABLED', 'true');
    expect((await run()).status).toBe(404); // Guests' token-bearing links need the existing click-tracking attestation.
    vi.stubEnv('CALMER_STATUS_EMAIL_CLICK_TRACKING_VERIFIED_OFF', 'true');
    expect((await run(4)).status).toBe(409);
    project.maybeSingle.mockResolvedValueOnce({ data: checkoutRow() });
    expect((await run(7)).status).toBe(409);
    getUserById.mockResolvedValueOnce({ data: { user: { id: customer, email: 'other@example.com', email_confirmed_at: 'verified' } } });
    expect((await run()).status).toBe(409);
    expect(project.update).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();

    const key = 'visit-v2:' + reference + ':metered_arrived:customer';
    const ledgerEntry = {
      idempotency_key: key, status: 'succeeded', provider_reference: providerId,
      request_metadata: { domain_reference: key, subject: 'We’ve arrived', recipient_hash: createHash('sha256').update(email).digest('hex') },
    };
    project.update.mockImplementation(patch => {
      row = { ...row, ...patch };
      return project;
    });
    send.mockImplementationOnce(async message => {
      const link = new RegExp(origin + '/visit#' + reference + '\.' + '([A-Za-z0-9_-]{43})').exec(message.text);
      if (!link) throw Error('Expected arrival capability');
      expect(validTracking(row.intake_context.arrivalTracking, link[1])).toBe(true);
      expect(JSON.stringify(row.intake_context)).not.toContain(link[1]);
      expect(message.operationKey).toBe(key);
      operations.limit.mockResolvedValue({ data: [ledgerEntry] });
      return providerId;
    });
    expect(await (await run()).json()).toEqual({ outcome: 'accepted', delivery: 'provider_accepted' });
    expect(await (await run()).json()).toEqual({ outcome: 'already_accepted', delivery: 'provider_accepted' });
    expect(project.update).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledOnce();
  });

  it('does not send or rotate a committed arrival digest when the linked email changes before handoff', async () => {
    let row = checkoutRow('no_charge', 2);
    vi.stubEnv('CALMER_OPERATIONAL_ARRIVAL_LINK_DELIVERY_ENABLED', 'true');
    vi.stubEnv('CALMER_OPERATIONAL_VISIT_CLOCK_ENABLED', 'true');
    vi.stubEnv('CALMER_STATUS_EMAIL_CLICK_TRACKING_VERIFIED_OFF', 'true');
    project.maybeSingle.mockImplementation(async () => ({ data: row }));
    project.update.mockImplementation(patch => { row = { ...row, ...patch }; return project; });
    getUserById.mockResolvedValueOnce({ data: { user: { id: customer, email, email_confirmed_at: 'verified' } } })
      .mockResolvedValueOnce({ data: { user: { id: customer, email: 'changed@example.com', email_confirmed_at: 'verified' } } });
    const run = () => POST(input('"arrival_link:5"'), context);
    expect((await run()).status).toBe(409);
    expect(row.intake_context.arrivalTracking).toMatchObject({ digest: expect.stringMatching(/^[a-f0-9]{64}$/) });
    expect((await run()).status).toBe(409);
    expect(project.update).toHaveBeenCalledOnce();
    expect(send).not.toHaveBeenCalled();
  });

  it('keeps the original completion email and idempotency key after private feedback', async () => {
    const row = checkoutRow();
    const feedback = planOperationalReceiptFeedback(row, owner, Date.now(), { action: 'rating', revision: 7, rating: 'happy' });
    if (!feedback || feedback.unchanged) throw Error('Expected valid post-checkout feedback');
    row.intake_context = feedback.next;
    expect(row.intake_context.workflow).toMatchObject({ state: 'completed', revision: 8 });
    project.maybeSingle.mockResolvedValue({ data: row });
    operations.limit.mockResolvedValueOnce({ data: [] })
      .mockResolvedValue({ data: [entry('checkout', 'How did the visit go?')] });
    expect((await POST(input('"checkout:8"'), context)).status).toBe(409);
    expect(send).not.toHaveBeenCalled();
    expect(await (await POST(input('"checkout:7"'), context)).json()).toEqual({
      outcome: 'accepted', delivery: 'provider_accepted',
    });
    expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      operationKey: operationKey('checkout'), to: email, text: expect.stringContaining('/my-visits?receipt=' + reference),
    }));
    expect((await POST(input('"checkout:7"'), context)).status).toBe(200);
    expect(send).toHaveBeenCalledOnce();
    vi.stubEnv('SKIP_EMAILS', 'true');
    vi.stubEnv('TRANSACTIONAL_RESEND_PROVIDER', 'disabled');
    vi.stubEnv('CALMER_LIFECYCLE_DELIVERY_READINESS_ENABLED', 'true');
    expect(await readOperationalLifecycleReadiness(reference, owner, 'checkout')).toEqual({
      readiness: 'already_accepted', revision: 7, delivery: 'disabled',
    });
  });

  it('hands the exact signed-test paid receipt to the existing fake adapter and verifies durable replay', async () => {
    const loopback = 'http://127.0.0.1:3000';
    for (const [name, value] of Object.entries({
      ENV_TARGET: 'local', VERCEL_ENV: 'development', NEXT_PUBLIC_SITE_URL: loopback,
      NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321', VISIT_REQUEST_TEST_MODE: 'true',
      CALMER_OPERATIONAL_VISIT_CLOCK_ENABLED: 'true', CALMER_OPERATIONAL_VISIT_LIFECYCLE_SIMULATION_ENABLED: 'true',
      CALMER_OPERATIONAL_VISIT_CLOCK_NOTICE_SIMULATION_ENABLED: 'true', CALMER_LOCAL_TEST_CARD_EVIDENCE_VISIT_ID: reference,
      CALMER_LOCAL_TEST_CARD_EVIDENCE_USER_ID: customer, CALMER_PAID_RECEIPT_EMAIL_SIMULATION_ENABLED: 'true',
      SKIP_EMAILS: 'true', OFFLINE_ASSEMBLY_PROOF: 'true', TRANSACTIONAL_RESEND_PROVIDER: 'fake',
    })) vi.stubEnv(name, value);
    const accountId = 'acct_Fictional';
    const row = { ...checkoutRow(), email: 'customer@example.invalid' };
    const scope = closedOperationalVisitCheckoutScope(row, owner, Date.now());
    if (!scope) throw Error('Expected exact finished receipt');
    const attempt = { scope, intentId: 'pi_Fictional', customerId: 'cus_Fictional', paymentMethodId: 'pm_Fictional' };
    const rawBody = Buffer.from(JSON.stringify({
      id: 'evt_Fictional', object: 'event', account: accountId, livemode: false,
      type: 'payment_intent.succeeded', created: Math.floor(Date.now() / 1000),
      data: { object: { id: attempt.intentId, object: 'payment_intent', livemode: false, status: 'succeeded',
        customer: attempt.customerId, payment_method: attempt.paymentMethodId,
        amount: scope.totalCents, amount_received: scope.totalCents, currency: 'usd', metadata: ordinaryTestSettlementMetadata(scope) } },
    }));
    const signingSecret = 'whsec_FictionalFixture';
    const signature = Stripe.webhooks.generateTestHeaderString({ payload: rawBody.toString(), secret: signingSecret });
    const recorded = planOrdinaryTestSettlement({
      rawBody, signature, signingSecret, accountId, scope, savedAttempt: { accountId, mode: 'test', attempt },
    });
    if (!recorded) throw Error('Expected signed fixture verification');
    const witness = {
      attempt: { provider: 'stripe', operation_type: attemptType, idempotency_key: ordinaryTestSettlementAttemptKey(accountId, reference),
        provider_reference: attempt.intentId, status: 'pending',
        request_metadata: { scope, accountId, customerId: attempt.customerId, paymentMethodId: attempt.paymentMethodId, mode: 'test' } },
      operation: recorded.operation,
      webhookReceipt: { ...recorded.verifiedReceiptIdentity, status: 'processed', processed_at: new Date().toISOString() },
    };
    const fixture = { row, accountId, verifiedAccount: { id: customer, email: row.email, emailConfirmed: true, anonymous: false }, settlement: witness };
    const adapter = transactionalEmailAdapter();
    if (adapter.mode !== 'fake' || !adapter.adapter) throw Error('Expected fake adapter');
    const ledger = new Map<string, Array<{ idempotency_key: string; status: string; provider_reference: string; request_metadata: unknown }>>();
    const sendFake = vi.fn(async (message: DurableTransactionalEmail) => {
      const sent = await adapter.adapter!.send({ ...message, from: 'sender@example.invalid', idempotencyKey: message.operationKey });
      ledger.set(message.operationKey, [{ idempotency_key: message.operationKey, status: 'succeeded',
        provider_reference: sent.providerMessageId, request_metadata: { domain_reference: message.domainReference, subject: message.subject,
          recipient_hash: createHash('sha256').update(message.to).digest('hex') } }]);
      return sent.providerMessageId;
    });
    const readFixture = vi.fn().mockResolvedValue(fixture);
    const run = () => simulateSavedOperationalPaidReceipt(reference, owner, {
      readFixture, readLedger: async key => ledger.get(key) ?? [], sendFake,
    });
    readFixture.mockResolvedValueOnce({ ...fixture, settlement: { ...witness, webhookReceipt: { ...witness.webhookReceipt, signature_verified: false } } });
    expect(await run()).toBe('needs_review');
    readFixture.mockResolvedValueOnce(fixture).mockResolvedValueOnce({ ...fixture, row: { ...row, email: 'changed@example.invalid' } });
    expect(await run()).toBe('needs_review');
    expect(sendFake).not.toHaveBeenCalled();
    expect(await run()).toBe('simulated');
    expect(sendFake).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      subject: '[Test] Your receipt is ready', to: row.email, text: expect.stringContaining(loopback + '/my-visits?receipt=' + reference),
    }));
    const feedback = planOperationalReceiptFeedback(row, owner, Date.now(), { action: 'rating', revision: 7, rating: 'happy' });
    if (!feedback || feedback.unchanged) throw Error('Expected new feedback');
    readFixture.mockResolvedValue({ ...fixture, row: { ...row, intake_context: feedback.next } });
    expect(await run()).toBe('already_simulated');
    expect(sendFake).toHaveBeenCalledOnce();
    vi.stubEnv('TRANSACTIONAL_RESEND_PROVIDER', 'live');
    expect(await run()).toBe('disabled');
    expect(send).not.toHaveBeenCalled();
  });

  it('stages a test-paid receipt email only from exact signed settlement evidence, never sending', async () => {
    const row = checkoutRow();
    project.maybeSingle.mockResolvedValue({ data: row });
    settlementSettings.mockReturnValue({ ownerId: owner, origin, accountId: 'acct_Test' });
    vi.stubEnv('CALMER_LIFECYCLE_DELIVERY_READINESS_ENABLED', 'true');
    vi.stubEnv('CALMER_PAID_RECEIPT_EMAIL_READINESS_ENABLED', '');
    vi.stubEnv('SKIP_EMAILS', 'true');
    vi.stubEnv('TRANSACTIONAL_RESEND_PROVIDER', 'disabled');
    const status = () => readOperationalPaidReceiptReadiness(reference, owner);
    expect(await status()).toBeNull();
    expect(readSettlement).not.toHaveBeenCalled();
    vi.stubEnv('CALMER_PAID_RECEIPT_EMAIL_READINESS_ENABLED', 'true');
    readSettlement.mockResolvedValueOnce('awaiting_confirmation').mockResolvedValueOnce('needs_review').mockResolvedValue('verified');
    expect(await status()).toBe('settlement_pending');
    expect(await status()).toBe('needs_review');
    expect(operations.limit).not.toHaveBeenCalled();
    expect(await status()).toBe('prepared');
    expect(readSettlement).toHaveBeenLastCalledWith(expect.objectContaining({
      visitId: reference, userId: customer, currency: 'usd', totalCents: 2000,
    }));
    const key = operations.eq.mock.calls.find(([name]) => name === 'idempotency_key')?.[1];
    expect(key).toMatch(new RegExp('^visit-v2:' + reference + ':paid-test-receipt:[a-f0-9]{64}:customer$'));
    expect(key).not.toBe(operationKey('checkout'));
    operations.limit.mockResolvedValueOnce({ data: [{
      idempotency_key: key, status: 'succeeded', provider_reference: providerId,
      request_metadata: { domain_reference: key, subject: '[Test] Your receipt is ready',
        recipient_hash: createHash('sha256').update(email).digest('hex') },
    }] });
    expect(await status()).toBe('already_accepted');
    project.maybeSingle.mockResolvedValueOnce({ data: row }).mockResolvedValueOnce({ data: { ...row, email: 'changed@example.com' } });
    expect(await status()).toBe('needs_review');
    vi.stubEnv('TRANSACTIONAL_RESEND_PROVIDER', 'live');
    expect(await status()).toBeNull();
    expect(send).not.toHaveBeenCalled();
  });

  it('prepares ordinary paid receipt mail only after exact persisted live proof', async () => {
    const row = checkoutRow(customerApprovedCheckoutMode);
    const now = Date.now();
    const request = { revision: 7, totalCents: 2000 };
    const card = { mode: 'live', stripeAccountId: 'acct_A', stripeCustomerId: 'cus_A', paymentMethodId: 'pm_A' };
    row.intake_context[ordinaryBookedLiveCardKey] = bindOrdinaryBookedLiveCard(row.intake_context[visitTotalReviewTermsKey], card);
    const approval = planOrdinaryVisitPaymentApproval(row, owner, now, { ...request, action: 'approve_visit_total' });
    if (approval?.state !== 'new') throw Error('Expected approved fixture');
    row.intake_context = approval.next;
    const stage = planOrdinaryVisitPaymentStage(row, owner, now, request, card);
    if (stage?.state !== 'new') throw Error('Expected staged fixture');
    const linked = { intentId: 'pi_Live', stageDigest: createHash('sha256').update(JSON.stringify(stage.record)).digest('hex') };
    row.intake_context = { ...stage.next, [ordinaryUnconfirmedStripeKey]: linked };
    const authorized = planOrdinaryFinalPaymentAuthorization(row, owner, now, {
      ...request, action: 'authorize_prepared_visit_payment', authorizeExactCharge: true,
    });
    if (authorized?.state !== 'new') throw Error('Expected authorized fixture');
    row.intake_context = authorized.next;
    const witness = { kind: 'ordinary_live_paid_witness_v1', ...linked, stripeAccountId: 'acct_A', chargeId: 'ch_Live',
      totalCents: 2000, currency: 'usd', authorizedAt: authorized.record.authorizedAt, verifiedAt: new Date(now).toISOString() };
    const readPaidWitness = vi.fn();
    const readDeliveryLedger = vi.fn().mockResolvedValue([]);
    const run = (verifiedEmail = email) => prepareOrdinaryPaidReceiptEmail({
      savedRow: row, ownerId: owner, origin, linkedAccount: { id: customer, verifiedEmail },
    }, { readPaidWitness, readDeliveryLedger });
    expect(await run()).toEqual({ outcome: 'disabled' });
    expect(readPaidWitness).not.toHaveBeenCalled();
    vi.stubEnv('CALMER_ORDINARY_PAID_RECEIPT_EMAIL_ENABLED', 'true');
    expect(await run('not-the-customer@example.com')).toEqual({ outcome: 'needs_review' });
    expect(readPaidWitness).not.toHaveBeenCalled();
    for (const invalid of [null, { ...witness, kind: 'test' }, { ...witness, totalCents: 1900 }, { ...witness, stageDigest: '0'.repeat(64) }]) {
      readPaidWitness.mockResolvedValueOnce(invalid);
      expect(await run()).toEqual({ outcome: 'needs_review' });
    }
    expect(readDeliveryLedger).not.toHaveBeenCalled();
    readPaidWitness.mockResolvedValue(witness);
    const result = await run();
    if (result.outcome !== 'prepared') throw Error('Expected protected receipt email');
    expect(result.email).toMatchObject({ subject: 'Your receipt is ready', to: email,
      text: expect.stringContaining(origin + '/my-visits?receipt=' + reference) });
    expect(result.email.text).not.toMatch(/pi_Live|ch_Live|acct_A/);
    expect(readPaidWitness).toHaveBeenLastCalledWith({ ...linked, stripeAccountId: 'acct_A' });
    const key = result.email.operationKey;
    readDeliveryLedger.mockResolvedValueOnce([{
      idempotency_key: key, status: 'succeeded', provider_reference: providerId,
      request_metadata: { domain_reference: key, subject: result.email.subject,
        recipient_hash: createHash('sha256').update(email).digest('hex') },
    }]);
    expect(await run()).toEqual({ outcome: 'already_accepted', operationKey: key });
    expect(send).not.toHaveBeenCalled();

    const postPaidReceipt = (revision = 7) => POST(input('"paid_receipt:' + revision + '"'), context);
    project.maybeSingle.mockResolvedValue({ data: row });
    vi.stubEnv('CALMER_ORDINARY_PAID_RECEIPT_EMAIL_ENABLED', 'false');
    expect((await postPaidReceipt()).status).toBe(404);
    vi.stubEnv('CALMER_ORDINARY_PAID_RECEIPT_EMAIL_ENABLED', 'true');
    expect((await postPaidReceipt()).status).toBe(409); // Authorization alone is not payment.
    row.intake_context[ordinaryPaidWitnessKey] = witness;
    expect((await postPaidReceipt()).status).toBe(409); // Missing durable dispatch.
    row.intake_context[confirmationDispatchKey] = {
      kind: 'ordinary_live_confirmation_dispatch_v1', ...linked,
      authorizedAt: witness.authorizedAt, startedAt: witness.verifiedAt,
    };
    expect((await postPaidReceipt(6)).status).toBe(409);
    expect(refreshPaidWitness).not.toHaveBeenCalled();
    refreshPaidWitness.mockResolvedValueOnce(null).mockResolvedValueOnce({ ...witness, chargeId: 'ch_Other' })
      .mockResolvedValue(witness);
    expect((await postPaidReceipt()).status).toBe(409);
    expect((await postPaidReceipt()).status).toBe(409);
    project.maybeSingle.mockResolvedValueOnce({ data: row }).mockResolvedValueOnce({ data: { ...row, email: 'changed@example.com' } });
    expect((await postPaidReceipt()).status).toBe(409);
    expect(send).not.toHaveBeenCalled();
    operations.limit.mockResolvedValueOnce({ data: [] }).mockResolvedValue({ data: [{
      idempotency_key: key, status: 'succeeded', provider_reference: providerId,
      request_metadata: { domain_reference: key, subject: 'Your receipt is ready', recipient_hash: createHash('sha256').update(email).digest('hex') },
    }] });
    expect(await (await postPaidReceipt()).json()).toEqual({ outcome: 'accepted', delivery: 'provider_accepted' });
    expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      operationKey: key, to: email, text: expect.stringContaining(origin + '/my-visits?receipt=' + reference),
    }));
    expect(refreshPaidWitness).toHaveBeenLastCalledWith(expect.objectContaining({ id: reference }), owner, origin,
      { action: 'authorize_prepared_visit_payment', authorizeExactCharge: true, revision: 7, totalCents: 2000 },
      witness.verifiedAt);
    expect(await (await postPaidReceipt()).json()).toEqual({ outcome: 'already_accepted', delivery: 'provider_accepted' });
    expect(send).toHaveBeenCalledOnce();
    expect(refreshPaidWitness).toHaveBeenCalledTimes(4);
  });

  it('uses the same owner control and ledger for one exact hold-funded paid receipt', async () => {
    for (const [key, value] of Object.entries({
      CALMER_ORDINARY_PAID_RECEIPT_EMAIL_ENABLED: 'true', CALMER_ORDINARY_STRIPE_LIVE_BOOKING_HOLD_CAPTURE_ENABLED: 'true',
      CALMER_ORDINARY_STRIPE_LIVE_BOOKING_HOLD_ENABLED: 'true', CALMER_ORDINARY_STRIPE_LIVE_BOOKING_HOLD_ORIGIN: origin,
      CALMER_ORDINARY_STRIPE_LIVE_BOOKING_HOLD_SECRET_KEY: 'rk_live_Fictional', CALMER_ORDINARY_STRIPE_LIVE_CARD_ACCOUNT_ID: 'acct_A',
    })) vi.stubEnv(key, value);
    const row = checkoutRow(customerApprovedCheckoutMode);
    const now = Date.now();
    const revision = 7;
    const totalCents = 2000;
    const card = { mode: 'live', stripeAccountId: 'acct_A', stripeCustomerId: 'cus_A', paymentMethodId: 'pm_A' };
    row.intake_context[ordinaryBookedLiveCardKey] = bindOrdinaryBookedLiveCard(row.intake_context[visitTotalReviewTermsKey], card);
    const finished = ordinaryVisitPaymentReview(row, owner, now);
    if (!finished) throw Error('Expected finished quote');
    const approvedAtMs = finished.basis.endedAtMs + 1000;
    const approved = planOrdinaryVisitPaymentApproval(row, owner, approvedAtMs, { revision, totalCents, action: 'approve_visit_total' });
    if (approved?.state !== 'new') throw Error('Expected approved fixture');
    row.intake_context = approved.next;
    const startsAtMs = Date.parse(row.visit_scheduled_start);
    const claimTime = startsAtMs - 120_000;
    const booking = { visitId: reference, userId: customer, proposalId: finished.basis.bookingId, quoteRevision: 2, startsAtMs, card };
    const consent = createOrdinaryBookingHoldConsent(booking, claimTime);
    const hold = planOrdinaryVisitBookingHold({ currentBooking: booking, savedConsent: consent, savedAttempt: undefined,
      providerHold: undefined, now: claimTime, bookingState: 'pending' });
    if (hold.outcome !== 'claim_authorization') throw Error('Expected hold claim');
    const { bindingDigest, generation } = hold.next;
    const deadlineMs = approvedAtMs + 3600_000;
    const intentId = 'pi_LiveHold';
    const dispatchedAtMs = approvedAtMs + 1000;
    row.intake_context = { ...row.intake_context, [ordinaryLiveBookingHoldConsentKey]: consent,
      [ordinaryLiveBookingHoldAttemptKey]: { ...hold.next, intentId, captureBeforeMs: deadlineMs },
      [ordinaryLiveBookingHoldDispatchKey]: { bindingDigest, generation },
      [ordinaryLiveHoldFinalCaptureKey]: { kind: 'ordinary_live_hold_final_capture_v1', bindingDigest, generation, intentId,
        deadlineMs, revision, approvedAtMs, basis: finished.basis, dispatchedAtMs },
    };
    const witness = { kind: 'ordinary_live_hold_paid_witness_v1', bindingDigest, generation, intentId,
      chargeId: 'ch_LiveHold', stripeAccountId: card.stripeAccountId, totalCents, currency: 'usd', dispatchedAtMs, verifiedAtMs: dispatchedAtMs + 500 };
    project.maybeSingle.mockResolvedValue({ data: row });
    const postPaid = () => POST(input('"paid_receipt:7"'), context);
    expect((await postPaid()).status).toBe(409); // A capture dispatch alone is not paid.
    row.intake_context[ordinaryLiveHoldPaidWitnessKey] = witness;
    refreshHoldPaidWitness.mockResolvedValueOnce(null).mockResolvedValueOnce({ ...witness, chargeId: 'ch_Different' }).mockResolvedValue(witness);
    expect((await postPaid()).status).toBe(409);
    expect((await postPaid()).status).toBe(409);
    expect(send).not.toHaveBeenCalled();
    send.mockImplementationOnce(async message => {
      const key = message.operationKey;
      expect(key).toMatch(new RegExp('^visit-v2:' + reference + ':paid-receipt:[a-f0-9]{64}:customer$'));
      expect(JSON.stringify(message)).not.toMatch(/ch_LiveHold|pi_LiveHold|acct_A/);
      operations.limit.mockResolvedValue({ data: [{
        idempotency_key: key, status: 'succeeded', provider_reference: providerId,
        request_metadata: { domain_reference: key, subject: message.subject, recipient_hash: createHash('sha256').update(email).digest('hex') },
      }] });
      return providerId;
    });
    expect(await (await postPaid()).json()).toEqual({ outcome: 'accepted', delivery: 'provider_accepted' });
    expect(await (await postPaid()).json()).toEqual({ outcome: 'already_accepted', delivery: 'provider_accepted' });
    expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      to: email, text: expect.stringContaining(origin + '/my-visits?receipt=' + reference),
    }));
    expect(refreshHoldPaidWitness).toHaveBeenCalledTimes(3);
    expect(refreshHoldPaidWitness).toHaveBeenLastCalledWith(expect.objectContaining({ id: reference }), owner, origin,
      { revision, totalCents, authorizeExactCharge: true });
    expect(refreshPaidWitness).not.toHaveBeenCalled();
  });

  it('withholds a checkout email until the exact saved customer receipt is readable', async () => {
    project.maybeSingle.mockResolvedValueOnce({ data: saved('checkout') });
    expect((await POST(input('"checkout:3"'), context)).status).toBe(409);
    const row = checkoutRow(customerApprovedCheckoutMode);
    const checkout = () => POST(input('"checkout:7"'), context);
    project.maybeSingle.mockResolvedValue({ data: row });
    vi.stubEnv('CALMER_ORDINARY_VISIT_PAYMENT_APPROVAL_ENABLED', 'false');
    expect((await checkout()).status).toBe(409);
    vi.stubEnv('CALMER_ORDINARY_VISIT_PAYMENT_APPROVAL_ENABLED', 'true');
    project.maybeSingle.mockResolvedValueOnce({ data: row }).mockImplementationOnce(async () => {
      vi.stubEnv('CALMER_OPERATIONAL_VISIT_RECEIPT_ENABLED', 'false');
      return { data: row };
    });
    expect((await checkout()).status).toBe(409);
    expect(send).not.toHaveBeenCalled();
    vi.stubEnv('CALMER_OPERATIONAL_VISIT_RECEIPT_ENABLED', 'true');
    operations.limit.mockResolvedValueOnce({ data: [] }).mockResolvedValueOnce({ data: [entry('checkout', 'How did the visit go?')] });
    expect((await checkout()).status).toBe(200);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('refuses default-off settings, cross-origin calls and unsupported confirmations', async () => {
    vi.stubEnv('CALMER_OPERATIONAL_VISIT_LIFECYCLE_DELIVERY_ENABLED', undefined);
    expect((await POST(input(), context)).status).toBe(404);
    vi.stubEnv('CALMER_OPERATIONAL_VISIT_LIFECYCLE_DELIVERY_ENABLED', 'true');
    expect((await POST(input(undefined, 'https://other.invalid'), context)).status).toBe(404);
    expect((await POST(input('"received:3"'), context)).status).toBe(428);
    vi.stubEnv('CALMER_OPERATIONAL_VISIT_ARRIVAL_STATUS_ENABLED', 'false');
    expect((await POST(input('"arrive:3"'), context)).status).toBe(404);
    vi.stubEnv('CALMER_OPERATIONAL_VISIT_CHANGE_ENABLED', 'false');
    expect((await POST(input('"replacement_offered:3"'), context)).status).toBe(404);
    vi.stubEnv('CALMER_OPERATIONAL_VISIT_RECEIPT_ENABLED', 'false');
    expect((await POST(input('"checkout:3"'), context)).status).toBe(404);
    expect(verifyAdmin).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it('refuses an unpinned admin, mismatched recipient and stale or changed snapshot', async () => {
    verifyAdmin.mockResolvedValueOnce({ user: { id: customer } });
    expect((await POST(input(), context)).status).toBe(404);
    getUserById.mockResolvedValueOnce({ data: { user: { id: customer, email: 'someone@example.com', email_confirmed_at: 'verified' } } });
    expect((await POST(input(), context)).status).toBe(409);
    project.maybeSingle.mockResolvedValueOnce({ data: saved('quote_ready', 4) });
    expect((await POST(input(), context)).status).toBe(409);
    project.maybeSingle.mockResolvedValueOnce({ data: saved() }).mockResolvedValueOnce({ data: null });
    expect((await POST(input(), context)).status).toBe(409);
    expect(send).not.toHaveBeenCalled();
  });

  it('does not treat missing or mismatched acceptance as success or retry pending evidence', async () => {
    expect((await POST(input(), context)).status).toBe(409);
    const evidence = entry('quote_ready', 'Your visit quote is ready');
    operations.limit.mockResolvedValueOnce({ data: [] })
      .mockResolvedValueOnce({ data: [{ ...evidence, provider_reference: reference }] });
    expect((await POST(input(), context)).status).toBe(409);
    operations.limit.mockResolvedValueOnce({ data: [{ ...evidence, status: 'pending' }] });
    expect((await POST(input(), context)).status).toBe(409);
    expect(send).toHaveBeenCalledTimes(2);
  });
});
