import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ auth: vi.fn(), from: vi.fn(), previewPayment: vi.fn(), ordinaryPayment: vi.fn(), cardEnabled: vi.fn(), checkCard: vi.fn(), intentEnabled: vi.fn(), prepareIntent: vi.fn(), recoveryEnabled: vi.fn(), recoverIntent: vi.fn(), confirmEnabled: vi.fn(), confirmIntent: vi.fn(), readConfirmation: vi.fn(), customerPayEnabled: vi.fn(), handoff: vi.fn(), paidWitnessEnabled: vi.fn(), readPaidWitness: vi.fn() }));
vi.mock('server-only', () => ({}));
const mockHold = vi.hoisted(() => ({ enabled: vi.fn(), capture: vi.fn(), check: vi.fn(), replacementEnabled: vi.fn(), replacement: vi.fn(), recoverReplacement: vi.fn(), settlementEnabled: vi.fn(), advance: vi.fn(), checkSettlement: vi.fn(), tipPaymentEnabled: vi.fn(), prepareTip: vi.fn(), readTip: vi.fn(), tipConfirmationEnabled: vi.fn(), planTipConfirmation: vi.fn(), readSettledTip: vi.fn(), tipExecutionEnabled: vi.fn(), executeTip: vi.fn(), tipIssuerEnabled: vi.fn(), tipHandoff: vi.fn() }));
vi.mock('@/lib/ordinary-stripe-test-booking-hold', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/ordinary-stripe-test-booking-hold')>(),
  ordinaryStripeTestBookingHoldCaptureEnabled: mockHold.enabled, captureOrdinaryStripeTestBookingHold: mockHold.capture,
  readOrdinaryStripeTestBookingHoldCapture: mockHold.check,
  ordinaryStripeTestBookingHoldReplacementEnabled: mockHold.replacementEnabled,
  startOrdinaryStripeTestBookingHoldReplacement: mockHold.replacement,
  recoverOrdinaryStripeTestBookingHoldReplacement: mockHold.recoverReplacement,
  ordinaryStripeTestBookingHoldReplacementSettlementEnabled: mockHold.settlementEnabled,
  advanceOrdinaryStripeTestBookingHoldReplacement: mockHold.advance,
  readOrdinaryStripeTestBookingHoldReplacementCapture: mockHold.checkSettlement,
  ordinaryStripeTestHoldTipPaymentEnabled: mockHold.tipPaymentEnabled,
  prepareOrdinaryStripeTestHoldTip: mockHold.prepareTip, readPreparedOrdinaryStripeTestHoldTip: mockHold.readTip,
  ordinaryStripeTestHoldTipConfirmationEnabled: mockHold.tipConfirmationEnabled,
  ordinaryStripeTestHoldTipExecutionEnabled: mockHold.tipExecutionEnabled, executeOrdinaryStripeTestHoldTip: mockHold.executeTip,
  ordinaryStripeTestHoldTipIssuerEnabled: mockHold.tipIssuerEnabled, readOrdinaryStripeTestTipIssuerHandoff: mockHold.tipHandoff,
  planOrdinaryStripeTestHoldTipConfirmation: mockHold.planTipConfirmation, readSettledOrdinaryStripeTestHoldTip: mockHold.readSettledTip,
}));
const mockPaidTip = vi.hoisted(() => ({ prepareEnabled: vi.fn(), executeEnabled: vi.fn(), prepare: vi.fn(),
  readPrepared: vi.fn(), recover: vi.fn(), execute: vi.fn(), readSettled: vi.fn(), issuerEnabled: vi.fn(), issuerHandoff: vi.fn() }));
vi.mock('@/lib/ordinary-paid-tip-stripe-preparation', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/ordinary-paid-tip-stripe-preparation')>(),
  ordinaryPaidTipPreparationEnabled: mockPaidTip.prepareEnabled, ordinaryPaidTipExecutionEnabled: mockPaidTip.executeEnabled,
  prepareOrdinaryPaidTip: mockPaidTip.prepare, readOrdinaryPreparedTip: mockPaidTip.readPrepared,
  recoverOrdinaryPreparedTip: mockPaidTip.recover, executeOrdinaryPaidTip: mockPaidTip.execute,
  readSettledOrdinaryPaidTip: mockPaidTip.readSettled, ordinaryPaidTipIssuerEnabled: mockPaidTip.issuerEnabled,
  readOrdinaryPaidTipIssuerHandoff: mockPaidTip.issuerHandoff,
}));
vi.mock('@/lib/ordinary-stripe-live-card-adapter', () => ({
  ordinaryLiveCardSetupEnabled: mocks.cardEnabled, recheckOrdinaryBookedLiveCard: mocks.checkCard,
}));
vi.mock('@/lib/ordinary-visit-unconfirmed-stripe', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/ordinary-visit-unconfirmed-stripe')>(),
  ordinaryUnconfirmedStripeEnabled: mocks.intentEnabled, prepareOrdinaryUnconfirmedStripe: mocks.prepareIntent,
  ordinaryStripeRecoveryEnabled: mocks.recoveryEnabled, recoverOrdinaryUnconfirmedStripe: mocks.recoverIntent,
}));
vi.mock('@/lib/ordinary-stripe-confirm-payment', () => ({
  ordinaryStripeConfirmationEnabled: mocks.confirmEnabled, readOrdinaryStripeConfirmation: mocks.readConfirmation,
  ordinaryStripePaidWitnessEnabled: mocks.paidWitnessEnabled, readOrdinaryStripePaidWitness: mocks.readPaidWitness,
  submitOrdinaryStripeConfirmation: mocks.confirmIntent, ordinaryStripeCustomerPaymentEnabled: mocks.customerPayEnabled,
  readOrdinaryStripeIssuerHandoff: mocks.handoff,
}));
vi.mock('@/lib/ordinary-visit-test-settlement-status', () => ({ loadOrdinaryVisitTestSettlementStatus: mocks.ordinaryPayment }));
vi.mock('@/lib/operational-pre-booking-stripe-test', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/operational-pre-booking-stripe-test')>(),
  readHostedPreviewBookedStripeTestPayment: mocks.previewPayment,
}));
vi.mock('@/lib/api-auth', () => ({ verifyAuth: mocks.auth }));
vi.mock('@/lib/supabase', () => ({ getSupabaseAdmin: () => ({ from: mocks.from }) }));
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: async () => ({ allowed: true }) }));

import { GET, POST } from '@/app/api/visit-requests/operational/receipt/[reference]/route';
import {
  associateOperationalBookedStripeTestCard, operationalBookedStripeTestCardKey,
  verifiedOperationalPreBookingStripeTest,
} from '@/lib/operational-pre-booking-stripe-test';
import { prepareOperationalBookedStripeTestCheckout } from '@/lib/operational-visit-booked-stripe-test-checkout';
import { hasOperationalVisitTestPaymentConsent, operationalVisitTestPaymentConsentKey } from '@/lib/operational-visit-test-payment-consent';
import { createOrdinaryBookingHoldConsent, ordinaryBookingHoldAttemptKey, ordinaryBookingHoldConsentKey,
  planOrdinaryVisitBookingHold, stageOrdinaryTestHoldCapture, ordinaryTestHoldCaptureDispatchKey, stageOrdinaryTestHoldReplacement, ordinaryTestHoldReplacementDispatchKey, ordinaryTestHoldReplacementRequestKey } from '@/lib/ordinary-visit-booking-hold';
import { ordinaryTestHoldTipPreparationKey } from '@/lib/ordinary-stripe-test-booking-hold';
import { testHoldReplacementCaptureKey, testHoldReplacementReleaseKey, testHoldTipPaymentKey, testHoldTipConfirmationKey } from '@/lib/operational-stripe-test-hold-receipt';
import { bookingHoldCheckoutRehearsalKey, bookingHoldTipRehearsalKey } from '@/lib/operational-booking-hold-checkout-rehearsal';
import { visitMeteredRates } from '@/lib/visit-pricing';
import { planOperationalVisitClock } from '@/lib/operational-visit-clock';
import { projectOwnerOperationalCheckout } from '@/lib/owner-operational-checkout-summary';
import type { ReceiptRow } from '@/lib/operational-visit-receipt';
import { customerApprovedCheckoutMode, visitTotalReviewTermsKey, visitTotalReviewTermsVersion } from '@/lib/visit-payment-review';
import { bindOrdinaryBookedLiveCard, ordinaryBookedLiveCardKey } from '@/lib/ordinary-booked-live-card';
import { ordinaryUnconfirmedStripeKey } from '@/lib/ordinary-visit-unconfirmed-stripe';
import { ordinaryLiveBookingHoldAttemptKey } from '@/lib/ordinary-live-booking-hold-gate';
import { planOrdinaryPaidTipPreparation } from '@/lib/ordinary-paid-tip-authorization';
import { ordinaryPaidTipExecutionDispatchKey } from '@/lib/ordinary-paid-tip-stripe-preparation';
import { ordinaryPaidWitnessKey } from '@/lib/ordinary-live-paid-witness';
import { ordinaryFinalPaymentAuthorizationKey } from '@/lib/ordinary-final-payment-authorization';
import { ordinaryPaymentStageKey } from '@/lib/ordinary-visit-payment-stage';
import { ordinaryVisitPaymentApprovalKey } from '@/lib/ordinary-visit-payment-approval';
import { APPROVED_CLOUD_SUPABASE_URL } from '@/lib/request-only-staging-profile.mjs';
import { prepareTestMeteredOffer, snapshotTestMeteredConsent } from '@/lib/visit-billing-consent';
import { initialVisitWorkflow } from '@/lib/visit-workflow';
import { planOperationalTravelCancellation } from '@/lib/operational-travel-cancellation';

const origin = 'https://service.example';
const uuid = (n: number) => '00000000-0000-4000-8000-00000000000' + n;
const id = uuid(1), userId = uuid(2), ownerId = uuid(3), bookingId = uuid(4), agreementId = uuid(5);
const email = 'customer@example.org';
const base = Date.parse('2026-12-09T15:00:00Z');
const stamp = (minutes: number) => new Date(base + minutes * 60_000).toISOString();
const params = { params: Promise.resolve({ reference: id }) };
const url = origin + '/api/visit-requests/operational/receipt/' + id;

function fixture(noAnswer = false, stopAfterDeparture = false, checkoutMinute = 20): ReceiptRow {
  const match = { start: stamp(-10), end: stamp(60), scope: 'Visit', revision: 2 };
  const offer = prepareTestMeteredOffer({
    estimateMinutes: { travel: 8, work: 30 }, capMinutes: { travel: 10, work: checkoutMinute > 20 ? 60 : 40 },
  }, match);
  const agreement = snapshotTestMeteredConsent(offer, { agreementId, userId, consentedAt: match.start });
  const row: ReceiptRow = {
    id, user_id: userId, email, updated_at: stamp(31), visit_scheduled_start: match.start, visit_scheduled_end: match.end,
    visit_change_request: null, intake_context: {
      kind: 'visit_request', requestMode: 'operational_visit_v1', operationalBookingPaymentMode: 'no_charge',
      goals: match.scope, workflow: { ...initialVisitWorkflow(match.start), state: 'accepted', revision: 3 },
      timeSuggestion: { id: bookingId, start: match.start, end: match.end, date: '2026-12-09', time: '09:50', reply: 'works' },
      customerBookedSuggestionId: bookingId, billingApprovalRevision: 2,
      meteredBillingOffer: offer, meteredBillingConsentHistory: [agreement],
    },
  };
  const steps = noAnswer ? (['depart', 'arrive', 'no_answer'] as const) : (['depart', 'arrive', 'with_customer', 'checkout'] as const);
  (stopAfterDeparture ? steps.slice(0, 1) : steps).forEach((step, i) => {
    const next = planOperationalVisitClock(row, { step, revision: 3 + i, ...(step === 'checkout' ? { confirmCheckout: true } : {}) },
      ownerId, base + [0, 8, noAnswer ? 28 : 9, checkoutMinute][i] * 60_000);
    if (!next) throw new Error('Invalid clock fixture: ' + step);
    row.intake_context = next.next;
  });
  return row;
}

function enablePinnedHoldReceipt() {
    const preview = 'https://feature-needthisdone.vercel.app';
    for (const [key, value] of Object.entries({
      VERCEL_ENV: 'preview', ENV_TARGET: 'cloud', NEXT_PUBLIC_SITE_URL: preview,
      VERCEL_URL: new URL(preview).hostname, NEXT_PUBLIC_SUPABASE_URL: APPROVED_CLOUD_SUPABASE_URL,
      CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_VISIT_ID: id, CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_USER_ID: userId,
      CALMER_ORDINARY_STRIPE_TEST_CARD_SETUP_ENABLED: 'true', CALMER_ORDINARY_STRIPE_CUSTOMER_LINK_READ_ENABLED: 'true',
      CALMER_OPERATIONAL_VISIT_BOOKING_ENABLED: 'true', CALMER_OPERATIONAL_VISIT_ACCESS_ENABLED: 'true',
      CALMER_OPERATIONAL_VISIT_REQUIRE_CARD_SETUP: 'true', CALMER_ORDINARY_STRIPE_TEST_CARD_SETUP_ACCOUNT_ID: 'acct_Fake',
      CALMER_ORDINARY_STRIPE_TEST_CARD_SETUP_SECRET_KEY: 'rk_test_Fake', SKIP_CACHE: 'false', REDIS_URL: 'fake',
      SKIP_EMAILS: 'true', OFFLINE_ASSEMBLY_PROOF: 'false', STRIPE_INVOICE_PROVIDER: 'disabled',
      TRANSACTIONAL_RESEND_PROVIDER: 'disabled', CALMER_ORDINARY_STRIPE_TEST_BOOKING_HOLD_RECEIPT_ENABLED: 'true',
    })) vi.stubEnv(key, value);
    return preview;
}

