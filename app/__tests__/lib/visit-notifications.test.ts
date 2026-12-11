import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { send } = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/visit-request-test-mode', () => ({
  visitRequestTestEnabled: () => true,
  visitBillingConsentTestEnabled: () => process.env.VISIT_BILLING_CONSENT_TEST_MODE === 'true',
}));
vi.mock('@/lib/transactional-email-service', () => ({ sendDurableTransactionalEmail: send }));
import { issueTestTracking } from '@/lib/visit-tracking';
import { prepareOperationalOwnerRequestAlert, simulateOperationalRequestStatusNotice, savedRequestNoticeKey, savedRequestNoticeRecovery, replaySavedRequestNotice, prepareSavedRequestEmail, commitPreparedRequestStatus, prepareConfiguredVisitNotice, prepareRequestStatusIssuance, prepareSavedRequestCustomerNotice, prepareSavedRequestOwnerNotice, sendVisitTestNotifications } from '@/lib/visit-notifications';

const reference = '00000000-0000-4000-8000-000000000001';
const email = 'example@example.invalid';
const fixture = issueTestTracking();
const trackingCapability = { token: fixture.token, arrivalTracking: fixture.record };
const trackingPath = '/visit#' + reference + '.' + fixture.token;

describe('visit delivery boundary', () => {
  beforeEach(() => {
    send.mockReset().mockResolvedValue('fake-resend-message');
    vi.stubEnv('TRANSACTIONAL_RESEND_PROVIDER', 'fake');
    vi.stubEnv('OFFLINE_ASSEMBLY_PROOF', 'true');
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'http://localhost:3100');
  });
  afterEach(() => vi.unstubAllEnvs());

  it('sends rendered HTML and plain text to the fake durable adapter', async () => {
    expect(await sendVisitTestNotifications({ reference, email, event: 'arrived', trackingCapability })).toBe('simulated');
    expect(send).toHaveBeenCalledWith(expect.objectContaining({
      to: email, subject: '[Test] Your visit has started',
      operationKey: 'visit-test:' + reference + ':arrived:customer',
      html: expect.stringContaining(trackingPath), text: expect.stringContaining(trackingPath),
    }));
  });

  it('uses a distinct key for a later schedule change, and reports a canceled visit', async () => {
    for (const revision of [4, 4, 5]) expect(await sendVisitTestNotifications({ reference, email, event: 'rescheduled', revision })).toBe('simulated');
    expect(await sendVisitTestNotifications({ reference, email, event: 'canceled', revision: 6 })).toBe('simulated');
    expect(send.mock.calls.map(([input]) => input.operationKey)).toEqual(
      ['rescheduled-4', 'rescheduled-4', 'rescheduled-5', 'canceled'].map(event => 'visit-test:' + reference + ':' + event + ':customer'),
    );
  });

  it('does not attempt live sends, real recipients, or an arrival notice without its link', async () => {
    expect(await sendVisitTestNotifications({ reference, email, event: 'arrived' })).toBe('failed');
    expect(await sendVisitTestNotifications({ reference, email: 'customer@example.com', event: 'arrived', trackingCapability })).toBe('disabled');
    vi.stubEnv('TRANSACTIONAL_RESEND_PROVIDER', 'live');
    expect(await sendVisitTestNotifications({ reference, email, event: 'arrived', trackingCapability })).toBe('disabled');
    expect(send).not.toHaveBeenCalled();
  });

  it('does not use a status-only capability for an arrival notice', async () => {
    expect(await sendVisitTestNotifications({ reference, email, event: 'arrived',
      trackingCapability: { token: fixture.token, tracking: fixture.record } })).toBe('failed');
    expect(send).not.toHaveBeenCalled();
  });

  it('does not prepare a fake notice linking to the hosted site', async () => {
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://needthisdone.com');
    expect(await sendVisitTestNotifications({ reference, email, event: 'arrived', trackingCapability })).toBe('disabled');
    expect(send).not.toHaveBeenCalled();
  });

  it('requires the test billing gate and links only to the private receipt', async () => {
    vi.stubEnv('VISIT_BILLING_CONSENT_TEST_MODE', 'false');
    expect(await sendVisitTestNotifications({ reference, email, event: 'receipt' })).toBe('disabled');
    expect(send).not.toHaveBeenCalled();
    vi.stubEnv('VISIT_BILLING_CONSENT_TEST_MODE', 'true');
    expect(await sendVisitTestNotifications({ reference: 'https://outside.invalid', email, event: 'receipt' })).toBe('failed');
    expect(await sendVisitTestNotifications({ reference, email: 'outside@example.com', event: 'receipt' })).toBe('disabled');
    expect(await sendVisitTestNotifications({ reference, email, event: 'receipt' })).toBe('simulated');
    const link = 'http://localhost:3100/my-visits#receipt-' + reference;
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(expect.objectContaining({
      to: email, subject: '[Test] Your receipt is ready',
      operationKey: 'visit-test:' + reference + ':receipt:customer',
      html: expect.stringContaining(link), text: expect.stringContaining(link),
    }));
    for (const body of [send.mock.calls[0][0].text, send.mock.calls[0][0].html]) {
      expect(body).not.toMatch(/\$100|\$0\.00|\/visit#/);
    }
  });

  it('returns a fake delivery failure to its caller', async () => {
    send.mockRejectedValueOnce(new Error('synthetic provider failure'));
    expect(await sendVisitTestNotifications({ reference, email, event: 'arrived', trackingCapability })).toBe('failed');
  });
});

