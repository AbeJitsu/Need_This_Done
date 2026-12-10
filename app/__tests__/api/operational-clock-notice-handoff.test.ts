import { createHash } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  admin: vi.fn(), auth: vi.fn(), from: vi.fn(), getUserById: vi.fn(), send: vi.fn(), after: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('next/server', async importOriginal => ({
  ...await importOriginal<typeof import('next/server')>(), after: mocks.after,
}));
vi.mock('@/lib/api-auth', () => ({ verifyAdmin: mocks.admin, verifyAuth: mocks.auth }));
vi.mock('@/lib/supabase', () => ({ getSupabaseAdmin: () => ({
  from: mocks.from, auth: { admin: { getUserById: mocks.getUserById } },
}) }));
vi.mock('@/lib/transactional-email-service', () => ({ sendDurableTransactionalEmail: mocks.send }));

import { POST } from '@/app/api/visit-requests/owner/clock/[reference]/route';
import { GET as getReceipt } from '@/app/api/visit-requests/operational/receipt/[reference]/route';
import { customerVisitLoginPath, visitLoginDestination, visitReceiptPath } from '@/lib/visit-receipt-link';
import { prepareTestMeteredOffer, snapshotTestMeteredConsent } from '@/lib/visit-billing-consent';
import { initialVisitWorkflow } from '@/lib/visit-workflow';

const id = (i: number) => '00000000-0000-4000-8000-00000000000' + i;
const reference = id(1), owner = id(2), customer = id(3);
const origin = 'http://localhost:3000';
const email = 'customer@example.invalid';

afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); vi.resetAllMocks(); });