function enableTotalReview(row: ReceiptRow) {
  row.intake_context.operationalBookingPaymentMode = customerApprovedCheckoutMode;
  row.intake_context[visitTotalReviewTermsKey] = {
    version: visitTotalReviewTermsVersion, visitId: id, userId, bookingId, agreementId,
    approvalRevision: 2, rateVersion: visitMeteredRates.version, acceptedAt: stamp(-10),
  };
}

function mockDb(row: ReceiptRow, conflict = false, dbSetsTimestamp = false) {
  const read = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), maybeSingle: vi.fn(async () => ({ data: row })) };
  const write = { eq: vi.fn().mockReturnThis(), is: vi.fn().mockReturnThis(), select: vi.fn().mockReturnThis(), maybeSingle: vi.fn() };
  const update = vi.fn((patch: Partial<ReceiptRow>) => {
    if (!conflict) row = { ...row, ...patch, ...(dbSetsTimestamp ? { updated_at: new Date(Date.now() + 10).toISOString() } : {}) };
    write.maybeSingle.mockResolvedValueOnce({ data: conflict ? null : row });
    return write;
  });
  mocks.from.mockReturnValue({ ...read, update });
  return { update, write, read, saved: () => row };
}
const get = () => GET(new Request(url), params);
const post = (body: object, source = origin) => POST(new Request(url, {
  method: 'POST', headers: { origin: source, 'content-type': 'application/json' }, body: JSON.stringify(body),
}), params);