describe('configured appointment notice preparation', () => {
  it('plans separate customer and owner notices without sending either', () => {
    const saved = issueTestTracking();
    const input = { reference, event: 'request_received' as const,
      trackingCapability: { token: saved.token, tracking: saved.record } };
    const plan = prepareConfiguredVisitNotice(input, 'https://needthisdone.com');
    expect(plan).toEqual([
      { audience: 'customer', template: 'customer_received',
        links: { tracking: 'https://needthisdone.com/visit#' + reference + '.' + saved.token },
        operationKey: 'visit-v2:' + reference + ':request_received:customer' },
      { audience: 'owner', template: 'owner_request',
        links: { review: 'https://needthisdone.com/admin/operations#visit-' + reference },
        operationKey: 'visit-v2:' + reference + ':request_received:owner' },
    ]);
    expect(prepareConfiguredVisitNotice({ ...input, event: 'metered_arrived' }, 'https://needthisdone.com')).toBeNull();
    expect(prepareConfiguredVisitNotice(input, 'http://needthisdone.com')).toBeNull();
    expect(prepareConfiguredVisitNotice(input, 'https://needthisdone.com/?next=bad')).toBeNull();
  });

  it('accepts only the distinct arrival capability for the timer notice', () => {
    const saved = issueTestTracking();
    const plan = prepareConfiguredVisitNotice({ reference, event: 'metered_arrived',
      trackingCapability: { token: saved.token, arrivalTracking: saved.record } }, 'https://needthisdone.com');
    expect(plan).toHaveLength(1);
    expect(plan?.[0]).toMatchObject({ audience: 'customer', template: 'customer_metered_arrived' });
  });
});

describe('saved operational request notice', () => {
  it('prepares only an owner sign-in link when the request intent is saved', () => {
    const savedContext = { kind: 'visit_request', requestMode: 'request_only_pilot',
      workflow: { revision: 0, state: 'received', events: [{ state: 'received', at: '2026-12-08T12:00:00Z', actor: 'intake' }] },
      operationalRequestNotice: { version: 1, revision: 0, event: 'request_received', delivery: 'disabled', audiences: ['customer', 'owner'] } };
    expect(prepareSavedRequestOwnerNotice({ reference, savedContext }, 'https://needthisdone.com')).toEqual({
      audience: 'owner', template: 'owner_request',
      links: { review: 'https://needthisdone.com/admin/operations#visit-' + reference },
      operationKey: 'visit-v2:' + reference + ':request_received:owner',
    });
    expect(prepareSavedRequestOwnerNotice({ reference, savedContext: { ...savedContext, operationalRequestNotice: undefined } }, 'https://needthisdone.com')).toBeNull();
    expect(prepareSavedRequestOwnerNotice({ reference, savedContext: { ...savedContext, requestMode: 'request_only_rehearsal' } }, 'https://needthisdone.com')).toBeNull();
  });
});

