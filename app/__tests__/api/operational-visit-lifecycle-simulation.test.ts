import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { simulateOperationalVisitLifecycleNotice } from '@/lib/operational-visit-lifecycle-simulation';
const { verifyAdmin, db, send } = vi.hoisted(() => ({ verifyAdmin: vi.fn(), db: vi.fn(), send: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/api-auth', () => ({ verifyAdmin }));
vi.mock('@/lib/supabase', () => ({ getSupabaseAdmin: db }));
vi.mock('@/lib/transactional-email-service', () => ({ sendDurableTransactionalEmail: send }));
import { POST } from '@/app/api/visit-requests/owner/lifecycle-delivery/[reference]/simulate/route';

const owner = '00000000-0000-4000-8000-000000000002';
const reference = '00000000-0000-4000-8000-000000000001';
const customer = '00000000-0000-4000-8000-000000000003';
const origin = 'http://127.0.0.1:3000';
const to = 'customer@example.invalid';
const key = 'visit-v2-ordinary-offline:' + reference + ':1:quote_ready:customer';
const fake = 'fake-resend-' + key;
const subject = '[Test] Your visit quote is ready';
const url = origin + '/api/visit-requests/owner/lifecycle-delivery/' + reference + '/simulate';
const req = (source = origin) => new Request(url, { method: 'POST', headers: { origin: source } });
const params = { params: Promise.resolve({ reference }) };
const context = { kind: 'visit_request', requestMode: 'operational_visit_v1', workflow: { revision: 1 },
  protectedNoticeIntents: [{ revision: 1, event: 'quote_ready', template: 'customer_quote_ready', delivery: 'disabled' }] };
const q = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), maybeSingle: vi.fn(), limit: vi.fn() };
const account = vi.fn();
const row = { user_id: customer, email: to, intake_context: context };
const ledger = { idempotency_key: key, status: 'succeeded', provider_reference: fake, request_metadata: {
  domain_reference: key, subject, recipient_hash: createHash('sha256').update(to).digest('hex'),
} };

describe('ordinary lifecycle simulation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    for (const [name, value] of Object.entries({
      CALMER_OPERATIONAL_VISIT_LIFECYCLE_SIMULATION_ENABLED: 'true', ENV_TARGET: 'local', VISIT_REQUEST_TEST_MODE: 'true',
      NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321', NEXT_PUBLIC_SITE_URL: origin, OFFLINE_ASSEMBLY_PROOF: 'true',
      TRANSACTIONAL_RESEND_PROVIDER: 'fake', SKIP_EMAILS: 'true', CALMER_REQUEST_PILOT_OWNER_ID: owner,
    })) vi.stubEnv(name, value);
    verifyAdmin.mockResolvedValue({ user: { id: owner } });
    account.mockResolvedValue({ data: { user: { id: customer, email: to, email_confirmed_at: '2026-12-09' } } });
    q.maybeSingle.mockResolvedValue({ data: row });
    q.limit.mockResolvedValue({ data: [] });
    db.mockReturnValue({ from: () => q, auth: { admin: { getUserById: account } } });
    send.mockResolvedValue(fake);
  });
  afterEach(() => vi.unstubAllEnvs());
  it('does not read or dispatch on hosted or live configuration, or from a different origin', async () => {
    vi.stubEnv('ENV_TARGET', 'cloud');
    expect((await POST(req(), params)).status).toBe(404);
    vi.stubEnv('ENV_TARGET', 'local');
    vi.stubEnv('TRANSACTIONAL_RESEND_PROVIDER', 'live');
    expect((await POST(req(), params)).status).toBe(404);
    vi.stubEnv('TRANSACTIONAL_RESEND_PROVIDER', 'fake');
    expect((await POST(req('http://example.com'), params)).status).toBe(404);
    expect(db).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });
  it('renders and dispatches a saved ordinary notice to a verified fake inbox under a separate ledger key', async () => {
    q.limit.mockResolvedValueOnce({ data: [] }).mockResolvedValueOnce({ data: [ledger] });
    const response = await POST(req(), params);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ outcome: 'simulated', delivery: 'simulated_only' });
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ subject, to, operationKey: key, domainReference: key, projectId: reference,
      text: expect.stringContaining(origin + '/my-visits#') }));
    expect(send.mock.calls[0][0].html).not.toContain('/visit#');
  });
  it('checks the saved checkout event against the matching fake delivery record', async () => {
    const checkoutKey = 'visit-v2-ordinary-offline:' + reference + ':5:checkout:customer';
    const checkoutSubject = '[Test] How did the visit go?';
    const checkoutProviderRef = 'fake-resend-' + checkoutKey;
    const checkoutContext = { ...context, workflow: { revision: 5 }, protectedNoticeIntents: [
      ...context.protectedNoticeIntents,
      { revision: 5, event: 'checkout', template: 'customer_feedback_ready', delivery: 'disabled' },
    ] };
    const checkoutLedger = { ...ledger, idempotency_key: checkoutKey, provider_reference: checkoutProviderRef,
      request_metadata: { ...ledger.request_metadata, domain_reference: checkoutKey, subject: checkoutSubject } };
    q.maybeSingle.mockResolvedValue({ data: { ...row, intake_context: checkoutContext } });
    q.limit.mockResolvedValueOnce({ data: [] }).mockResolvedValueOnce({ data: [checkoutLedger] });
    send.mockResolvedValueOnce(checkoutProviderRef);
    expect((await POST(req(), params)).status).toBe(200);
    expect(send).toHaveBeenCalledWith(expect.objectContaining({
      subject: checkoutSubject, operationKey: checkoutKey, text: expect.stringContaining('Sign in to review your visit summary'),
    }));
    const sent = send.mock.calls[0][0];
    expect(sent.text).toContain(origin + '/my-visits?receipt=' + reference);
    expect(sent.html).not.toMatch(/\/visit(?:\/claim)?#|\/my-visits#visit-/);
  });
  it('does not report a new simulated delivery if the ledger readback is missing', async () => {
    const response = await POST(req(), params);
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ outcome: 'needs_review', delivery: 'simulated_only' });
    expect(send).toHaveBeenCalledTimes(1);
    expect(q.limit).toHaveBeenCalledTimes(2);
  });
  it('recognizes only a matching accepted fake ledger entry and does not auto retry ambiguous results', async () => {
    q.limit.mockResolvedValueOnce({ data: [ledger] });
    expect(await (await POST(req(), params)).json()).toEqual({ outcome: 'already_simulated', delivery: 'simulated_only' });
    q.limit.mockResolvedValueOnce({ data: [{ ...ledger, provider_reference: 'unexpected' }] });
    expect((await POST(req(), params)).status).toBe(409);
    expect(send).not.toHaveBeenCalled();
  });
  it('cannot send a real account address or an unmatched fake account or an old revision', async () => {
    q.maybeSingle.mockResolvedValueOnce({ data: { ...row, email: 'customer@example.com' } });
    expect((await POST(req(), params)).status).toBe(404);
    account.mockResolvedValueOnce({ data: { user: { id: customer, email: 'other@example.invalid', email_confirmed_at: 'yes' } } });
    expect((await POST(req(), params)).status).toBe(409);
    q.maybeSingle.mockResolvedValueOnce({ data: { ...row, intake_context: { ...context, workflow: { revision: 2 } } } });
    expect((await POST(req(), params)).status).toBe(409);
    expect(send).not.toHaveBeenCalled();
  });
});