it('hands a committed clock milestone to the fake inbox with only its private appointment link', async () => {
  for (const [key, value] of Object.entries({
    ENV_TARGET: 'local', VERCEL_ENV: 'preview', NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321',
    NEXT_PUBLIC_SITE_URL: origin, OFFLINE_ASSEMBLY_PROOF: 'true', VISIT_REQUEST_TEST_MODE: 'true',
    SKIP_EMAILS: 'true', TRANSACTIONAL_RESEND_PROVIDER: 'fake', STRIPE_INVOICE_PROVIDER: 'disabled',
    CALMER_OPERATIONAL_VISIT_CLOCK_ENABLED: 'true', CALMER_OPERATIONAL_VISIT_LIFECYCLE_SIMULATION_ENABLED: 'true',
    CALMER_OPERATIONAL_VISIT_CLOCK_NOTICE_SIMULATION_ENABLED: 'true', CALMER_OPERATIONAL_VISIT_RECEIPT_ENABLED: 'true',
    CALMER_REQUEST_PILOT_OWNER_ID: owner, CALMER_LOCAL_TEST_CARD_EVIDENCE_VISIT_ID: reference,
    CALMER_LOCAL_TEST_CARD_EVIDENCE_USER_ID: customer,
  })) vi.stubEnv(key, value);
  vi.useFakeTimers({ toFake: ['Date'] });
  const now = Date.parse('2026-12-09T15:00:00Z');
  vi.setSystemTime(now);
  const start = new Date(now - 600_000).toISOString();
  const end = new Date(now + 3_600_000).toISOString();
  const goals = 'An ordinary visit';
  const booking = id(4);
  const offer = prepareTestMeteredOffer(
    { estimateMinutes: { travel: 8, work: 30 }, capMinutes: { travel: 10, work: 40 } },
    { revision: 2, scope: goals, start, end },
  );
  const agreement = snapshotTestMeteredConsent(offer, { agreementId: id(5), userId: customer, consentedAt: start });
  let row = {
    id: reference, user_id: customer, email, updated_at: start, visit_change_request: null,
    visit_scheduled_start: start, visit_scheduled_end: end,
    intake_context: {
      kind: 'visit_request', requestMode: 'operational_visit_v1', operationalBookingPaymentMode: 'no_charge', goals,
      workflow: { ...initialVisitWorkflow(start), state: 'accepted', revision: 3 },
      timeSuggestion: { id: booking, start, end, date: '2026-12-09', time: '09:50', reply: 'works' },
      customerBookedSuggestionId: booking, billingApprovalRevision: 2,
      meteredBillingOffer: offer, meteredBillingConsentHistory: [agreement],
    },
  };
  const ledger = new Map<string, unknown>();
  const callbacks: Array<() => Promise<void>> = [];
  mocks.after.mockImplementation(callback => { callbacks.push(callback); });
  mocks.admin.mockResolvedValue({ user: { id: owner } });
  mocks.getUserById.mockResolvedValue({ data: { user: { id: customer, email, email_confirmed_at: start } } });
  mocks.from.mockImplementation((table: string) => {
    let ledgerKey = '';
    const query = {
      select: () => query, is: () => query,
      eq: (field: string, value: string) => { if (field === 'idempotency_key') ledgerKey = value; return query; },
      maybeSingle: async () => ({ data: row }),
      update: (patch: Partial<typeof row>) => { row = { ...row, ...patch }; return query; },
      limit: async () => ({ data: ledger.has(ledgerKey) ? [ledger.get(ledgerKey)] : [] }),
    };
    expect(['projects', 'provider_operations']).toContain(table);
    return query;
  });
  mocks.send.mockImplementation(async message => {
    const key = message.operationKey;
    const providerRef = 'fake-resend-' + key;
    ledger.set(key, { idempotency_key: key, status: 'succeeded', provider_reference: providerRef, request_metadata: {
      domain_reference: key, recipient_hash: createHash('sha256').update(email).digest('hex'), subject: message.subject,
    } });
    return providerRef;
  });
  const runClock = (revision: number, step: 'depart' | 'arrive' | 'with_customer' | 'checkout') => POST(
    new Request(origin + '/api/visit-requests/owner/clock/' + reference, {
      method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ revision, step, ...(step === 'checkout' ? { confirmCheckout: true } : {}) }),
    }), { params: Promise.resolve({ reference }) },
  );

  expect((await runClock(3, 'depart')).status).toBe(200);
  expect(callbacks).toHaveLength(1);
  expect(mocks.send).not.toHaveBeenCalled();
  await callbacks[0]();
  await callbacks[0](); // Replayed callback uses the original durable receipt, not another send.
  expect(mocks.send).toHaveBeenCalledOnce();
  const message = mocks.send.mock.calls[0][0];
  expect(message).toMatchObject({
    to: email, operationKey: 'visit-v2-ordinary-offline:' + reference + ':4:depart:customer',
  });
  expect(message.text).toContain(origin + '/my-visits?visit=' + reference);
  expect(message.text).not.toContain('/track/');
  expect(message.text).not.toContain('/admin/');

  vi.setSystemTime(now + 8 * 60_000);
  expect((await runClock(4, 'arrive')).status).toBe(200);
  expect(callbacks).toHaveLength(2);
  vi.setSystemTime(now + 9 * 60_000);
  expect((await runClock(5, 'with_customer')).status).toBe(200);
  expect(callbacks).toHaveLength(2);
  await callbacks[1](); // Arrival is stale; the callback must not mail an old state.
  expect(mocks.send).toHaveBeenCalledOnce();

  vi.setSystemTime(now + 20 * 60_000);
  expect((await runClock(6, 'checkout')).status).toBe(200);
  expect(callbacks).toHaveLength(3);
  await callbacks[2]();
  const checkoutMessage = mocks.send.mock.calls[1][0];
  const receiptPath = visitReceiptPath(reference);
  if (!receiptPath) throw new Error('Missing receipt destination');
  expect(checkoutMessage).toMatchObject({
    to: email, operationKey: 'visit-v2-ordinary-offline:' + reference + ':7:checkout:customer',
  });
  const emailedLink = checkoutMessage.text.split(/\s+/).find((piece: string) => piece === origin + receiptPath);
  expect(emailedLink).toBe(origin + receiptPath);
  const destination = new URL(emailedLink!);
  const requestedPath = destination.pathname + destination.search;
  const loginUrl = new URL(customerVisitLoginPath(receiptPath), origin);
  expect(visitLoginDestination(loginUrl.searchParams.get('next'))).toBe(requestedPath);
  const receiptReference = destination.searchParams.get('receipt') ?? '';
  const openReceipt = () => getReceipt(new Request(origin + '/api/visit-requests/operational/receipt/' + receiptReference),
    { params: Promise.resolve({ reference: receiptReference }) });
  mocks.auth.mockResolvedValueOnce({ user: { id: id(6), email, email_confirmed_at: start } });
  expect((await openReceipt()).status).toBe(404);
  mocks.auth.mockResolvedValueOnce({ user: { id: customer, email, email_confirmed_at: start } });
  const linked = await openReceipt();
  expect(linked.status).toBe(200);
  expect(await linked.json()).toMatchObject({ outcome: 'completed', revision: 7, travelMinutes: 8, onSiteMinutes: 12,
    totalCents: 2000, payment: 'not_collected', tipAllowed: false });
});