describe('initial operational customer status handoff', () => {
  it('requires a committed digest and refuses replacing an existing capability', () => {
    const site = 'https://needthisdone.com';
    const savedContext = { kind: 'visit_request', requestMode: 'request_only_pilot',
      workflow: { revision: 0, state: 'received', events: [{ state: 'received', at: '2026-12-08T12:00:00Z', actor: 'intake' }] },
      operationalRequestNotice: { version: 1, revision: 0, event: 'request_received', delivery: 'disabled', audiences: ['customer', 'owner'] } };
    const issued = prepareRequestStatusIssuance({ reference, savedContext }, site);
    expect(issued).not.toBeNull();
    if (!issued) throw new Error('Missing issuance');
    expect(JSON.stringify(issued.patch)).not.toContain(issued.token);
    expect(prepareSavedRequestCustomerNotice({ reference, savedContext, token: issued.token }, site)).toBeNull();
    const committed = { ...savedContext, ...issued.patch };
    expect(prepareSavedRequestCustomerNotice({ reference, savedContext: committed, token: issued.token }, site)).toMatchObject({
      audience: 'customer', template: 'customer_received', links: { tracking: site + '/visit#' + reference + '.' + issued.token },
    });
    expect(prepareRequestStatusIssuance({ reference, savedContext: committed }, site)).toBeNull();
    expect(prepareSavedRequestCustomerNotice({ reference, savedContext: committed, token: 'a'.repeat(43) }, site)).toBeNull();
  });
});

describe('atomic customer status handoff', () => {
  const savedContext = { kind: 'visit_request', requestMode: 'request_only_pilot',
    workflow: { revision: 0, state: 'received', events: [{ state: 'received', at: '2026-12-08T12:00:00Z', actor: 'intake' }] },
    operationalRequestNotice: { version: 1, revision: 0, event: 'request_received', delivery: 'disabled', audiences: ['customer', 'owner'] } };
  const input = { reference, savedContext, rowVersion: '2026-12-08T12:00:00Z' };
  const site = 'https://needthisdone.com';
  it('returns a notice only after matching committed readback', async () => {
    const save = vi.fn(async (change: { patch: object }) => ({ reference, savedContext: { ...savedContext, ...change.patch } }));
    expect(await commitPreparedRequestStatus(input, site, save)).toMatchObject({ audience: 'customer', template: 'customer_received' });
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ reference, expectedContext: savedContext, expectedRowVersion: input.rowVersion }));
  });
  it('does not dispatch or expose a link on conflict, lost response or stale readback', async () => {
    send.mockClear();
    expect(await commitPreparedRequestStatus(input, site, async () => null)).toBeNull();
    expect(await commitPreparedRequestStatus(input, site, async () => { throw new Error('lost response'); })).toBeNull();
    expect(await commitPreparedRequestStatus(input, site, async () => ({ reference, savedContext }))).toBeNull();
    expect(send).not.toHaveBeenCalled();
  });
});

describe('rendered operational request email handoff', () => {
  it('requires the intended recipient and saved token, with separate owner content', async () => {
    send.mockClear();
    const site = 'https://needthisdone.com';
    const fixture = issueTestTracking();
    const savedContext = { kind: 'visit_request', requestMode: 'request_only_pilot',
      workflow: { revision: 0, state: 'received', events: [{ state: 'received', at: '2026-12-08T12:00:00Z', actor: 'intake' }] },
      operationalRequestNotice: { version: 1, revision: 0, event: 'request_received', delivery: 'disabled', audiences: ['customer', 'owner'] },
      tracking: fixture.record };
    const input = { reference, savedContext, customerEmail: email, ownerEmail: 'owner@example.invalid', token: fixture.token };
    const owner = await prepareSavedRequestEmail({ ...input, audience: 'owner' }, site);
    const customer = await prepareSavedRequestEmail({ ...input, audience: 'customer' }, site);
    expect(owner).toMatchObject({ to: 'owner@example.invalid', operationKey: 'visit-v2:' + reference + ':request_received:owner' });
    expect(owner?.html).not.toContain(fixture.token);
    expect(customer).toMatchObject({ to: email, operationKey: 'visit-v2:' + reference + ':request_received:customer' });
    expect(customer?.html).toContain(fixture.token);
    expect(await prepareSavedRequestEmail({ ...input, audience: 'customer', token: undefined }, site)).toBeNull();
    expect(await prepareSavedRequestEmail({ ...input, audience: 'owner', ownerEmail: undefined }, site)).toBeNull();
    expect(send).not.toHaveBeenCalled();
  });
});

