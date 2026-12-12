import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { verifyAdmin, db, send, readSettlement, settlementSettings } = vi.hoisted(() => ({
  verifyAdmin: vi.fn(), db: vi.fn(), send: vi.fn(), readSettlement: vi.fn(), settlementSettings: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/api-auth', () => ({ verifyAdmin }));
vi.mock('@/lib/supabase', () => ({ getSupabaseAdmin: db }));
vi.mock('@/lib/transactional-email-service', () => ({ sendDurableTransactionalEmail: send }));

vi.mock('@/lib/ordinary-visit-test-settlement-status', () => ({
  ordinaryTestSettlementSettings: settlementSettings, loadOrdinaryVisitTestSettlementStatus: readSettlement,
}));
import { readOperationalPaidReceiptReadiness } from '@/lib/operational-paid-receipt-readiness';
import { readOperationalLifecycleReadiness } from '@/lib/operational-lifecycle-readiness';
import { POST } from '@/app/api/visit-requests/owner/lifecycle-delivery/[reference]/send/route';
import type { OperationalLifecycleNoticeKind } from '@/lib/operational-lifecycle-notice-kind';
import { protectedVisitNoticePatch } from '@/lib/protected-visit-notice-intents';
import { APPROVED_CLOUD_SUPABASE_URL } from '@/lib/request-only-staging-profile.mjs';

import { planOperationalVisitClock } from '@/lib/operational-visit-clock';
import { prepareTestMeteredOffer, snapshotTestMeteredConsent } from '@/lib/visit-billing-consent';
import { planOperationalReceiptFeedback, type ReceiptRow } from '@/lib/operational-visit-receipt';
import { initialVisitWorkflow } from '@/lib/visit-workflow';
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
function checkoutRow(mode: 'no_charge' | typeof customerApprovedCheckoutMode = 'no_charge') {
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
  (['depart', 'arrive', 'with_customer', 'checkout'] as const).forEach((step, i) => {
    const next = planOperationalVisitClock(row, { step, revision: 3 + i, ...(step === 'checkout' ? { confirmCheckout: true } : {}) },
      owner, base + [0, 8, 9, 20][i] * minute);
    if (!next) throw new Error('Invalid clock fixture: ' + step);
    row.intake_context = next.next;
  });
  row.intake_context = { ...row.intake_context, ...protectedVisitNoticePatch(row.intake_context, 'checkout', 7) };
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
const project = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), maybeSingle: vi.fn() };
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
    expect(await readOperationalLifecycleReadiness(reference, owner, true)).toEqual({
      readiness: 'disabled', revision: 7, delivery: 'disabled',
    });
    expect(operations.limit).not.toHaveBeenCalled();
    vi.stubEnv(flag, 'false');
    expect(await readOperationalLifecycleReadiness(reference, owner, true)).toEqual({
      readiness: 'prepared', revision: 7, delivery: 'disabled',
    });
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
    expect(await readOperationalLifecycleReadiness(reference, owner, true)).toEqual({
      readiness: 'already_accepted', revision: 7, delivery: 'disabled',
    });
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