describe('automatic clock notice destinations', () => {
  beforeEach(() => {
    for (const [name, value] of Object.entries({
      ENV_TARGET: 'local', VISIT_REQUEST_TEST_MODE: 'true', NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321',
      OFFLINE_ASSEMBLY_PROOF: 'true', TRANSACTIONAL_RESEND_PROVIDER: 'fake',
    })) vi.stubEnv(name, value);
  });
  afterEach(() => vi.unstubAllEnvs());

  it.each([
    ['depart', 'customer_on_the_way', '/my-visits?visit='],
    ['arrive', 'customer_arrival_account', '/my-visits?visit='],
    ['no_answer', 'customer_no_answer', '/my-visits?visit='],
    ['checkout', 'customer_feedback_ready', '/my-visits?receipt='],
  ] as const)('routes %s through its exact account destination', async (event, template, path) => {
    const sendFake = vi.fn().mockResolvedValue(null);
    const outcome = await simulateOperationalVisitLifecycleNotice({
      reference, siteUrl: origin, savedEmail: to, accountEmail: to, clockMilestone: event,
      context: { ...context, protectedNoticeIntents: [{ revision: 1, event, template, delivery: 'disabled' }] },
    }, { readLedger: async () => [], sendFake });
    expect(outcome).toBe('needs_review'); // fake acceptance intentionally unconfirmed
    const sent = sendFake.mock.calls[0][0];
    expect(sent.text).toContain(origin + path + reference);
    expect(sent.html).not.toMatch(/\/visit(?:\/claim)?#|\/my-visits#visit-/);
  });
});