describe('new request durable replay', () => {
  it('uses distinct audience keys and fails closed on missing capability or live configuration', async () => {
    send.mockReset().mockResolvedValue('fake-acceptance');
    vi.stubEnv('TRANSACTIONAL_RESEND_PROVIDER', 'fake');
    vi.stubEnv('OFFLINE_ASSEMBLY_PROOF', 'true');
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'http://localhost:3100');
    try {
      const cap = issueTestTracking();
      const savedContext = { kind: 'visit_request', requestMode: 'request_only_pilot',
        workflow: { revision: 0, state: 'received', events: [{ state: 'received', at: '2026-12-08T12:00:00Z', actor: 'intake' }] },
        operationalRequestNotice: { version: 1, revision: 0, event: 'request_received', delivery: 'disabled', audiences: ['customer', 'owner'] },
        tracking: cap.record };
      const input = { reference, savedContext, customerEmail: email };
      expect(await replaySavedRequestNotice({ ...input, audience: 'customer' })).toBe('needs_review');
      expect(await replaySavedRequestNotice({ ...input, audience: 'owner' })).toBe('simulated');
      expect(await replaySavedRequestNotice({ ...input, audience: 'customer', token: cap.token })).toBe('simulated');
      expect(send.mock.calls.map(([payload]) => payload.operationKey)).toEqual([
        'visit-v2:' + reference + ':request_received:owner', 'visit-v2:' + reference + ':request_received:customer',
      ]);
      expect(send.mock.calls[0][0].html).not.toContain(cap.token);
      expect(send.mock.calls[1][0].html).toContain(cap.token);
      send.mockRejectedValueOnce(new Error('acceptance uncertain'));
      expect(await replaySavedRequestNotice({ ...input, audience: 'customer', token: cap.token })).toBe('needs_review');
      vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://needthisdone.com');
      expect(await replaySavedRequestNotice({ ...input, audience: 'owner' })).toBe('disabled');
      vi.stubEnv('TRANSACTIONAL_RESEND_PROVIDER', 'live');
      expect(await replaySavedRequestNotice({ ...input, audience: 'owner' })).toBe('disabled');
      expect(send).toHaveBeenCalledTimes(3);
    } finally { vi.unstubAllEnvs(); }
  });
});

describe('saved request notice recovery', () => {
  const savedContext = {
    kind: 'visit_request', requestMode: 'request_only_pilot',
    workflow: { revision: 0, state: 'received', events: [{ state: 'received', at: '2026-12-08T12:00:00Z', actor: 'intake' }] },
    operationalRequestNotice: { version: 1, revision: 0, event: 'request_received', delivery: 'disabled', audiences: ['customer', 'owner'] },
  };
  const ownerKey = savedRequestNoticeKey(reference, 'owner');
  const customerKey = savedRequestNoticeKey(reference, 'customer');
  const verified = (key: string) => ({ idempotency_key: key, status: 'succeeded', provider_reference: 'fake-resend-' + key });

  it('reads independent fake acceptance and flags a saved digest without customer delivery', () => {
    expect(savedRequestNoticeRecovery({ reference, savedContext, operations: [] }))
      .toEqual({ owner: 'not_started', customer: 'not_started' });
    const staged = { ...savedContext, tracking: issueTestTracking().record };
    expect(savedRequestNoticeRecovery({ reference, savedContext: staged, operations: [verified(ownerKey)] }))
      .toEqual({ owner: 'simulated', customer: 'needs_review' });
    expect(savedRequestNoticeRecovery({ reference, savedContext: staged, operations: [verified(ownerKey), verified(customerKey)] }))
      .toEqual({ owner: 'simulated', customer: 'simulated' });
  });

  it('fails closed for expired links, unverified acceptance, and non-pilot requests', () => {
    const expired = { ...fixture.record, expiresAt: '2020-01-01T00:00:00Z' };
    expect(savedRequestNoticeRecovery({ reference, savedContext: { ...savedContext, tracking: expired }, operations: [
      { ...verified(ownerKey), status: 'pending' }, verified(customerKey),
    ] })).toEqual({ owner: 'needs_review', customer: 'needs_review' });
    expect(savedRequestNoticeRecovery({ reference, savedContext: { ...savedContext, requestMode: 'other' }, operations: [] })).toBeNull();
  });
});