describe('ordinary no-charge visit receipt', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(base + 32 * 60_000);
    for (const [key, value] of Object.entries({
      ENV_TARGET: 'cloud', VERCEL_ENV: 'production', NEXT_PUBLIC_SUPABASE_URL: APPROVED_CLOUD_SUPABASE_URL,
      NEXT_PUBLIC_SITE_URL: origin, CALMER_REQUEST_PILOT_OWNER_ID: ownerId, REDIS_URL: 'redis://example.org',
      CALMER_OPERATIONAL_VISIT_ACCESS_ENABLED: 'true', CALMER_OPERATIONAL_VISIT_RECEIPT_ENABLED: 'true', SKIP_CACHE: 'false',
    })) vi.stubEnv(key, value);
    mocks.auth.mockResolvedValue({ user: { id: userId, email, email_confirmed_at: stamp(-10) } });
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

  it('rejects default-off, cross-origin or unverified requests before a data read', async () => {
    vi.stubEnv('CALMER_OPERATIONAL_VISIT_RECEIPT_ENABLED', 'false');
    expect((await get()).status).toBe(404);
    vi.stubEnv('CALMER_OPERATIONAL_VISIT_RECEIPT_ENABLED', 'true');
    expect((await post({ action: 'tip', revision: 7, percent: 7 }, 'https://other.example')).status).toBe(404);
    mocks.auth.mockResolvedValue({ user: { id: userId, email } });
    expect((await get()).status).toBe(404);
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it('reuses the saved meter and no-charge agreement without exposing IDs or asserting payment', async () => {
    const db = mockDb(fixture());
    const response = await get();
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(await response.json()).toEqual({ revision: 7, outcome: 'completed', travelMinutes: 8, onSiteMinutes: 12,
      travelCents: 800, onSiteCents: 1200, totalCents: 2000, payment: 'not_collected', rating: null, review: null, tip: null, tipAllowed: true, rebookingDismissed: false });
    expect(db.read.eq).toHaveBeenCalledWith('user_id', userId);
    expect(db.read.eq).toHaveBeenCalledWith('email', email);
    expect(db.update).not.toHaveBeenCalled();
  });

  it('approves an exact canceled travel-only receipt against the released slot, never billing during approval', async () => {
    for (const [key, value] of Object.entries({
      CALMER_ORDINARY_VISIT_PAYMENT_APPROVAL_ENABLED: 'true', OFFLINE_ASSEMBLY_PROOF: 'false',
      CALMER_OPERATIONAL_VISIT_TRAVEL_CANCELLATION_ENABLED: 'true', CALMER_OPERATIONAL_VISIT_CHANGE_ENABLED: 'true',
      CALMER_OPERATIONAL_TRAVEL_CANCEL_CHECKOUT_ENABLED: 'true', STRIPE_INVOICE_PROVIDER: 'disabled',
    })) vi.stubEnv(key, value);
    const row = fixture(false, true);
    enableTotalReview(row);
    const travel = planOperationalTravelCancellation(row, { origin, ownerId, customerId: userId, reference: id, verifiedEmail: email },
      { action: 'cancel_while_traveling', revision: 4, travelMinutes: 7, travelCents: 700, confirmExactTravelAmount: true },
      base + 7 * 60_000);
    if (!travel) throw new Error('Could not build a fictional travel cancellation');
    const db = mockDb({ ...row, intake_context: travel.next, visit_scheduled_start: null,
      visit_scheduled_end: null } as unknown as ReceiptRow);
    expect(await (await get()).json()).toMatchObject({ outcome: 'review_visit_total', travelCancellation: true,
      revision: 5, travelMinutes: 7, travelCents: 700, onSiteMinutes: 0, onSiteCents: 0, totalCents: 700 });
    expect((await post({ action: 'approve_visit_total', revision: 5, totalCents: 800 })).status).toBe(409);
    expect(db.update).not.toHaveBeenCalled();
    const approved = await post({ action: 'approve_visit_total', revision: 5, totalCents: 700 });
    expect(approved.status).toBe(201);
    expect(await approved.json()).toMatchObject({ approval: 'approved', charge: 'disabled' });
    expect(db.write.is).toHaveBeenCalledWith('visit_scheduled_start', null);
    expect(db.write.is).toHaveBeenCalledWith('visit_scheduled_end', null);
    expect(db.saved().visit_scheduled_start).toBeNull();
    expect(db.saved().visit_scheduled_end).toBeNull();
    expect(mocks.confirmIntent).not.toHaveBeenCalled();
  });

  it('records approval only for the exact saved final total of a separately eligible visit', async () => {
    vi.stubEnv('CALMER_ORDINARY_VISIT_PAYMENT_APPROVAL_ENABLED', 'true');
    vi.stubEnv('OFFLINE_ASSEMBLY_PROOF', 'false');
    const row = fixture();
    enableTotalReview(row);
    const db = mockDb(row);
    const choice = { action: 'approve_visit_total', revision: 7, totalCents: 2000 };
    expect(await (await get()).json()).toEqual({
      outcome: 'review_visit_total', revision: 7, currency: 'usd', travelMinutes: 8, onSiteMinutes: 12,
      travelCents: 800, onSiteCents: 1200, totalCents: 2000, approval: 'required', charge: 'disabled',
    });
    expect((await post({ ...choice, revision: 6 })).status).toBe(409);
    expect((await post({ ...choice, totalCents: 1000 })).status).toBe(409);
    expect((await post({ ...choice, userId })).status).toBe(400);
    expect(db.update).not.toHaveBeenCalled();
    const response = await post(choice);
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ totalCents: 2000, approval: 'approved', charge: 'disabled' });
    expect(db.saved().intake_context[ordinaryVisitPaymentApprovalKey]).toMatchObject({
      kind: 'ordinary_exact_total_approval_v1', basis: { visitId: id, userId, bookingId, agreementId,
        approvalRevision: 2, endedAtMs: base + 20 * 60_000, travelCents: 800, onSiteCents: 1200, totalCents: 2000 },
    });
    expect((await post(choice)).status).toBe(200);
    expect(db.update).toHaveBeenCalledTimes(1);
    expect(mocks.ordinaryPayment).not.toHaveBeenCalled();
    expect(mocks.previewPayment).not.toHaveBeenCalled();
  });

  it('checks only the booked card on a separate action after exact approval, with no writes', async () => {
    vi.stubEnv('OFFLINE_ASSEMBLY_PROOF', 'false');
    vi.stubEnv('CALMER_ORDINARY_VISIT_PAYMENT_APPROVAL_ENABLED', 'true');
    vi.stubEnv('CALMER_ORDINARY_CHECKOUT_CARD_PREFLIGHT_ENABLED', 'false');
    mocks.cardEnabled.mockReturnValue(true);
    const row = fixture();
    const choice = { action: 'check_visit_payment_card', revision: 7, totalCents: 2000 };
    enableTotalReview(row);
    const card = { mode: 'live', stripeAccountId: 'acct_A', stripeCustomerId: 'cus_A', paymentMethodId: 'pm_A' };
    const record = bindOrdinaryBookedLiveCard(row.intake_context[visitTotalReviewTermsKey], card);
    row.intake_context[ordinaryBookedLiveCardKey] = record;
    const db = mockDb(row);
    expect((await post(choice)).status).toBe(404);
    expect(mocks.from).not.toHaveBeenCalled();
    vi.stubEnv('CALMER_ORDINARY_CHECKOUT_CARD_PREFLIGHT_ENABLED', 'true');
    expect((await get()).status).toBe(200);
    expect((await post(choice)).status).toBe(409);
    expect((await post({ ...choice, action: 'approve_visit_total' })).status).toBe(201);
    db.update.mockClear();
    expect((await post({ ...choice, totalCents: 2100 })).status).toBe(409);
    expect((await post({ ...choice, revision: 6 })).status).toBe(409);
    expect((await post({ ...choice, paymentMethodId: 'pm_B' })).status).toBe(400);
    db.saved().intake_context[ordinaryBookedLiveCardKey] = null;
    expect((await post(choice)).status).toBe(428);
    expect(mocks.checkCard).not.toHaveBeenCalled();
    db.saved().intake_context[ordinaryBookedLiveCardKey] = record;
    mocks.checkCard.mockResolvedValueOnce(false).mockResolvedValue(true);
    expect((await post(choice)).status).toBe(428);
    const ready = await post(choice);
    expect(ready.status).toBe(200);
    expect(await ready.json()).toEqual({ outcome: 'visit_payment_card_ready', revision: 7, totalCents: 2000, charge: 'disabled' });
    expect(mocks.checkCard).toHaveBeenLastCalledWith(userId, origin, card);
    const saved = db.saved();
    db.read.maybeSingle.mockResolvedValueOnce({ data: saved })
      .mockResolvedValueOnce({ data: { ...saved, updated_at: stamp(33) } });
    expect((await post(choice)).status).toBe(409);
    expect(db.update).not.toHaveBeenCalled();
  });

  it('stages exactly one private attempt after a fresh card check, without initiating payment', async () => {
    for (const [key, value] of Object.entries({
      OFFLINE_ASSEMBLY_PROOF: 'false', CALMER_ORDINARY_VISIT_PAYMENT_APPROVAL_ENABLED: 'true',
      CALMER_ORDINARY_CHECKOUT_CARD_PREFLIGHT_ENABLED: 'true', CALMER_ORDINARY_PAYMENT_STAGE_ENABLED: 'false',
    })) vi.stubEnv(key, value);
    mocks.cardEnabled.mockReturnValue(true);
    const row = fixture();
    enableTotalReview(row);
    const card = { mode: 'live', stripeAccountId: 'acct_A', stripeCustomerId: 'cus_A', paymentMethodId: 'pm_A' };
    row.intake_context[ordinaryBookedLiveCardKey] = bindOrdinaryBookedLiveCard(row.intake_context[visitTotalReviewTermsKey], card);
    const db = mockDb(row);
    const choice = { action: 'stage_visit_payment', revision: 7, totalCents: 2000 };
    expect((await post(choice)).status).toBe(404);
    expect(mocks.from).not.toHaveBeenCalled();
    vi.stubEnv('CALMER_ORDINARY_PAYMENT_STAGE_ENABLED', 'true');
    expect((await post(choice)).status).toBe(409);
    expect(mocks.checkCard).not.toHaveBeenCalled();
    expect((await post({ ...choice, action: 'approve_visit_total' })).status).toBe(201);
    const ready = db.saved();
    db.update.mockClear();
    expect((await post({ ...choice, totalCents: 2001 })).status).toBe(409);
    mocks.checkCard.mockResolvedValueOnce(false).mockResolvedValue(true);
    expect((await post(choice)).status).toBe(428);
    expect(db.update).not.toHaveBeenCalled();
    const first = await post(choice);
    expect(first.status).toBe(201);
    expect(await first.json()).toEqual({ outcome: 'visit_payment_staged', revision: 7, totalCents: 2000, charge: 'disabled' });
    const stored = db.saved().intake_context[ordinaryPaymentStageKey];
    expect(stored).toMatchObject({ kind: 'ordinary_visit_payment_stage_v1', card, approvedAt: stamp(32), stagedAt: stamp(32),
      basis: { visitId: id, userId, bookingId, agreementId, totalCents: 2000, currency: 'usd' } });
    expect(db.write.eq).toHaveBeenCalledWith('intake_context', JSON.stringify(ready.intake_context));
    vi.setSystemTime(base + 33 * 60_000);
    expect((await post(choice)).status).toBe(200);
    expect(db.saved().intake_context[ordinaryPaymentStageKey]).toEqual(stored);
    expect(db.update).toHaveBeenCalledTimes(1);
    const prepare = { ...choice, action: 'prepare_visit_stripe_payment' };
    expect((await post(prepare)).status).toBe(404);
    mocks.intentEnabled.mockReturnValue(true);
    expect(await (await get()).json()).toMatchObject({ preparation: 'preparation_pending', charge: 'disabled' });
    const attempt = { intentId: 'pi_A', stageDigest: createHash('sha256').update(JSON.stringify(stored)).digest('hex') };
    mocks.prepareIntent.mockResolvedValueOnce({ ...attempt, alreadyLinked: false }).mockResolvedValue({ ...attempt, alreadyLinked: true });
    const prepared = await post(prepare);
    expect(prepared.status).toBe(201);
    expect(await prepared.json()).toEqual({ outcome: 'visit_stripe_payment_prepared', revision: 7, totalCents: 2000, charge: 'disabled' });
    expect(mocks.prepareIntent).toHaveBeenCalledWith(origin, stored, expect.any(Object));
    expect(db.saved().intake_context[ordinaryUnconfirmedStripeKey]).toEqual(attempt);
    const receipt = await (await get()).json();
    expect(receipt).toMatchObject({ preparation: 'prepared', charge: 'disabled' });
    expect(JSON.stringify(receipt)).not.toMatch(/pi_A|cus_A|pm_A|stageDigest/);
    expect(mocks.prepareIntent).toHaveBeenCalledTimes(1);
    expect((await post(prepare)).status).toBe(200);
    expect(db.update).toHaveBeenCalledTimes(2);
    const authorization = { ...choice, action: 'authorize_prepared_visit_payment', authorizeExactCharge: true };
    expect((await post(authorization)).status).toBe(404);
    vi.stubEnv('CALMER_ORDINARY_FINAL_PAYMENT_AUTHORIZATION_ENABLED', 'true');
    expect((await post({ ...authorization, authorizeExactCharge: false })).status).toBe(400);
    expect((await post({ ...authorization, totalCents: 2001 })).status).toBe(409);
    expect((await post({ ...authorization, intentId: 'pi_B' })).status).toBe(400);
    expect(db.saved().intake_context).not.toHaveProperty(ordinaryFinalPaymentAuthorizationKey);
    const calls = [mocks.checkCard.mock.calls.length, mocks.prepareIntent.mock.calls.length];
    const authorized = await post(authorization);
    expect(authorized.status).toBe(201);
    expect(await authorized.json()).toEqual({ outcome: 'visit_payment_authorization_saved', revision: 7, totalCents: 2000, charge: 'disabled' });
    const authorizationRecord = db.saved().intake_context[ordinaryFinalPaymentAuthorizationKey];
    expect(authorizationRecord).toMatchObject({ ...attempt, totalCents: 2000, authorizedAt: stamp(33) });
    const writeCount = db.update.mock.calls.length;
    expect((await post(authorization)).status).toBe(200);
    expect(db.update).toHaveBeenCalledTimes(writeCount);
    expect([mocks.checkCard.mock.calls.length, mocks.prepareIntent.mock.calls.length]).toEqual(calls);

    const confirm = { ...choice, action: 'confirm_authorized_visit_payment' };
    const read = { ...choice, action: 'read_authorized_visit_payment' };
    const dispatchKey = 'operationalOrdinaryStripeConfirmationDispatch';
    expect((await post(confirm)).status).toBe(404);
    mocks.confirmEnabled.mockReturnValue(true);
    expect((await post(confirm, 'https://elsewhere.example')).status).toBe(404);
    expect((await post({ ...confirm, totalCents: 2001 })).status).toBe(409);
    mocks.auth.mockResolvedValueOnce({ user: { id: bookingId, email, email_confirmed_at: stamp(-10) } });
    expect((await post(confirm)).status).toBe(404);
    expect(mocks.confirmIntent).not.toHaveBeenCalled();
    expect(mocks.readConfirmation).not.toHaveBeenCalled();
    mocks.readConfirmation.mockResolvedValueOnce({ outcome: 'not_confirmed' });
    expect(await (await post(read)).json()).toEqual({ outcome: 'not_confirmed', revision: 7, totalCents: 2000 });
    expect(db.update).toHaveBeenCalledTimes(writeCount);

    const bank = { ...choice, action: 'start_visit_bank_verification' };
    expect((await post(bank)).status).toBe(404);
    mocks.customerPayEnabled.mockReturnValue(true);
    expect(await (await get()).json()).toMatchObject({ checkout: 'ready_to_pay' });
    expect((await post(bank)).status).toBe(404);
    expect(mocks.handoff).not.toHaveBeenCalled();

    const authorizedRow = db.saved();
    const lostClaim = mockDb(authorizedRow, true);
    const providerMutation = vi.fn();
    mocks.confirmIntent.mockImplementation(async (_row, _owner, _origin, _consent, canSubmit) => {
      if (!await canSubmit()) return { outcome: 'unverified' };
      providerMutation();
      expect(await canSubmit()).toBe(false);
      return { outcome: 'issuer_verification_required' };
    });
    expect(await (await post(confirm)).json()).toMatchObject({ outcome: 'unverified' });
    expect(lostClaim.saved().intake_context).not.toHaveProperty(dispatchKey);
    expect(providerMutation).not.toHaveBeenCalled();

    const confirmationDb = mockDb(authorizedRow);
    mocks.checkCard.mockResolvedValueOnce(false);
    expect(await (await post(confirm)).json()).toMatchObject({ outcome: 'unverified' });
    expect(confirmationDb.update).not.toHaveBeenCalled();
    expect(providerMutation).not.toHaveBeenCalled();
    const verification = await post(confirm);
    expect(verification.headers.get('cache-control')).toBe('private, no-store');
    expect(await verification.json()).toEqual({ outcome: 'issuer_verification_required', revision: 7, totalCents: 2000 });
    expect(confirmationDb.saved().intake_context[dispatchKey]).toMatchObject({ ...attempt, startedAt: stamp(33) });
    expect(confirmationDb.update).toHaveBeenCalledTimes(1);
    expect(providerMutation).toHaveBeenCalledTimes(1);
    mocks.readConfirmation.mockResolvedValue({ outcome: 'processing' });
    expect(await (await post(confirm)).json()).toMatchObject({ outcome: 'processing' });
    expect(await (await post(read)).json()).toMatchObject({ outcome: 'processing' });
    expect(providerMutation).toHaveBeenCalledTimes(1);
    expect(confirmationDb.update).toHaveBeenCalledTimes(1);
    expect(await (await get()).json()).toMatchObject({ checkout: 'check_payment' });
    const handoff = { outcome: 'verify_with_bank', revision: 7, totalCents: 2000, account: 'acct_A',
      publishableKey: 'pk_live_Fictional', clientSecret: 'pi_A_secret_Fictional' };
    mocks.handoff.mockResolvedValue(handoff);
    const issuer = await post(bank);
    expect(issuer.headers.get('cache-control')).toBe('private, no-store');
    expect(await issuer.json()).toEqual(handoff);
    expect(JSON.stringify(await (await get()).json())).not.toContain(handoff.clientSecret);
    expect(confirmationDb.update).toHaveBeenCalledTimes(1);
    mocks.paidWitnessEnabled.mockReturnValue(true);
    mocks.readConfirmation.mockResolvedValue({ outcome: 'paid' });
    const witness = { kind: 'ordinary_live_paid_witness_v1', ...attempt, stripeAccountId: 'acct_A',
      chargeId: 'ch_A', totalCents: 2000, currency: 'usd', authorizedAt: stamp(33), verifiedAt: stamp(33) };
    expect(await (await post(read)).json()).toMatchObject({ outcome: 'unverified' });
    mocks.readPaidWitness.mockResolvedValueOnce({ ...witness, stripeAccountId: 'acct_B' });
    expect(await (await post(read)).json()).toMatchObject({ outcome: 'unverified' });
    expect(confirmationDb.update).toHaveBeenCalledTimes(1);
    mocks.readPaidWitness.mockResolvedValue(witness);
    const paid = await (await post(read)).json();
    expect(paid).toEqual({ outcome: 'paid', revision: 7, totalCents: 2000 });
    expect(confirmationDb.saved().intake_context[ordinaryPaidWitnessKey]).toEqual(witness);
    expect(await (await post(read)).json()).toEqual(paid);
    expect(confirmationDb.update).toHaveBeenCalledTimes(2);
    mocks.readPaidWitness.mockResolvedValueOnce(null);
    expect(await (await post(read)).json()).toMatchObject({ outcome: 'unverified' });
    expect(providerMutation).toHaveBeenCalledTimes(1);

    vi.stubEnv('CALMER_ORDINARY_PAID_FOLLOWUP_ENABLED', 'true');
    expect(await (await post(read)).json()).toMatchObject({ outcome: 'paid', followupReady: true });
    const view = await (await get()).json();
    expect(view).toMatchObject({ outcome: 'completed', payment: 'verified_at_checkout', revision: 0, totalCents: 2000, tip: null });
    expect(JSON.stringify(view)).not.toMatch(/pi_A|ch_A|acct_A|stageDigest/);
    expect((await post({ action: 'rating', revision: 7, rating: 'happy' })).status).toBe(409);
    expect(await (await post({ action: 'rating', revision: 0, rating: 'happy' })).json())
      .toMatchObject({ payment: 'verified_at_checkout', rating: 'happy', revision: 1 });
    expect(await (await post({ action: 'tip', revision: 1, percent: 7 })).json())
      .toMatchObject({ payment: 'verified_at_checkout', tip: { percent: 7, cents: 84 }, revision: 2 });
    const selectedTipRow = structuredClone(confirmationDb.saved());
    expect(await (await post({ action: 'withdraw_tip', revision: 2 })).json())
      .toMatchObject({ payment: 'verified_at_checkout', tip: { percent: 0, cents: 0 }, revision: 3 });
    expect(confirmationDb.saved().intake_context).toMatchObject({ workflow: { revision: 7 }, [ordinaryPaidWitnessKey]: witness });

    const tipDb = mockDb(selectedTipRow);
    const exactTip = { percent: 7, tipCents: 84, paymentRevision: 7 };
    const authorizeTip = { ...exactTip, action: 'authorize_ordinary_paid_tip', authorizeExactTip: true };
    const prepareTip = { ...exactTip, action: 'prepare_ordinary_paid_tip' };
    const payTip = { ...exactTip, action: 'execute_ordinary_paid_tip', confirmExactTip: true };
    const readTip = { ...exactTip, action: 'read_ordinary_paid_tip' };
    expect((await post(authorizeTip)).status).toBe(404);
    vi.stubEnv('CALMER_ORDINARY_PAID_TIP_ENABLED', 'true');
    mockPaidTip.prepareEnabled.mockReturnValue(true);
    mockPaidTip.executeEnabled.mockReturnValue(true);
    expect((await post({ ...authorizeTip, tipCents: 85 })).status).toBe(409);
    expect((await post(payTip)).status).toBe(409);
    expect(await (await post(authorizeTip)).json()).toMatchObject({ ordinaryTip: { state: 'authorized', canPrepare: true } });
    expect(mockPaidTip.prepare).not.toHaveBeenCalled();
    let linked: { intentId: string; operationKey: string };
    mockPaidTip.prepare.mockImplementationOnce(async (current, owner, _origin, commit) => {
      const plan = planOrdinaryPaidTipPreparation(current, owner, Date.now());
      if (plan?.state !== 'new') throw Error('Expected an exact tip claim');
      expect(await commit(plan.next)).not.toBeNull();
      linked = { intentId: 'pi_SeparateTip', operationKey: plan.claim.operationKey };
      return null; // Lost result after the one saved dispatch.
    });
    expect((await post(prepareTip)).status).toBe(409);
    expect(await (await get()).json()).toMatchObject({ ordinaryTip: { state: 'preparation_claimed', canRecover: true } });
    mockPaidTip.recover.mockImplementationOnce(async () => linked);
    expect(await (await post(prepareTip)).json()).toMatchObject({ ordinaryTip: { state: 'prepared', canPay: true } });
    expect(mockPaidTip.prepare).toHaveBeenCalledOnce();
    expect((await post({ action: 'withdraw_tip', revision: 2 })).status).toBe(409);
    mockPaidTip.execute.mockImplementationOnce(async (current, _owner, _origin, _link, _confirm, commit) => {
      expect(await commit({ ...current.intake_context, [ordinaryPaidTipExecutionDispatchKey]: { started: true } })).not.toBeNull();
      return null;
    });
    expect(await (await post(payTip)).json()).toMatchObject({ ordinaryTip: { state: 'settlement_pending', canCheck: true } });
    const bankTip = { ...exactTip, action: 'start_ordinary_paid_tip_bank_verification', confirmExactTip: true };
    expect((await post(bankTip)).status).toBe(404);
    mockPaidTip.issuerEnabled.mockReturnValue(true);
    const tipChallenge = { outcome: 'verify_tip_with_bank', revision: 7, totalCents: 2000, tipCents: 84,
      account: 'acct_A', publishableKey: 'pk_live_Fictional', clientSecret: 'pi_SeparateTip_secret_Fictional' };
    mockPaidTip.issuerHandoff.mockResolvedValue(tipChallenge);
    expect((await post({ ...bankTip, tipCents: 85 })).status).toBe(409);
    const privateTipChallenge = await post(bankTip);
    expect(privateTipChallenge.headers.get('cache-control')).toBe('private, no-store');
    expect(await privateTipChallenge.json()).toEqual(tipChallenge);
    expect(JSON.stringify(await (await get()).json())).not.toContain(tipChallenge.clientSecret);
    mockPaidTip.readSettled.mockResolvedValue({ status: 'paid', tipCents: 84 });
    const tipPaid = await (await post(readTip)).json();
    expect(tipPaid).toMatchObject({ ordinaryTip: { state: 'paid', tipCents: 84 }, payment: 'verified_at_checkout' });
    expect(JSON.stringify(tipPaid)).not.toMatch(/pi_SeparateTip|operationKey|dispatch/i);
    expect(await (await post(payTip)).json()).toEqual(tipPaid);
    expect(mockPaidTip.execute).toHaveBeenCalledOnce();
    expect((await post(bankTip)).status).toBe(409);
    expect(tipDb.saved().intake_context).toMatchObject({ workflow: { revision: 7 }, [ordinaryPaidWitnessKey]: witness });

    const brokenContext = { ...confirmationDb.saved().intake_context, [dispatchKey]: null };
    mockDb({ ...confirmationDb.saved(), intake_context: brokenContext });
    expect((await post(confirm)).status).toBe(409);
    mockDb(authorizedRow);

    const recover = { ...choice, action: 'recover_visit_stripe_payment' };
    expect((await post(recover)).status).toBe(404);
    mocks.recoveryEnabled.mockReturnValue(true);
    const heldVisit = mockDb({ ...authorizedRow, intake_context: { ...authorizedRow.intake_context,
      [ordinaryLiveBookingHoldAttemptKey]: { intentId: null } } });
    expect(await (await get()).json()).toMatchObject({ preparation: 'needs_attention' });
    const mutations = mocks.confirmIntent.mock.calls.length;
    expect((await post(prepare)).status).toBe(409);
    expect((await post(confirm)).status).toBe(409);
    expect(mocks.confirmIntent).toHaveBeenCalledTimes(mutations);
    expect(heldVisit.update).not.toHaveBeenCalled();
    const lostContext = { ...db.saved().intake_context };
    delete lostContext[ordinaryUnconfirmedStripeKey];
    delete lostContext[ordinaryFinalPaymentAuthorizationKey];
    const lost = mockDb({ ...db.saved(), intake_context: lostContext });
    mocks.prepareIntent.mockClear();
    mocks.recoverIntent.mockResolvedValueOnce(null).mockResolvedValue({ ...attempt, alreadyLinked: false });
    expect((await post(recover)).status).toBe(503);
    expect(lost.update).not.toHaveBeenCalled();
    expect((await post(recover)).status).toBe(201);
    expect(lost.saved().intake_context[ordinaryUnconfirmedStripeKey]).toEqual(attempt);
    expect(mocks.prepareIntent).not.toHaveBeenCalled();
    const unstaged = mockDb(ready);
    expect((await post(prepare)).status).toBe(409);
    expect((await post(authorization)).status).toBe(409);
    expect(unstaged.update).not.toHaveBeenCalled();
    const bad = mockDb({ ...ready, intake_context: { ...ready.intake_context, [ordinaryPaymentStageKey]: { ...stored as object, card: { ...card, paymentMethodId: 'pm_B' } } } });
    expect((await post(choice)).status).toBe(409);
    expect(bad.update).not.toHaveBeenCalled();
    expect(await (await get()).json()).toMatchObject({ preparation: 'needs_attention', charge: 'disabled' });
    const raced = mockDb(ready, true);
    expect((await post(choice)).status).toBe(409);
    expect(raced.saved().intake_context).not.toHaveProperty(ordinaryPaymentStageKey);
    expect(mocks.ordinaryPayment).not.toHaveBeenCalled();
    expect(mocks.previewPayment).not.toHaveBeenCalled();
  });

  it('never upgrades no-charge bookings, excludes no-answer visits, and keeps default-off and race guards', async () => {
    vi.stubEnv('OFFLINE_ASSEMBLY_PROOF', 'false');
    vi.stubEnv('CALMER_ORDINARY_VISIT_PAYMENT_APPROVAL_ENABLED', 'false');
    const body = { action: 'approve_visit_total', revision: 7, totalCents: 2000 };
    expect((await post(body)).status).toBe(404);
    expect(mocks.from).not.toHaveBeenCalled();
    vi.stubEnv('CALMER_ORDINARY_VISIT_PAYMENT_APPROVAL_ENABLED', 'true');
    const ordinary = mockDb(fixture());
    expect((await post(body)).status).toBe(409);
    expect(ordinary.update).not.toHaveBeenCalled();
    const noAnswer = fixture(true);
    enableTotalReview(noAnswer);
    const unavailableVisit = mockDb(noAnswer);
    expect((await get()).status).toBe(404);
    expect((await post(body)).status).toBe(409);
    expect(unavailableVisit.update).not.toHaveBeenCalled();
    const eligible = fixture();
    enableTotalReview(eligible);
    const changedVisit = mockDb(eligible, true);
    expect((await post(body)).status).toBe(409);
    expect(changedVisit.saved().intake_context[ordinaryVisitPaymentApprovalKey]).toBeUndefined();
  });

  it('withdraws an uncollected tip without changing the original visit, total or rebooking decision', async () => {
    const db = mockDb(fixture());
    expect((await post({ action: 'withdraw_tip', revision: 7 })).status).toBe(409);
    expect((await post({ action: 'tip', revision: 7, percent: 15 })).status).toBe(201);
    expect((await post({ action: 'dismiss_rebooking', revision: 8 })).status).toBe(201);
    const before = db.saved().intake_context;
    expect((await post({ action: 'withdraw_tip', revision: 8 })).status).toBe(409);
    const withdrawal = await post({ action: 'withdraw_tip', revision: 9 });
    expect(withdrawal.status).toBe(201);
    expect(await withdrawal.json()).toMatchObject({
      revision: 10, payment: 'not_collected', totalCents: 2000, tip: { percent: 0, cents: 0 }, rebookingDismissed: true,
    });
    expect(db.saved().intake_context).toEqual({
      ...before,
      workflow: { ...before.workflow as object, revision: 10 },
      operationalVisitTip: { percent: 0, cents: 0, selectedAt: expect.any(String) },
    });
    expect((await post({ action: 'withdraw_tip', revision: 10 })).status).toBe(200);
    expect(db.update).toHaveBeenCalledTimes(3);
    expect(mocks.ordinaryPayment).not.toHaveBeenCalled();
    expect(mocks.previewPayment).not.toHaveBeenCalled();

    const noAnswer = mockDb(fixture(true));
    expect((await post({ action: 'withdraw_tip', revision: 6 })).status).toBe(409);
    expect(noAnswer.update).not.toHaveBeenCalled();
  });

  it('derives the operator wrap-up from the same closed evidence without exposing feedback or payment data', () => {
    const row = fixture();
    expect(projectOwnerOperationalCheckout(row, ownerId, Date.now())).toEqual({
      outcome: 'completed', travelMinutes: 8, onSiteMinutes: 12, travelCents: 800, onSiteCents: 1200, totalCents: 2000,
    });
    expect(projectOwnerOperationalCheckout(fixture(true), ownerId, Date.now())).toEqual({ outcome: 'no_answer' });
    expect(projectOwnerOperationalCheckout(row, userId, Date.now())).toBeNull();
    expect(projectOwnerOperationalCheckout({ ...row, intake_context: { ...row.intake_context,
      operationalOrdinaryCardTestEligible: true } }, ownerId, Date.now())).toBeNull();
    expect(projectOwnerOperationalCheckout({ ...row, intake_context: { ...row.intake_context,
      workflow: { state: 'completed', revision: 7, events: [], endedAt: stamp(15) },
    } }, ownerId, Date.now())).toBeNull();
  });

  it('projects existing ordinary test settlement evidence without changing the no-charge receipt', async () => {
    const db = mockDb(fixture());
    expect((await (await get()).json()).ordinaryTestPaymentStatus).toBeUndefined();
    expect(mocks.ordinaryPayment).not.toHaveBeenCalled();
    vi.stubEnv('CALMER_ORDINARY_TEST_SETTLEMENT_READ_ENABLED', 'true');
    mocks.ordinaryPayment.mockResolvedValueOnce('verified').mockResolvedValueOnce('needs_review');
    const verified = await (await get()).json();
    expect(verified).toMatchObject({ ordinaryTestPaymentStatus: 'verified', payment: 'not_collected', totalCents: 2000 });
    expect(mocks.ordinaryPayment).toHaveBeenLastCalledWith(expect.objectContaining({
      visitId: id, userId, bookingId, agreementId, currency: 'usd', travelCents: 800, onSiteCents: 1200, totalCents: 2000,
    }));
    expect(await (await get()).json()).toMatchObject({ ordinaryTestPaymentStatus: 'needs_review', payment: 'not_collected' });
    expect(db.update).not.toHaveBeenCalled();
  });

  it('saves rating and a work-only tip selection separately; never takes an amount from the browser', async () => {
    const db = mockDb(fixture());
    expect((await post({ action: 'rating', revision: 7, rating: 'okay' })).status).toBe(201);
    expect((await post({ action: 'tip', revision: 7, percent: 25 })).status).toBe(409);
    expect((await post({ action: 'tip', revision: 8, percent: 25, cents: 1 })).status).toBe(400);
    const tip = await post({ action: 'tip', revision: 8, percent: 25 });
    expect(tip.status).toBe(201);
    expect(await tip.json()).toMatchObject({ revision: 9, rating: 'okay', tip: { percent: 25, cents: 300 }, payment: 'not_collected' });
    expect((await post({ action: 'tip', revision: 9, percent: 25 })).status).toBe(200);
    expect(db.update).toHaveBeenCalledTimes(2);
    expect(db.write.eq).toHaveBeenCalledWith('updated_at', stamp(31));
    expect(db.write.eq).toHaveBeenCalledWith('intake_context', expect.any(String));
  });

  it('reads an older saved 20% choice but rejects it for a new submission', async () => {
    const row = fixture();
    row.intake_context.operationalVisitTip = { percent: 20, cents: 240, selectedAt: stamp(31) };
    const db = mockDb(row);
    expect(await (await get()).json()).toMatchObject({ tip: { percent: 20, cents: 240 }, payment: 'not_collected' });
    expect((await post({ action: 'tip', revision: 7, percent: 20 })).status).toBe(400);
    expect(db.update).not.toHaveBeenCalled();
  });

  it('saves a private comment by default through the owned receipt, with anonymous or chosen-name publication consent explicit', async () => {
    mockDb(fixture());
    const review = { permission: 'private', comment: 'Very helpful' };
    expect((await post({ action: 'review', revision: 7, review })).status).toBe(409);
    expect((await post({ action: 'rating', revision: 7, rating: 'happy' })).status).toBe(201);
    expect((await post({ action: 'review', revision: 8, review: { ...review, displayName: 'Customer' } })).status).toBe(400);
    expect((await post({ action: 'review', revision: 8, review: { ...review, permission: 'named' } })).status).toBe(400);
    expect((await post({ action: 'review', revision: 8, review })).status).toBe(201);
    expect(await (await get()).json()).toMatchObject({ review, revision: 9 });
    expect((await post({ action: 'review', revision: 9, review })).status).toBe(200);
  });

  it('lets the customer withdraw named sharing while keeping the private comment and clearing the public name', async () => {
    const db = mockDb(fixture());
    const review = { permission: 'named', comment: 'Very helpful', displayName: 'Jamie' };
    expect((await post({ action: 'rating', revision: 7, rating: 'happy' })).status).toBe(201);
    expect((await post({ action: 'review', revision: 8, review })).status).toBe(201);
    expect((await post({ action: 'withdraw_review_permission', revision: 8 })).status).toBe(409);
    expect((await post({ action: 'withdraw_review_permission', revision: 9 })).status).toBe(201);
    expect(await (await get()).json()).toMatchObject({ review: { permission: 'private', comment: review.comment }, revision: 10 });
    expect(JSON.stringify(db.update.mock.lastCall)).not.toContain('Jamie');
    expect((await post({ action: 'withdraw_review_permission', revision: 10 })).status).toBe(200);
    expect(db.update).toHaveBeenCalledTimes(3);
  });

  it('remembers not now on the same completed receipt without blocking feedback', async () => {
    const db = mockDb(fixture());
    const dismiss = (revision: number) => post({ action: 'dismiss_rebooking', revision });
    expect((await dismiss(7)).status).toBe(409);
    expect((await post({ action: 'tip', revision: 7, percent: 0 })).status).toBe(201);
    expect((await dismiss(7)).status).toBe(409);
    const saved = await dismiss(8);
    expect(saved.status).toBe(201);
    expect(await saved.json()).toMatchObject({ rebookingDismissed: true, revision: 9, tip: { percent: 0, cents: 0 }, payment: 'not_collected' });
    expect(await (await get()).json()).toMatchObject({ rebookingDismissed: true, revision: 9 });
    expect((await dismiss(9)).status).toBe(200);
    expect(db.update).toHaveBeenCalledTimes(2);
    expect((await post({ action: 'rating', revision: 9, rating: 'happy' })).status).toBe(201);
    expect(await (await get()).json()).toMatchObject({ rebookingDismissed: true, revision: 10, rating: 'happy' });
  });

  const localTestOrigin = 'http://127.0.0.1:3000';
  const testSession = 'cs_test_FictionalCheckout';
  const localTestUrl = url.replace(origin, localTestOrigin);

  function enableLocalClockReceipt() {
    for (const [key, value] of Object.entries({
      ENV_TARGET: 'local', VERCEL_ENV: 'preview', NEXT_PUBLIC_SITE_URL: localTestOrigin,
      NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321', VISIT_REQUEST_TEST_MODE: 'true',
      CALMER_OPERATIONAL_VISIT_CLOCK_ENABLED: 'true', CALMER_OPERATIONAL_VISIT_LIFECYCLE_SIMULATION_ENABLED: 'true',
      CALMER_OPERATIONAL_VISIT_CLOCK_NOTICE_SIMULATION_ENABLED: 'true',
      CALMER_LOCAL_TEST_CARD_EVIDENCE_VISIT_ID: id, CALMER_LOCAL_TEST_CARD_EVIDENCE_USER_ID: userId,
      OFFLINE_ASSEMBLY_PROOF: 'true', STRIPE_INVOICE_PROVIDER: 'disabled',
      TRANSACTIONAL_RESEND_PROVIDER: 'fake', SKIP_EMAILS: 'true',
    })) vi.stubEnv(key, value);
  }

  it('reads only the pinned fictional receipt and never allows receipt writes in this lane', async () => {
    enableLocalClockReceipt();
    const inbox = 'customer@example.invalid';
    const db = mockDb({ ...fixture(), email: inbox });
    const auth = { id: userId, email: inbox, email_confirmed_at: stamp(-10) };
    mocks.auth.mockResolvedValue({ user: auth });
    const getLocal = (target = localTestUrl, ref = id, site = 'same-origin') =>
      GET(new Request(target, { headers: { 'sec-fetch-site': site } }), { params: Promise.resolve({ reference: ref }) });
    expect((await getLocal(localTestUrl, bookingId)).status).toBe(404);
    expect((await getLocal(url)).status).toBe(404);
    expect((await getLocal(localTestUrl + '?extra=1')).status).toBe(404);
    expect((await getLocal(localTestUrl, id, 'cross-site')).status).toBe(404);
    for (const user of [{ ...auth, id: bookingId }, { ...auth, id: ownerId }, { ...auth, email_confirmed_at: undefined },
      { ...auth, email: 'customer@example.org' }, { ...auth, is_anonymous: true }]) {
      mocks.auth.mockResolvedValueOnce({ user });
      expect((await getLocal()).status).toBe(404);
    }
    expect(mocks.from).not.toHaveBeenCalled();
    const result = await getLocal();
    expect(result.headers.get('cache-control')).toBe('private, no-store');
    expect(result.headers.get('referrer-policy')).toBe('no-referrer');
    const receipt = await result.json();
    expect(receipt).toMatchObject({ outcome: 'completed', payment: 'not_collected', totalCents: 2000, tipAllowed: false });
    expect(receipt).not.toHaveProperty('testPaymentApproval');
    expect(db.read.eq).toHaveBeenCalledWith('id', id);
    expect(db.read.eq).toHaveBeenCalledWith('user_id', userId);
    expect(db.read.eq).toHaveBeenCalledWith('email', inbox);
    const post = await POST(new Request(localTestUrl, { method: 'POST',
      headers: { origin: localTestOrigin, 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'rating', revision: 7, rating: 'happy' }),
    }), params);
    expect(post.status).toBe(404);
    expect(db.update).not.toHaveBeenCalled();
  });

  it('pins the Stripe test receipt to its customer and stages only once before read-only recovery', async () => {
    const preview = enablePinnedHoldReceipt();

    const row = fixture();
    const claimTime = Date.parse(stamp(-20));
    const booking = { visitId: id, userId, proposalId: bookingId, quoteRevision: 2, startsAtMs: Date.parse(row.visit_scheduled_start),
      card: { mode: 'test', stripeAccountId: 'acct_Fake', stripeCustomerId: 'cus_Fake', paymentMethodId: 'pm_Fake' } };
    const consent = createOrdinaryBookingHoldConsent(booking, claimTime);
    const hold = planOrdinaryVisitBookingHold({ currentBooking: booking, savedConsent: consent, savedAttempt: undefined,
      providerHold: undefined, now: claimTime, bookingState: 'pending' });
    if (hold.outcome !== 'claim_authorization') throw new Error('Missing test hold claim');
    row.intake_context.operationalOrdinaryCardTestEligible = true;
    row.intake_context.operationalStripeTestHoldReceiptFixture = true;
    row.intake_context[ordinaryBookingHoldConsentKey] = consent;
    row.intake_context[ordinaryBookingHoldAttemptKey] = { ...hold.next, intentId: 'pi_Test', captureBeforeMs: Date.parse(stamp(120)) };
    const db = mockDb(row);
    mockHold.enabled.mockReturnValue(true);
    const identity = { user: { id: userId, email, email_confirmed_at: stamp(-10) } };
    mocks.auth.mockResolvedValue(identity);
    const request = (action = 'capture_test_booking_hold', override = {}) => POST(new Request(url.replace(origin, preview), {
      method: 'POST', headers: { origin: preview, 'content-type': 'application/json' },
      body: JSON.stringify({ action, revision: 7, totalCents: 2000,
        ...(action === 'capture_test_booking_hold' ? { confirmExactTestTotal: true } : {}), ...override }),
    }), params);
    const read = () => GET(new Request(url.replace(origin, preview)), params);
    const view = await (await read()).json();
    expect(view).toMatchObject({ totalCents: 2000, tipAllowed: false, testHoldCheckout: 'ready_to_confirm' });
    expect(JSON.stringify(view)).not.toMatch(/pi_Test|pm_Fake|cus_Fake|acct_Fake/);
    mocks.auth.mockResolvedValueOnce({ user: { ...identity.user, id: ownerId } });
    expect((await read()).status).toBe(404);
    expect((await GET(new Request(url.replace(origin, preview) + '?action=capture'), params)).status).toBe(404);
    expect((await request('check_test_booking_hold_capture')).status).toBe(200);
    expect(mockHold.check).not.toHaveBeenCalled();
    expect(mockHold.capture).not.toHaveBeenCalled();
    expect((await request('capture_test_booking_hold', { totalCents: 21 })).status).toBe(409);
    mocks.auth.mockResolvedValueOnce({ user: { ...identity.user, id: ownerId } });
    expect((await request()).status).toBe(404);
    mockHold.capture.mockImplementationOnce(async (input, checkout, dispatch) => {
      const record = stageOrdinaryTestHoldCapture({ ...input, checkout, now: Date.now() });
      expect(record).not.toBeNull();
      expect(await dispatch(null, record)).toBe(true);
      return null;
    });
    expect(await (await request()).json()).toMatchObject({ outcome: 'test_hold_capture_unverified', charge: 'disabled' });
    expect(db.update).toHaveBeenCalledOnce();
    expect(db.saved().intake_context[ordinaryTestHoldCaptureDispatchKey]).toMatchObject({ intentId: 'pi_Test' });
    expect(await (await read()).json()).toMatchObject({ testHoldCheckout: 'check_payment' });
    expect(mockHold.check).not.toHaveBeenCalled();

    mockHold.check.mockResolvedValue({ outcome: 'test_hold_capture_verified', totalCents: 2000, releasedRemainderCents: 3000 });
    expect(await (await request()).json()).toEqual({ outcome: 'test_hold_capture_verified', revision: 7, totalCents: 2000,
      releasedRemainderCents: 3000, charge: 'disabled' });
    expect(await (await request('check_test_booking_hold_capture')).json()).toMatchObject({ outcome: 'test_hold_capture_verified' });
    expect(mockHold.capture).toHaveBeenCalledOnce();
    expect(mockHold.check).toHaveBeenCalledTimes(2);
    expect(db.update).toHaveBeenCalledOnce();

    const tip = (override = {}) => request('save_test_hold_tip_choice', {
      percent: 7, tipCents: Math.round(view.onSiteCents * 0.07), confirmChoice: true, ...override,
    });
    expect((await tip()).status).toBe(404);
    vi.stubEnv('CALMER_ORDINARY_STRIPE_TEST_BOOKING_HOLD_TIP_ENABLED', 'true');
    expect(await (await request('check_test_booking_hold_capture')).json()).toMatchObject({ optionalTip: { saved: null } });
    expect((await tip({ tipCents: Math.round(view.totalCents * 0.07) })).status).toBe(409);
    mockHold.check.mockResolvedValueOnce(null);
    expect((await tip()).status).toBe(409);
    const recorded = await (await tip()).json();
    expect(recorded).toMatchObject({ outcome: 'test_hold_tip_choice_saved', charge: 'disabled',
      tipChoice: { percent: 7, cents: Math.round(view.onSiteCents * 0.07) } });
    expect(await (await tip()).json()).toEqual(recorded);
    expect((await tip({ percent: 0, tipCents: 0 })).status).toBe(409);
    expect(await (await request('check_test_booking_hold_capture')).json()).toMatchObject({ optionalTip: { saved: recorded.tipChoice } });
    expect(mockHold.capture).toHaveBeenCalledOnce();
    expect(db.update).toHaveBeenCalledTimes(2);

    const prepareTip = (tipCents = recorded.tipChoice.cents) => request('prepare_test_hold_tip_payment',
      { percent: 7, tipCents, confirmPreparation: true });
    expect((await prepareTip()).status).toBe(404);
    mockHold.tipPaymentEnabled.mockReturnValue(true);
    expect(await (await request('check_test_booking_hold_capture')).json())
      .toMatchObject({ optionalTip: { saved: recorded.tipChoice, preparation: 'prepare' } });
    expect((await prepareTip(recorded.tipChoice.cents + 1)).status).toBe(409);
    expect(await (await request('check_test_hold_tip_payment')).json()).toMatchObject({ outcome: 'test_hold_tip_not_prepared' });
    expect(mockHold.prepareTip).not.toHaveBeenCalled();
    mockHold.prepareTip.mockImplementationOnce(async (_input, _checkout, _proof, selected, persist) => {
      expect(await persist({ ...selected, kind: 'ordinary_test_hold_tip_payment_v1', baseIntentId: 'pi_Test', dispatchMs: Date.now() })).toBe(true);
      return null;
    });
    expect(await (await prepareTip()).json()).toMatchObject({ outcome: 'test_hold_tip_preparation_unverified' });
    expect(db.saved().intake_context[testHoldTipPaymentKey]).toMatchObject({ tipIntentId: null });
    expect(await (await request('check_test_booking_hold_capture')).json())
      .toMatchObject({ optionalTip: { saved: recorded.tipChoice, preparation: 'check' } });
    mockHold.readTip.mockImplementation(async (_input, _checkout, _proof, _selected, saved) => ({ ...saved, tipIntentId: 'pi_Tip' }));
    const tipPayment = await (await request('check_test_hold_tip_payment')).json();
    expect(tipPayment).toEqual({ outcome: 'test_hold_tip_prepared', revision: 7, totalCents: 2000,
      tipCents: recorded.tipChoice.cents, charge: 'disabled' });
    expect(db.saved().intake_context[testHoldTipPaymentKey]).toMatchObject({ tipIntentId: 'pi_Tip' });
    expect(await (await prepareTip()).json()).toEqual(tipPayment);
    expect(mockHold.prepareTip).toHaveBeenCalledOnce();
    expect(mockHold.capture).toHaveBeenCalledOnce();
    expect(db.update).toHaveBeenCalledTimes(4);

    const confirmTip = (overrides = {}) => request('save_test_hold_tip_confirmation',
      { percent: 7, tipCents: recorded.tipChoice.cents, confirmExactTestTip: true, ...overrides });
    const checkSettlement = () => request('check_test_hold_tip_settlement');
    expect((await confirmTip()).status).toBe(404);
    mockHold.tipConfirmationEnabled.mockReturnValue(true);
    expect(await (await request('check_test_hold_tip_payment')).json())
      .toMatchObject({ outcome: 'test_hold_tip_prepared', confirmation: 'ready' });
    expect((await confirmTip({ confirmExactTestTip: false })).status).toBe(400);
    expect(await (await checkSettlement()).json()).toMatchObject({ outcome: 'test_hold_tip_not_confirmed' });
    expect(mockHold.readSettledTip).not.toHaveBeenCalled();
    const claim = { kind: 'ordinary_test_hold_tip_confirmation_v1', tipIntentId: 'pi_Tip',
      preparationKey: ordinaryTestHoldTipPreparationKey(booking.card.stripeAccountId, id, db.saved().intake_context[testHoldTipPaymentKey].dispatch),
      tipCents: recorded.tipChoice.cents, confirmedAtMs: Date.now() };
    mockHold.planTipConfirmation.mockImplementation((_scope, _checkout, _proof, _tip, _payment, selection) =>
      selection.tipCents === claim.tipCents && selection.percent === 7 ? claim : null);
    expect((await confirmTip({ tipCents: claim.tipCents + 1 })).status).toBe(409);
    mockHold.readTip.mockResolvedValueOnce(null);
    expect((await confirmTip()).status).toBe(409);
    expect(db.update).toHaveBeenCalledTimes(4);
    expect(await (await confirmTip()).json()).toEqual({ revision: 7, totalCents: 2000,
      tipCents: claim.tipCents, charge: 'disabled', outcome: 'test_hold_tip_confirmation_saved' });
    expect(await (await confirmTip()).json()).toMatchObject({ outcome: 'test_hold_tip_confirmation_saved' });
    expect(db.update).toHaveBeenCalledTimes(5);
    expect(await (await request('check_test_booking_hold_capture')).json())
      .toMatchObject({ optionalTip: { saved: recorded.tipChoice, preparation: 'check', confirmation: 'check' } });
    const prepReads = mockHold.readTip.mock.calls.length;
    expect(await (await request('check_test_hold_tip_payment')).json()).toMatchObject({
      outcome: 'test_hold_tip_confirmation_recorded', confirmation: 'check',
    });
    expect(await (await prepareTip()).json()).toMatchObject({ outcome: 'test_hold_tip_confirmation_recorded' });
    expect(mockHold.readTip).toHaveBeenCalledTimes(prepReads);
    const savedClaim = db.saved().intake_context[testHoldTipConfirmationKey];
    db.saved().intake_context[testHoldTipConfirmationKey] = { ...savedClaim, preparationKey: 'calmer-test-hold-tip-v1:' + '0'.repeat(64) };
    expect((await checkSettlement()).status).toBe(409);
    expect((await prepareTip()).status).toBe(409);
    expect(mockHold.readSettledTip).not.toHaveBeenCalled();
    db.saved().intake_context[testHoldTipConfirmationKey] = savedClaim;
    expect(await (await checkSettlement()).json()).toMatchObject({ outcome: 'test_hold_tip_settlement_unverified' });
    mockHold.readSettledTip.mockResolvedValue({ outcome: 'test_hold_tip_settlement_verified', tipCents: claim.tipCents });
    expect(await (await checkSettlement()).json()).toEqual({ revision: 7, totalCents: 2000,
      tipCents: claim.tipCents, charge: 'disabled', outcome: 'test_hold_tip_settlement_verified' });
    expect(mockHold.readSettledTip).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), expect.anything(),
      expect.objectContaining({ cents: claim.tipCents }), expect.objectContaining({ tipIntentId: 'pi_Tip' }), claim);
    expect(db.update).toHaveBeenCalledTimes(5);
    expect(mockHold.prepareTip).toHaveBeenCalledOnce();
    expect(mockHold.capture).toHaveBeenCalledOnce();

    const execute = (tipCents = claim.tipCents) => request('execute_test_hold_tip_confirmation',
      { percent: 7, tipCents, confirmExactTestTip: true });
    expect((await execute()).status).toBe(404);
    mockHold.tipExecutionEnabled.mockReturnValueOnce(true).mockReturnValue(true);
    expect((await execute(claim.tipCents + 1)).status).toBe(409);
    expect(mockHold.executeTip).not.toHaveBeenCalled();
    mockHold.executeTip.mockImplementationOnce(async (_input, _checkout, _proof, _tip, _payment, confirmed, claimOnce) => {
      expect(confirmed).toEqual(claim);
      expect(await claimOnce()).toBe(true);
      expect(await claimOnce()).toBe(false);
      return null; // Unknown reply: never dispatch again.
    });
    expect(await (await execute()).json()).toMatchObject({ outcome: 'test_hold_tip_settlement_unverified' });
    expect((await execute()).status).toBe(409);
    expect(mockHold.executeTip).toHaveBeenCalledOnce();
    expect(db.update).toHaveBeenCalledTimes(6);
    expect(await (await checkSettlement()).json()).toMatchObject({ outcome: 'test_hold_tip_settlement_verified' });
    const verifyBank = (tipCents = claim.tipCents) => request('start_test_hold_tip_bank_verification',
      { percent: 7, tipCents, confirmExactTestTip: true });
    expect((await verifyBank()).status).toBe(404);
    mockHold.tipIssuerEnabled.mockReturnValue(true);
    expect((await verifyBank(claim.tipCents + 1)).status).toBe(409);
    expect(mockHold.tipHandoff).not.toHaveBeenCalled();
    mockHold.readSettledTip.mockResolvedValue(null);
    const handoff = { outcome: 'verify_test_tip_with_bank', tipCents: claim.tipCents, totalCents: 2000,
      revision: 7, publishableKey: 'pk_test_Fake', account: 'acct_Fake', clientSecret: 'pi_Tip_secret_Fake' };
    mockHold.tipHandoff.mockResolvedValue(handoff);
    const status = await (await checkSettlement()).json();
    expect(status).toMatchObject({ outcome: 'test_hold_tip_issuer_verification_required' });
    expect(JSON.stringify(status)).not.toContain(handoff.clientSecret);
    expect(await (await verifyBank()).json()).toEqual(handoff);
    expect(mockHold.executeTip).toHaveBeenCalledOnce();
    expect(db.update).toHaveBeenCalledTimes(6);
  });

  it('persists one full-replacement dispatch and checks it without reauthorizing after a lost reply', async () => {
    const preview = enablePinnedHoldReceipt();
    const row = fixture(false, false, 55);
    vi.setSystemTime(base + 56 * 60_000);
    const claimTime = Date.parse(stamp(-20));
    const booking = { visitId: id, userId, proposalId: bookingId, quoteRevision: 2, startsAtMs: Date.parse(row.visit_scheduled_start),
      card: { mode: 'test', stripeAccountId: 'acct_Fake', stripeCustomerId: 'cus_Fake', paymentMethodId: 'pm_Fake' } };
    const consent = createOrdinaryBookingHoldConsent(booking, claimTime);
    const plan = planOrdinaryVisitBookingHold({ currentBooking: booking, savedConsent: consent, savedAttempt: undefined,
      providerHold: undefined, now: claimTime, bookingState: 'pending' });
    if (plan.outcome !== 'claim_authorization') throw new Error('Missing test hold claim');
    row.intake_context.operationalOrdinaryCardTestEligible = true;
    row.intake_context.operationalStripeTestHoldReceiptFixture = true;
    row.intake_context[ordinaryBookingHoldConsentKey] = consent;
    const deadline = Date.parse(stamp(120));
    row.intake_context[ordinaryBookingHoldAttemptKey] = { ...plan.next, intentId: 'pi_Test', captureBeforeMs: deadline };
    const db = mockDb(row);
    mocks.auth.mockResolvedValue({ user: { id: userId, email, email_confirmed_at: stamp(-10) } });
    mockHold.enabled.mockReturnValue(true);
    mockHold.replacementEnabled.mockReturnValue(true);
    const target = url.replace(origin, preview);
    const getView = async () => await (await GET(new Request(target), params)).json();
    const view = await getView();
    expect(view).toMatchObject({ revision: 7, totalCents: 5500, testHoldCheckout: 'ready_for_replacement' });
    const make = (action: string, extra = {}, totalCents = view.totalCents) => POST(new Request(target, {
      method: 'POST', headers: { origin: preview, 'content-type': 'application/json' },
      body: JSON.stringify({ action, revision: 7, totalCents, ...extra }),
    }), params);
    const approved = { confirmExactTestTotal: true, acknowledgeTemporaryOverlap: true };
    expect((await make('authorize_test_hold_replacement', { confirmExactTestTotal: true })).status).toBe(400);
    expect((await make('authorize_test_hold_replacement', approved, 1)).status).toBe(409);
    expect((await make('capture_test_booking_hold', { confirmExactTestTotal: true })).status).toBe(404);
    mockHold.replacement.mockImplementationOnce(async (input, checkout, persist) => {
      const record = stageOrdinaryTestHoldReplacement({ ...input, checkout, now: Date.now(), providerHold: {
        bindingDigest: plan.next.bindingDigest, generation: 1, intentId: 'pi_Test', card: booking.card, readAtMs: Date.now(),
        captureMethod: 'manual', amountCents: 5000, currency: 'usd', status: 'requires_capture', captureBeforeMs: deadline,
        amountCapturable: 5000, amountReceived: 0, cancellationReason: null, canceledAtMs: null,
      } });
      expect(record).not.toBeNull();
      expect(await persist(record)).toBe(true);
      return null;
    });
    expect(await (await make('authorize_test_hold_replacement', approved)).json()).toMatchObject({ outcome: 'test_hold_replacement_unverified' });
    expect(db.update).toHaveBeenCalledOnce();
    expect(await getView()).toMatchObject({ testHoldCheckout: 'check_replacement' });
    expect(mockHold.recoverReplacement).not.toHaveBeenCalled();
    mockHold.recoverReplacement.mockImplementationOnce(async (_input, _checkout, record) => ({ ...record, replacementIntentId: 'pi_New' }));
    const recovered = await (await make('check_test_hold_replacement')).json();
    expect(recovered).toEqual({ outcome: 'test_hold_replacement_recorded', revision: 7, totalCents: 5500, charge: 'disabled' });
    expect(db.saved().intake_context[ordinaryTestHoldReplacementDispatchKey]).toMatchObject({ replacementIntentId: 'pi_New' });
    const savedView = await getView();
    expect(savedView).toMatchObject({ testHoldCheckout: 'replacement_recorded' });
    expect(JSON.stringify(savedView)).not.toContain('pi_New');
    expect(await (await make('authorize_test_hold_replacement', approved)).json()).toEqual(recovered);
    expect(mockHold.replacement).toHaveBeenCalledOnce();
    expect(mockHold.recoverReplacement).toHaveBeenCalledOnce();
    expect(db.update).toHaveBeenCalledTimes(2);
    expect(mockHold.capture).not.toHaveBeenCalled();

    expect((await make('settle_test_hold_replacement', { confirmExactTestTotal: true })).status).toBe(404);
    mockHold.settlementEnabled.mockReturnValue(true);
    expect(await getView()).toMatchObject({ testHoldCheckout: 'ready_to_settle_replacement' });
    expect((await make('settle_test_hold_replacement')).status).toBe(400);
    expect(await (await make('check_test_hold_replacement_settlement')).json())
      .toMatchObject({ outcome: 'test_hold_replacement_settlement_unverified' });
    expect(mockHold.advance).not.toHaveBeenCalled();
    mockHold.advance.mockImplementationOnce(async (_input, _checkout, dispatch, phase, persist) => {
      expect(phase).toBe('release');
      expect(await persist({ phase, originalIntentId: 'pi_Test', replacementIntentId: 'pi_New',
        replacementKey: ordinaryTestHoldReplacementRequestKey(dispatch), totalCents: 5500,
        captureBeforeMs: deadline, dispatchedAtMs: Date.now() })).toBe(true);
      return null; // Release reply lost; no capture in this request.
    });
    expect(await (await make('settle_test_hold_replacement', { confirmExactTestTotal: true })).json())
      .toMatchObject({ outcome: 'test_hold_replacement_settlement_unverified' });
    expect(mockHold.advance).toHaveBeenCalledOnce();
    expect(db.saved().intake_context[testHoldReplacementReleaseKey]).toMatchObject({ phase: 'release' });
    expect(db.saved().intake_context[testHoldReplacementCaptureKey]).toBeUndefined();
    const verifyRelease = async (_input: unknown, _checkout: unknown, _dispatch: unknown, phase: string, persist: (value: unknown) => Promise<boolean>) => {
      expect(phase).toBe('release');
      expect(await persist({ phase })).toBe(false);
      return { outcome: 'test_original_hold_release_verified', totalCents: 5500 };
    };
    mockHold.advance.mockImplementationOnce(verifyRelease);
    expect(await (await make('check_test_hold_replacement_settlement')).json())
      .toMatchObject({ outcome: 'test_original_hold_release_verified' });
    expect(mockHold.advance).toHaveBeenCalledTimes(2);
    mockHold.advance.mockImplementationOnce(verifyRelease).mockImplementationOnce(async (_input, _checkout, dispatch, phase, persist) => {
      expect(phase).toBe('capture');
      expect(await persist({ phase, originalIntentId: 'pi_Test', replacementIntentId: 'pi_New',
        replacementKey: ordinaryTestHoldReplacementRequestKey(dispatch), totalCents: 5500,
        captureBeforeMs: deadline, dispatchedAtMs: Date.now() })).toBe(true);
      return null; // Capture reply lost; ensuing requests may only read.
    });
    expect(await (await make('settle_test_hold_replacement', { confirmExactTestTotal: true })).json())
      .toMatchObject({ outcome: 'test_hold_replacement_settlement_unverified' });
    expect(db.saved().intake_context[testHoldReplacementCaptureKey]).toMatchObject({ phase: 'capture' });
    expect(await getView()).toMatchObject({ testHoldCheckout: 'check_replacement_settlement' });
    expect(mockHold.checkSettlement).not.toHaveBeenCalled();
    mockHold.checkSettlement.mockResolvedValue({ outcome: 'test_hold_replacement_capture_verified', totalCents: 5500 });
    expect(await (await make('check_test_hold_replacement_settlement')).json())
      .toEqual({ outcome: 'test_hold_replacement_capture_verified', revision: 7, totalCents: 5500, charge: 'disabled' });
    expect(mockHold.advance).toHaveBeenCalledTimes(4);
    expect(mockHold.checkSettlement).toHaveBeenCalledOnce();
    expect(db.update).toHaveBeenCalledTimes(4);
  });

  it('records one protected fictional capture and optional tip from the completed meter without calling payments', async () => {
    enableLocalClockReceipt();
    const inbox = 'customer@example.invalid';
    const row = { ...fixture(), email: inbox };
    const claimTime = Date.parse(stamp(-20));
    const startsAtMs = Date.parse(row.visit_scheduled_start);
    const currentBooking = { visitId: id, userId, proposalId: bookingId, quoteRevision: 2, startsAtMs,
      card: { mode: 'test', stripeAccountId: 'acct_Fictional', stripeCustomerId: 'cus_Fictional', paymentMethodId: 'pm_Fictional' } };
    const consent = createOrdinaryBookingHoldConsent(currentBooking, claimTime);
    const hold = planOrdinaryVisitBookingHold({ currentBooking, savedConsent: consent, savedAttempt: undefined,
      providerHold: undefined, now: claimTime, bookingState: 'pending' });
    if (hold.outcome !== 'claim_authorization') throw new Error('Missing test hold claim');
    row.intake_context.operationalBookingHoldCheckoutFixture = true;
    row.intake_context[ordinaryBookingHoldConsentKey] = consent;
    row.intake_context[ordinaryBookingHoldAttemptKey] = { ...hold.next, intentId: 'pi_FictionalHeld', captureBeforeMs: Date.parse(stamp(120)) };
    const db = mockDb(row);
    const identity = { user: { id: userId, email: inbox, email_confirmed_at: stamp(-10) } };
    mocks.auth.mockResolvedValue(identity);
    const confirm = (totalCents = 2000) => POST(new Request(localTestUrl, { method: 'POST',
      headers: { origin: localTestOrigin, 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'simulate_booking_hold_checkout', revision: 7, totalCents, approveExactTestTotal: true }),
    }), params);
    const tip = (overrides = {}) => POST(new Request(localTestUrl, { method: 'POST',
      headers: { origin: localTestOrigin, 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'simulate_booking_hold_tip', revision: 7, totalCents: 2000,
        percent: 7, tipCents: 84, confirmExactTestTip: true, ...overrides }),
    }), params);
    expect((await confirm()).status).toBe(404);
    expect((await tip()).status).toBe(404);
    const get = async () => await (await GET(new Request(localTestUrl), params)).json();
    expect((await get()).fictionalHoldCheckout).toBeUndefined();
    vi.stubEnv('CALMER_BOOKING_HOLD_CHECKOUT_REHEARSAL_ENABLED', 'true');
    const nextVisit = (choice = { choice: 'not_now' }) => POST(new Request(localTestUrl, { method: 'POST',
      headers: { origin: localTestOrigin, 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'save_fictional_next_visit', revision: 7, totalCents: 2000, nextVisit: choice }),
    }), params);
    expect((await nextVisit()).status).toBe(409);
    expect((await get()).fictionalHoldCheckout).toEqual({
      stage: 'review_total', revision: 7, totalCents: 2000, charge: 'disabled',
    });
    const foreign = { ...identity.user, id: uuid(8) };
    mocks.auth.mockResolvedValueOnce({ user: foreign });
    expect((await GET(new Request(localTestUrl), params)).status).toBe(404);
    expect((await tip()).status).toBe(409);
    expect((await confirm(2100)).status).toBe(409);
    mocks.auth.mockResolvedValueOnce({ user: { ...identity.user, id: ownerId } });
    expect((await confirm()).status).toBe(404);
    const result = await confirm();
    expect(result.status).toBe(201);
    expect(await result.json()).toEqual({ outcome: 'test_hold_capture_simulated', revision: 7, totalCents: 2000,
      releasedCents: 3000, charge: 'disabled' });
    expect((await confirm()).status).toBe(200);
    expect(db.update).toHaveBeenCalledOnce();
    expect(db.saved().intake_context[bookingHoldCheckoutRehearsalKey]).toMatchObject({
      intentId: 'pi_FictionalHeld', totalCents: 2000, releaseRemainderCents: 3000,
    });
    expect((await get()).fictionalHoldCheckout).toMatchObject({ stage: 'choose_tip' });
    const baseOnly = db.saved();
    const recordedBase = baseOnly.intake_context[bookingHoldCheckoutRehearsalKey];
    expect((await tip({ tipCents: 140 })).status).toBe(409); // Excludes travel.
    expect((await tip({ revision: 8 })).status).toBe(409);
    expect((await tip({ confirmExactTestTip: false })).status).not.toBe(200);
    const appliedTip = await tip();
    expect(appliedTip.status).toBe(201);
    expect(await appliedTip.json()).toEqual({ outcome: 'test_hold_tip_simulated', revision: 7,
      totalCents: 2000, percent: 7, tipCents: 84, charge: 'disabled' });
    expect((await tip()).status).toBe(200);
    expect((await tip({ percent: 0, tipCents: 0 })).status).toBe(409);
    expect(db.update).toHaveBeenCalledTimes(2);
    expect(db.saved().intake_context[bookingHoldTipRehearsalKey]).toMatchObject({ laborCents: 1200, cents: 84, percent: 7 });
    expect(db.saved().intake_context[bookingHoldCheckoutRehearsalKey]).toEqual(recordedBase);
    expect(db.saved().intake_context.workflow).toEqual(row.intake_context.workflow);
    const savedTip = db.saved().intake_context[bookingHoldTipRehearsalKey];
    const readback = await get();
    expect(readback.fictionalHoldCheckout).toEqual({ stage: 'tip_saved', revision: 7, totalCents: 2000,
      charge: 'disabled', tip: { percent: 7, cents: 84 }, nextVisit: null });
    expect(JSON.stringify(readback)).not.toMatch(/pi_FictionalHeld|pm_Fictional|laborCents/);
    db.saved().intake_context[bookingHoldTipRehearsalKey] = { ...savedTip, cents: 140 };
    expect((await get()).fictionalHoldCheckout).toBeUndefined();
    expect(db.update).toHaveBeenCalledTimes(2);
    db.saved().intake_context[bookingHoldTipRehearsalKey] = savedTip;
    const preferred = { choice: 'preferred_date', date: '2027-01-06' };
    expect((await nextVisit({ ...preferred, date: '2026-12-01' })).status).toBe(409);
    const next = await nextVisit(preferred);
    expect(next.status).toBe(201);
    expect(await next.json()).toEqual({ outcome: 'fictional_next_visit_saved', revision: 7, totalCents: 2000,
      nextVisit: preferred, reserved: false, charge: 'disabled' });
    expect((await get()).fictionalHoldCheckout).toMatchObject({ stage: 'tip_saved', nextVisit: preferred });
    expect((await nextVisit(preferred)).status).toBe(200);
    expect((await nextVisit()).status).toBe(409);
    expect(db.update).toHaveBeenCalledTimes(3);
    expect(db.saved().visit_scheduled_start).toBe(row.visit_scheduled_start);
    const beforeExpiry = Date.now();
    vi.setSystemTime(new Date(stamp(121)));
    expect((await get()).fictionalHoldCheckout).toMatchObject({ stage: 'tip_saved', nextVisit: preferred });
    expect((await confirm()).status).toBe(200);
    expect(db.update).toHaveBeenCalledTimes(3);
    db.saved().intake_context[bookingHoldCheckoutRehearsalKey] = { ...(recordedBase as object), simulatedAtMs: Date.parse(stamp(120)) };
    expect((await get()).fictionalHoldCheckout).toBeUndefined();
    vi.setSystemTime(beforeExpiry);
    const noTipDb = mockDb(baseOnly);
    expect(await (await tip({ percent: 0, tipCents: 0 })).json()).toEqual({ outcome: 'test_hold_no_tip',
      revision: 7, totalCents: 2000, percent: 0, tipCents: 0, charge: 'disabled' });
    expect((await tip({ percent: 0, tipCents: 0 })).status).toBe(200);
    expect((await get()).fictionalHoldCheckout).toMatchObject({ stage: 'tip_saved', tip: { percent: 0, cents: 0 } });
    expect(noTipDb.update).toHaveBeenCalledOnce();
    expect((await nextVisit()).status).toBe(201);
    expect((await get()).fictionalHoldCheckout).toMatchObject({ stage: 'tip_saved', nextVisit: { choice: 'not_now' } });
    expect(mocks.confirmIntent).not.toHaveBeenCalled();
    expect(mocks.prepareIntent).not.toHaveBeenCalled();
  });

  it('uses an exact fictional replacement checkout above $50 before tips, with no provider action', async () => {
    enableLocalClockReceipt();
    vi.stubEnv('CALMER_BOOKING_HOLD_CHECKOUT_REHEARSAL_ENABLED', 'true');
    vi.setSystemTime(base + 56 * 60_000);
    const inbox = 'customer@example.invalid';
    const row = { ...fixture(false, false, 55), email: inbox };
    const claimTime = Date.parse(stamp(-20));
    const booking = { visitId: id, userId, proposalId: bookingId, quoteRevision: 2, startsAtMs: Date.parse(row.visit_scheduled_start),
      card: { mode: 'test', stripeAccountId: 'acct_Fictional', stripeCustomerId: 'cus_Fictional', paymentMethodId: 'pm_Fictional' } };
    const consent = createOrdinaryBookingHoldConsent(booking, claimTime);
    const hold = planOrdinaryVisitBookingHold({ currentBooking: booking, savedConsent: consent, savedAttempt: undefined,
      providerHold: undefined, now: claimTime, bookingState: 'pending' });
    if (hold.outcome !== 'claim_authorization') throw new Error('Missing fictional hold');
    row.intake_context.operationalBookingHoldCheckoutFixture = true;
    row.intake_context[ordinaryBookingHoldConsentKey] = consent;
    row.intake_context[ordinaryBookingHoldAttemptKey] = { ...hold.next, intentId: 'pi_FictionalHeld', captureBeforeMs: Date.parse(stamp(120)) };
    const db = mockDb(row);
    mocks.auth.mockResolvedValue({ user: { id: userId, email: inbox, email_confirmed_at: stamp(-10) } });
    const submit = (body: object) => POST(new Request(localTestUrl, { method: 'POST',
      headers: { origin: localTestOrigin, 'content-type': 'application/json' },
      body: JSON.stringify({ revision: 7, totalCents: 5500, ...body }),
    }), params);
    const state = async () => (await (await GET(new Request(localTestUrl), params)).json()).fictionalHoldCheckout;
    const checkout = { action: 'simulate_booking_hold_checkout', approveExactTestTotal: true };
    const tip = { action: 'simulate_booking_hold_tip', confirmExactTestTip: true, percent: 7, tipCents: 329 };
    expect(await state()).toMatchObject({ stage: 'replacement_required', totalCents: 5500 });
    expect(await (await submit(checkout)).json()).toMatchObject({ outcome: 'test_hold_replacement_required' });
    expect((await submit({ ...checkout, acknowledgeTemporaryOverlap: false })).status).not.toBe(201);
    expect((await submit({ ...checkout, acknowledgeTemporaryOverlap: true, totalCents: 5400 })).status).toBe(409);
    expect((await submit(tip)).status).toBe(409);
    expect(db.update).not.toHaveBeenCalled();

    const exact = { ...checkout, acknowledgeTemporaryOverlap: true };
    const committed = await submit(exact);
    expect(committed.status).toBe(201);
    expect(await committed.json()).toEqual({ outcome: 'test_hold_replacement_checkout_simulated', revision: 7,
      totalCents: 5500, charge: 'disabled' });
    expect((await submit(exact)).status).toBe(200);
    expect(db.update).toHaveBeenCalledOnce();
    expect(db.saved().intake_context[bookingHoldCheckoutRehearsalKey]).toMatchObject({
      totalCents: 5500, acknowledgedTemporaryOverlap: true, original: 'released_without_payment', replacement: 'full_amount_settled',
    });
    expect(await state()).toMatchObject({ stage: 'choose_tip' });
    expect((await submit({ ...tip, tipCents: 385 })).status).toBe(409);
    expect((await submit(tip)).status).toBe(201);
    expect(await state()).toMatchObject({ stage: 'tip_saved', tip: { percent: 7, cents: 329 } });
    expect(mockHold.capture).not.toHaveBeenCalled();
    expect(mockHold.replacement).not.toHaveBeenCalled();
    expect(mockHold.advance).not.toHaveBeenCalled();
    expect(mockHold.prepareTip).not.toHaveBeenCalled();
  });

  it('records a fictional travel cancellation choice without changing the clock or reservation', async () => {
    enableLocalClockReceipt();
    vi.setSystemTime(base + 2 * 60_000);
    const inbox = 'customer@example.invalid';
    const row = { ...fixture(false, true), email: inbox };
    const db = mockDb(row);
    mocks.auth.mockResolvedValue({ user: { id: userId, email: inbox, email_confirmed_at: stamp(-10) } });
    const simulate = (overrides = {}, src = localTestOrigin) => POST(new Request(localTestUrl, {
      method: 'POST', headers: { origin: src, 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'simulate_travel_cancellation', confirmNoCharge: true,
        revision: 4, travelMinutes: 2, travelCents: 200, ...overrides }),
    }), params);
    expect((await simulate()).status).toBe(404);
    expect(db.read.maybeSingle).not.toHaveBeenCalled();
    vi.stubEnv('CALMER_OPERATIONAL_TRAVEL_CANCELLATION_REHEARSAL_ENABLED', 'true');
    expect((await simulate({}, origin)).status).toBe(404);
    expect((await simulate({ confirmNoCharge: false })).status).toBe(400);
    expect(db.read.maybeSingle).not.toHaveBeenCalled();
    expect(await (await GET(new Request(localTestUrl), params)).json()).toEqual({
      outcome: 'travel_cancellation_preview', revision: 4, travelMinutes: 2, travelCents: 200, canceled: false, charge: 'disabled',
    });
    expect((await simulate({ travelCents: 201 })).status).toBe(409);
    vi.setSystemTime(base + 3 * 60_000);
    expect((await simulate()).status).toBe(409);
    expect(db.update).not.toHaveBeenCalled();
    const result = await simulate({ travelMinutes: 3, travelCents: 300 });
    expect(result.status).toBe(201);
    expect(await result.json()).toEqual({
      outcome: 'travel_cancellation_simulated', revision: 4, travelMinutes: 3, travelCents: 300, canceled: false, charge: 'disabled',
    });
    expect(db.saved().intake_context).toEqual({
      ...row.intake_context, operationalTravelCancellationRehearsal: {
        kind: 'simulated_travel_cancellation', revision: 4, travelMinutes: 3, travelCents: 300, capturedAt: stamp(3),
      },
    });
    expect(Object.keys(db.update.mock.calls[0][0]).sort()).toEqual(['intake_context', 'updated_at']);
    vi.setSystemTime(base + 4 * 60_000);
    expect((await simulate({ travelMinutes: 3, travelCents: 300 })).status).toBe(200);
    expect((await simulate({ travelMinutes: 4, travelCents: 400 })).status).toBe(409);
    expect(await (await GET(new Request(localTestUrl), params)).json()).toMatchObject({
      outcome: 'travel_cancellation_simulated', travelMinutes: 3, travelCents: 300,
    });
    expect(db.update).toHaveBeenCalledTimes(1);
    expect(mocks.previewPayment).not.toHaveBeenCalled();
  });

  it('never expands the fictional receipt lane to hosted or real email settings', async () => {
    enableLocalClockReceipt();
    mocks.auth.mockResolvedValue({ user: { id: userId, email: 'customer@example.invalid', email_confirmed_at: stamp(-10) } });
    const db = mockDb({ ...fixture(true), email: 'customer@example.invalid' });
    expect(await (await GET(new Request(localTestUrl), params)).json()).toMatchObject({
      outcome: 'no_answer', payment: 'not_collected', tip: null, tipAllowed: false,
    });
    db.read.maybeSingle.mockClear();
    vi.stubEnv('VERCEL_ENV', 'production');
    expect((await GET(new Request(localTestUrl), params)).status).toBe(404);
    vi.stubEnv('VERCEL_ENV', 'preview');
    vi.stubEnv('TRANSACTIONAL_RESEND_PROVIDER', 'disabled');
    expect((await GET(new Request(localTestUrl), params)).status).toBe(404);
    expect(db.read.maybeSingle).not.toHaveBeenCalled();
  });

  it('returns preview-only test verification to the exact marked customer, with no payment or receipt writes', async () => {
    const site = 'https://calmer-private-preview.vercel.app';
    const previewUrl = url.replace(origin, site);
    for (const [key, value] of Object.entries({
      ENV_TARGET: 'cloud', VERCEL_ENV: 'preview', VERCEL_URL: new URL(site).hostname,
      NEXT_PUBLIC_SITE_URL: site, NEXT_PUBLIC_SUPABASE_URL: APPROVED_CLOUD_SUPABASE_URL,
      CALMER_OPERATIONAL_VISIT_BOOKING_ENABLED: 'true', CALMER_OPERATIONAL_VISIT_REQUIRE_CARD_SETUP: 'true',
      CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_ENABLED: 'true', CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_RECEIPT_ENABLED: 'true',
      CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_VISIT_ID: id, CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_USER_ID: userId,
      CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_OWNER_ID: ownerId, CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_CUSTOMER_ID: 'cus_Fictional',
      VISIT_STRIPE_SANDBOX_SECRET_KEY: 'rk_test_Fictional', OFFLINE_ASSEMBLY_PROOF: 'false',
      STRIPE_INVOICE_PROVIDER: 'disabled', TRANSACTIONAL_RESEND_PROVIDER: 'disabled', SKIP_EMAILS: 'true',
    })) vi.stubEnv(key, value);
    const row = fixture();
    const binding = { visitId: id, userId, suggestionId: bookingId, revision: 2 };
    const verified = verifiedOperationalPreBookingStripeTest(binding, testSession, {
      outcome: 'verified', witness: { ...binding, kind: 'booking_card_test_v1' },
    }, 'hosted-preview');
    const association = associateOperationalBookedStripeTestCard({
      visitId: id, userId, bookingId, agreementId, approvalRevision: 2, rateVersion: visitMeteredRates.version,
    }, verified, 'hosted-preview');
    if (!association) throw new Error('Missing preview setup association');
    row.intake_context[operationalBookedStripeTestCardKey] = association;
    const db = mockDb(row, false, true);
    const open = () => GET(new Request(previewUrl), params);
    expect((await open()).status).toBe(404); // An exact visit pin alone is not enough.
    row.intake_context.operationalHostedCardTestFixture = true;

    mocks.auth.mockResolvedValueOnce({ user: { id: bookingId, email, email_confirmed_at: stamp(-10) } });
    expect((await open()).status).toBe(404);
    expect((await GET(new Request(previewUrl, { headers: { origin: 'https://other.example' } }), params)).status).toBe(404);
    expect(mocks.previewPayment).not.toHaveBeenCalled();
    expect((await POST(new Request(previewUrl, { method: 'POST', headers: { origin: site, 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'tip', revision: 7, percent: 25 }),
    }), params)).status).toBe(404);

    mocks.previewPayment.mockResolvedValueOnce('unverified').mockResolvedValue('verified');
    expect(await (await open()).json()).toMatchObject({ previewPaymentStatus: 'unverified', payment: 'not_collected' });
    const good = await open();
    expect(good.headers.get('cache-control')).toBe('private, no-store');
    expect(await good.json()).toMatchObject({ previewPaymentStatus: 'verified', payment: 'not_collected',
      totalCents: 2000, tipAllowed: false, rating: null, review: null, tip: null });
    expect(mocks.previewPayment).toHaveBeenCalledWith(expect.objectContaining({ sessionId: testSession, lane: 'hosted-preview' }));
    expect(db.update).not.toHaveBeenCalled();
    db.read.maybeSingle.mockResolvedValueOnce({ data: row }).mockResolvedValueOnce({ data: { ...row, updated_at: stamp(33) } });
    expect((await open()).status).toBe(409); // Never deliver evidence after a changed readback.

    expect(mocks.previewPayment).toHaveBeenCalledTimes(3);
    mocks.previewPayment.mockClear();
    vi.stubEnv('CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_RECEIPT_FOLLOWUP_ENABLED', 'true');
    const followup = (body: object, source = site) => POST(new Request(previewUrl, {
      method: 'POST', headers: { origin: source, 'content-type': 'application/json' }, body: JSON.stringify(body),
    }), params);
    expect((await followup({ action: 'rating', revision: 7, rating: 'okay' }, origin)).status).toBe(404);
    vi.stubEnv('SKIP_CACHE', 'true');
    expect((await followup({ action: 'rating', revision: 7, rating: 'okay' })).status).toBe(404);
    vi.stubEnv('SKIP_CACHE', 'false');
    expect((await followup({ action: 'tip', revision: 7, percent: 25 })).status).toBe(400);
    expect((await followup({ action: 'review', revision: 7, review: { comment: 'Do not publish', permission: 'public' } })).status).toBe(400);
    expect((await followup({ action: 'plan_rebooking', revision: 7, date: '2026-12-08' })).status).toBe(400);
    expect((await followup({ action: 'plan_rebooking', revision: 7, date: '2028-01-01' })).status).toBe(400);
    expect(db.update).not.toHaveBeenCalled();

    const rating = await followup({ action: 'rating', revision: 7, rating: 'okay' });
    expect(rating.status).toBe(201);
    const receipt = await rating.json();
    expect(receipt).toMatchObject({ revision: 8, rating: 'okay', rebookingDismissed: false, previewRebookingDate: null,
      previewFollowupEnabled: true, tipAllowed: false, tip: null, review: null, payment: 'not_collected' });
    expect(receipt).not.toHaveProperty('previewPaymentStatus');
    expect(db.write.eq).toHaveBeenCalledWith('intake_context->>operationalHostedCardTestFixture', 'true');
    expect(db.write.eq).toHaveBeenCalledWith('updated_at', row.updated_at);
    expect((await followup({ action: 'dismiss_rebooking', revision: 7 })).status).toBe(409);
    const dismiss = await followup({ action: 'dismiss_rebooking', revision: 8 });
    expect(dismiss.status).toBe(201);
    expect(await dismiss.json()).toMatchObject({ revision: 9, rebookingDismissed: true, previewRebookingDate: null });
    const plan = await followup({ action: 'plan_rebooking', revision: 9, date: '2026-12-12' });
    expect(plan.status).toBe(201);
    expect(await plan.json()).toMatchObject({ revision: 10, rebookingDismissed: false, previewRebookingDate: '2026-12-12' });
    expect(db.saved().intake_context.operationalVisitTip).toBeUndefined();
    expect(db.saved().intake_context.operationalVisitReview).toBeUndefined();
    expect(db.saved().intake_context[operationalBookedStripeTestCardKey]).toEqual(association);
    expect(mocks.previewPayment).not.toHaveBeenCalled();
    expect(await (await open()).json()).toMatchObject({ rating: 'okay', previewRebookingDate: '2026-12-12', previewPaymentStatus: 'verified' });

    const noAnswer = fixture(true);
    noAnswer.intake_context.operationalHostedCardTestFixture = true;
    const noAnswerDb = mockDb(noAnswer);
    expect(await (await open()).json()).not.toHaveProperty('previewFollowupEnabled');
    expect((await followup({ action: 'rating', revision: 6, rating: 'happy' })).status).toBe(409);
    expect(noAnswerDb.update).not.toHaveBeenCalled();

    vi.stubEnv('VERCEL_ENV', 'production');
    expect((await open()).status).toBe(404);
    expect((await get()).status).toBe(404);
    expect(mocks.previewPayment).toHaveBeenCalledTimes(1);
  });

  function enableLocalTestPayment() {
    for (const [key, value] of Object.entries({
      ENV_TARGET: 'local', VERCEL_ENV: 'preview', NEXT_PUBLIC_SITE_URL: localTestOrigin,
      NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321', VISIT_REQUEST_TEST_MODE: 'true',
      CALMER_OPERATIONAL_TEST_PAYMENT_CONSENT_ENABLED: 'true', CALMER_OPERATIONAL_VISIT_REQUIRE_CARD_SETUP: 'true',
      CALMER_OPERATIONAL_VISIT_BOOKING_ENABLED: 'true', CALMER_PRE_BOOKING_STRIPE_TEST_ENABLED: 'true',
      CALMER_LOCAL_TEST_CARD_EVIDENCE_VISIT_ID: id, CALMER_LOCAL_TEST_CARD_EVIDENCE_USER_ID: userId,
      CALMER_PRE_BOOKING_STRIPE_TEST_CUSTOMER_ID: 'cus_Fictional', VISIT_STRIPE_SANDBOX_SECRET_KEY: 'rk_test_Fictional',
      OFFLINE_ASSEMBLY_PROOF: 'false', STRIPE_INVOICE_PROVIDER: 'disabled',
      TRANSACTIONAL_RESEND_PROVIDER: 'disabled', SKIP_EMAILS: 'true',
    })) vi.stubEnv(key, value);
  }

  function stripeFixture(noAnswer = false) {
    const row = fixture(noAnswer);
    const binding = { visitId: id, userId, suggestionId: bookingId, revision: 2 };
    const verified = verifiedOperationalPreBookingStripeTest(binding, testSession, {
      outcome: 'verified', witness: { ...binding, kind: 'booking_card_test_v1' },
    });
    const association = associateOperationalBookedStripeTestCard({
      visitId: id, userId, bookingId, agreementId, approvalRevision: 2, rateVersion: visitMeteredRates.version,
    }, verified);
    if (!association) throw new Error('Could not build the Stripe test-only checkout fixture');
    row.intake_context[operationalBookedStripeTestCardKey] = association;
    return row;
  }

  const getTest = () => GET(new Request(localTestUrl), params);
  const approve = (changes: object = {}, requestOrigin = localTestOrigin) => POST(new Request(localTestUrl, {
    method: 'POST', headers: { origin: requestOrigin, 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'approve_test_payment', revision: 7, totalCents: 2000, ...changes }),
  }), params);

  it('never offers or saves a test approval on the ordinary hosted receipt', async () => {
    const db = mockDb(fixture());
    expect((await post({ action: 'approve_test_payment', revision: 7, totalCents: 2000 })).status).toBe(404);
    expect(mocks.from).not.toHaveBeenCalled();
    expect(await (await get()).json()).not.toHaveProperty('testPaymentApproval');
    expect(db.update).not.toHaveBeenCalled();
  });

  it('requires exact owned loopback session and itemization, saving consent without incrementing the visit revision', async () => {
    enableLocalTestPayment();
    const before = stripeFixture();
    const db = mockDb(before);
    expect(await (await getTest()).json()).toMatchObject({ revision: 7, testPaymentApproval: 'required', payment: 'not_collected' });
    expect((await approve({}, 'http://outside.invalid')).status).toBe(404);
    mocks.auth.mockResolvedValueOnce({ user: { id: bookingId, email, email_confirmed_at: stamp(-10) } });
    expect((await approve()).status).toBe(404);
    expect((await approve({ totalCents: 2001 })).status).toBe(409);
    expect((await approve({ revision: 6 })).status).toBe(409);
    expect((await approve({ sessionId: testSession })).status).toBe(400);
    expect(db.update).not.toHaveBeenCalled();

    const approval = await approve();
    expect(approval.status).toBe(201);
    const body = await approval.json();
    expect(body).toMatchObject({ revision: 7, totalCents: 2000, testPaymentApproval: 'approved', payment: 'not_collected' });
    expect(JSON.stringify(body)).not.toContain(testSession);
    expect(db.update).toHaveBeenCalledOnce();
    expect(db.write.eq).toHaveBeenCalledWith('intake_context', JSON.stringify(before.intake_context));
    const saved = db.saved();
    expect(saved.intake_context.workflow).toEqual(before.intake_context.workflow);
    const prepared = prepareOperationalBookedStripeTestCheckout(saved, ownerId, Date.now());
    if (!prepared) throw new Error('Missing frozen test checkout scope');
    const consent = saved.intake_context[operationalVisitTestPaymentConsentKey];
    expect(consent).toMatchObject({ scope: prepared.scope });
    expect(JSON.stringify(consent)).not.toMatch(/cs_test_|cus_|pm_|seti_/);
    expect(hasOperationalVisitTestPaymentConsent(prepared, saved.intake_context)).toBe(true);
    expect(hasOperationalVisitTestPaymentConsent({ ...prepared, sessionId: 'cs_test_Other' }, saved.intake_context)).toBe(false);
    expect(hasOperationalVisitTestPaymentConsent({ ...prepared, scope: { ...prepared.scope, endedAtMs: Date.now() } },
      saved.intake_context)).toBe(false);
    expect(await (await getTest()).json()).toMatchObject({ testPaymentApproval: 'approved' });
    expect((await approve()).status).toBe(200);
    expect(db.update).toHaveBeenCalledOnce();

    const feedback = await POST(new Request(localTestUrl, { method: 'POST',
      headers: { origin: localTestOrigin, 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'rating', revision: 7, rating: 'happy' }),
    }), params);
    expect(feedback.status).toBe(201);
    expect(await feedback.json()).toMatchObject({ revision: 8, testPaymentApproval: 'approved', payment: 'not_collected' });
  });

  it('does not approve no-answer items or a failed compare-and-save', async () => {
    enableLocalTestPayment();
    const missed = mockDb(stripeFixture(true));
    expect(await (await getTest()).json()).not.toHaveProperty('testPaymentApproval');
    expect((await approve({ revision: 6 })).status).toBe(409);
    expect(missed.update).not.toHaveBeenCalled();
    mockDb(stripeFixture(), true);
    expect((await approve()).status).toBe(409);
    expect(await (await getTest()).json()).toMatchObject({ testPaymentApproval: 'required', payment: 'not_collected' });
  });

  it('excludes no-answer tips and cannot put an unverified clock or concurrent update on a receipt', async () => {
    const missed = mockDb(fixture(true));
    expect(await (await get()).json()).toMatchObject({ outcome: 'no_answer', tipAllowed: false, payment: 'not_collected' });
    expect((await post({ action: 'tip', revision: 6, percent: 25 })).status).toBe(409);
    expect((await post({ action: 'dismiss_rebooking', revision: 6 })).status).toBe(409);
    expect(missed.update).not.toHaveBeenCalled();
    const invalid = fixture();
    invalid.intake_context.operationalBookingPaymentMode = 'live';
    mockDb(invalid);
    expect((await get()).status).toBe(404);
    mockDb(fixture(), true);
    expect((await post({ action: 'rating', revision: 7, rating: 'happy' })).status).toBe(409);
  });
});
