import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { send } = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/visit-request-test-mode', () => ({
  visitRequestTestEnabled: () => true,
  visitBillingConsentTestEnabled: () => process.env.VISIT_BILLING_CONSENT_TEST_MODE === 'true',
}));
vi.mock('@/lib/transactional-email-service', () => ({ sendDurableTransactionalEmail: send }));
import { issueTestTracking } from '@/lib/visit-tracking';
import { sendVisitTestNotifications } from '@/lib/visit-notifications';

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