describe('ordinary intake to simulated customer status delivery', () => {
  it('delivers only on saved readback, without exposing or rotating the status capability', async () => {
    send.mockReset().mockResolvedValue('fake-acceptance');
    for (const [key, value] of Object.entries({
      ENV_TARGET: 'local', VISIT_REQUEST_TEST_MODE: 'true', NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321',
      NEXT_PUBLIC_SITE_URL: 'http://localhost:3100', OFFLINE_ASSEMBLY_PROOF: 'true',
      SKIP_EMAILS: 'true', TRANSACTIONAL_RESEND_PROVIDER: 'fake', STRIPE_INVOICE_PROVIDER: 'disabled',
    })) vi.stubEnv(key, value);
    try {
      const savedContext = { kind: 'visit_request', requestMode: 'operational_visit_v1',
        workflow: { revision: 0, state: 'received', events: [{ state: 'received', at: '2026-12-08T12:00:00Z', actor: 'intake' }] },
        operationalRequestNotice: { version: 1, revision: 0, event: 'request_received', delivery: 'disabled', audiences: ['customer', 'owner'] } };
      const input = { reference, savedContext, savedEmail: email, rowVersion: '2026-12-08T12:00:00Z' };
      const save = vi.fn<Parameters<typeof simulateOperationalRequestStatusNotice>[1]>();
      save.mockResolvedValueOnce(null);
      expect(await simulateOperationalRequestStatusNotice(input, save)).toBe('needs_review');
      expect(send).not.toHaveBeenCalled();
      save.mockImplementationOnce(async change => ({ reference, savedContext: { ...savedContext, ...change.patch } }));
      expect(await simulateOperationalRequestStatusNotice(input, save)).toBe('simulated');
      const [payload] = send.mock.calls[0];
      expect(payload).toMatchObject({ to: email, operationKey: savedRequestNoticeKey(reference, 'customer') });
      expect(payload.html).toContain('http://localhost:3100/visit#' + reference);
      const committed = { ...savedContext, ...save.mock.calls[1][0].patch };
      expect(await simulateOperationalRequestStatusNotice({ ...input, savedContext: committed }, save)).toBe('needs_review');
      expect(await simulateOperationalRequestStatusNotice({ ...input, savedContext: { ...savedContext, requestMode: 'request_only_pilot' } }, save)).toBe('needs_review');
      expect(await simulateOperationalRequestStatusNotice({ ...input, savedEmail: 'person@example.com' }, save)).toBe('disabled');
      vi.stubEnv('TRANSACTIONAL_RESEND_PROVIDER', 'disabled');
      expect(await simulateOperationalRequestStatusNotice(input, save)).toBe('disabled');
      expect(save).toHaveBeenCalledTimes(2);
      expect(send).toHaveBeenCalledTimes(1);
    } finally { vi.unstubAllEnvs(); }
  });
});

it('prepares a minimal owner alert for a saved ordinary intake and verified configured mailbox', async () => {
  const savedContext = { kind: 'visit_request', requestMode: 'operational_visit_v1',
    workflow: { revision: 0, state: 'received', events: [{ state: 'received', at: '2026-12-09T23:00:00Z', actor: 'intake' }] },
    operationalRequestNotice: { version: 1, revision: 0, event: 'request_received', delivery: 'disabled', audiences: ['customer', 'owner'] },
    goals: 'PRIVATE CUSTOMER DETAILS' };
  const input = { reference, savedContext, verifiedOwnerEmail: 'Owner@example.org', configuredOwnerEmail: 'owner@example.org' };
  const site = 'https://needthisdone.com';
  const email = await prepareOperationalOwnerRequestAlert(input, site);
  expect(email).toMatchObject({ to: 'owner@example.org', subject: 'A visit request needs review',
    operationKey: savedRequestNoticeKey(reference, 'owner') });
  expect(email?.text).toContain(site + '/admin/operations/visit-requests/' + reference);
  expect(email?.html).toContain(site + '/admin/operations/visit-requests/' + reference);
  expect(email?.html).not.toContain('PRIVATE CUSTOMER DETAILS');
  expect(await prepareOperationalOwnerRequestAlert({ ...input, reference: '../../outside' }, site)).toBeNull();
  expect(await prepareOperationalOwnerRequestAlert({ ...input, verifiedOwnerEmail: 'other@example.org' }, site)).toBeNull();
  expect(await prepareOperationalOwnerRequestAlert({ ...input, savedContext: { ...savedContext, requestMode: 'request_only_pilot' } }, site)).toBeNull();
  expect(await prepareOperationalOwnerRequestAlert({ ...input, savedContext: {
    ...savedContext, workflow: { ...savedContext.workflow, revision: 1, state: 'under_review' },
  } }, site)).toBeNull();
});
