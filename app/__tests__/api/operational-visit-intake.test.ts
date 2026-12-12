import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  after: vi.fn(), alert: vi.fn(), customerNotice: vi.fn(), quota: vi.fn(), from: vi.fn(), insert: vi.fn(), select: vi.fn(), eq: vi.fn(),
  single: vi.fn(), maybeSingle: vi.fn(), verifyAdmin: vi.fn(), getUserById: vi.fn(), sendMail: vi.fn(),
}));
vi.mock('next/server', async importOriginal => ({ ...await importOriginal<typeof import('next/server')>(), after: mocks.after }));
vi.mock('@/lib/operational-owner-intake-alert', () => ({ dispatchOperationalOwnerIntakeAlert: mocks.alert }));
vi.mock('@/lib/operational-customer-intake-notice', () => ({ dispatchOperationalCustomerIntakeNotice: mocks.customerNotice }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase', () => ({ getSupabaseAdmin: () => ({ from: mocks.from, auth: { admin: { getUserById: mocks.getUserById } } }) }));
vi.mock('@/lib/api-auth', () => ({ verifyAdmin: mocks.verifyAdmin }));
vi.mock('@/lib/transactional-email-service', () => ({ sendDurableTransactionalEmail: mocks.sendMail }));
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: mocks.quota, RATE_LIMITS: { API_GENERAL: {} } }));

import { GET as readInbox } from '@/app/api/visit-requests/operational/owner/route';
import { POST } from '@/app/api/visit-requests/operational/route';
import { APPROVED_CLOUD_SUPABASE_URL } from '@/lib/request-only-staging-profile.mjs';

const origin = 'https://example.invalid';
const ownerId = '25453805-e449-48fe-abbc-8704b47b2348';
const reference = '8448665b-6227-4643-8d67-355bfd7a4e9a';
const fixture = { requestId: reference, categories: ['home'], goals: 'Organize a shelf',
  minutes: 25, date: '', block: 'Flexible', participation: 'Flexible', zip: '34442',
  name: 'Example Customer', email: 'CUSTOMER@example.invalid' };
const send = (body: object = fixture, options?: { site?: string; contentType?: string }) => POST(new Request(
  origin + '/api/visit-requests/operational', {
    method: 'POST', headers: { origin: options?.site ?? origin, 'content-type': options?.contentType ?? 'application/json' },
    body: JSON.stringify(body),
  },
));

beforeEach(() => {
  vi.resetAllMocks();
  for (const [key, value] of Object.entries({
    CALMER_OPERATIONAL_VISIT_OWNER_ALERT_ENABLED: 'false',
    CALMER_OPERATIONAL_VISIT_CUSTOMER_NOTICE_ENABLED: 'false',
    CALMER_OPERATIONAL_VISIT_CONTACT_ENABLED: 'false',
    CALMER_OPERATIONAL_VISIT_INTAKE_ENABLED: 'true', CALMER_REQUEST_PILOT_ENABLED: 'false',
    CALMER_REQUEST_PILOT_OWNER_ID: ownerId,
    ENV_TARGET: 'cloud', VERCEL_ENV: 'production', NEXT_PUBLIC_SITE_URL: origin,
    NEXT_PUBLIC_SUPABASE_URL: APPROVED_CLOUD_SUPABASE_URL, SKIP_CACHE: 'false',
    REDIS_URL: 'redis://example.invalid', CALMER_SERVICE_ZIPS: '34442',
  })) vi.stubEnv(key, value);
  mocks.quota.mockResolvedValue({ allowed: true });
  mocks.from.mockReturnValue({ insert: mocks.insert, select: mocks.select });
  mocks.insert.mockReturnValue({ select: mocks.select });
  mocks.select.mockReturnValue({ single: mocks.single, eq: mocks.eq });
  mocks.eq.mockReturnValue({ eq: mocks.eq, maybeSingle: mocks.maybeSingle });
  mocks.single.mockResolvedValue({ data: { id: reference } });
});
afterEach(() => vi.unstubAllEnvs());

describe('ordinary visit intake', () => {
  it.each([
    ['CALMER_OPERATIONAL_VISIT_INTAKE_ENABLED', ''], ['SKIP_CACHE', 'true'],
    ['REDIS_URL', ''], ['VERCEL_ENV', 'preview'], ['CALMER_REQUEST_PILOT_OWNER_ID', 'wrong'],
  ])('fails closed before persistence or quota with mismatched %s', async (key, value) => {
    vi.stubEnv(key, value);
    vi.stubEnv('CALMER_REQUEST_PILOT_ENABLED', 'true');
    expect((await send()).status).toBe(503);
    expect(mocks.from).not.toHaveBeenCalled();
    expect(mocks.quota).not.toHaveBeenCalled();
  });

  it('blocks cross-origin, malformed, oversized and over-quota requests before persistence', async () => {
    expect((await send(fixture, { site: 'https://other.invalid' })).status).toBe(403);
    expect((await send(fixture, { contentType: 'text/plain' })).status).toBe(415);
    expect((await send({ ...fixture, phone: '' })).status).toBe(400);
    expect((await send({ ...fixture, requestMode: 'request_only_pilot' })).status).toBe(400);
    expect((await send({ ...fixture, goals: 'x'.repeat(9000) })).status).toBe(413);
    vi.stubEnv('CALMER_SERVICE_ZIPS', 'bad-list');
    expect((await send()).status).toBe(503);
    mocks.quota.mockResolvedValueOnce({ allowed: true, unavailable: true });
    expect((await send()).status).toBe(503);
    mocks.quota.mockResolvedValueOnce({ allowed: false });
    expect((await send()).status).toBe(429);
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it('gates a versioned helper preference and fingerprints it without assigning anyone', async () => {
    vi.stubEnv('CALMER_OPERATIONAL_VISIT_HELPER_PREFERENCE_ENABLED', 'false');
    expect((await send({ ...fixture, providerPreference: 'Both' })).status).toBe(400);
    expect(mocks.insert).not.toHaveBeenCalled();
    vi.stubEnv('CALMER_OPERATIONAL_VISIT_HELPER_PREFERENCE_ENABLED', 'true');
    expect((await send({ ...fixture, providerPreference: 'Someone else' })).status).toBe(400);
    expect((await send({ ...fixture, providerPreference: { helper: 'Abe', version: 1 } })).status).toBe(400);
    expect(mocks.insert).not.toHaveBeenCalled();
    expect((await send({ ...fixture, providerPreference: 'Both' })).status).toBe(201);
    const written = mocks.insert.mock.calls[0][0];
    expect(written.intake_context).toMatchObject({
      providerPreference: { version: 1, helper: 'Both' }, estimatedMinutes: 25, workflow: { state: 'received' },
    });
    expect(written).not.toHaveProperty('visit_scheduled_start');
    expect(written.intake_context).not.toHaveProperty('assignedProvider');
    expect(mocks.after).not.toHaveBeenCalled();
    mocks.single.mockResolvedValue({ error: { code: '23505' } });
    mocks.maybeSingle.mockResolvedValue({ data: { id: reference, fingerprint: written.intake_context.submissionFingerprint } });
    expect((await send({ ...fixture, providerPreference: 'Both' })).status).toBe(200);
    expect((await send({ ...fixture, providerPreference: 'Andrea' })).status).toBe(409);
  });

  it('writes only intake and disabled notice intent, with a minimal unconfirmed receipt', async () => {
    const response = await send();
    expect(response.status).toBe(201);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(await response.json()).toEqual({ reference, status: 'received', appointmentConfirmed: false });
    expect(mocks.from.mock.calls).toEqual([['projects']]);
    expect(mocks.after).not.toHaveBeenCalled();
    const row = mocks.insert.mock.calls[0][0];
    expect(row).toMatchObject({
      id: reference, email: 'customer@example.invalid', service: 'visit-request',
      status: 'submitted', user_id: null, customer_id: null,
      intake_context: {
        requestMode: 'operational_visit_v1', workflow: { state: 'received', revision: 0 },
        operationalRequestNotice: { version: 1, revision: 0, event: 'request_received', delivery: 'disabled', audiences: ['customer', 'owner'] },
      },
    });
    expect(row).not.toHaveProperty('visit_claim_digest');
    expect(row).not.toHaveProperty('visit_scheduled_start');
    expect(row.intake_context).not.toHaveProperty('tracking');
    expect(row.intake_context).not.toHaveProperty('arrivalTracking');
  });

  it('accepts private contact data only on the gated operational path', async () => {
    const serviceAddress = '123 Example Lane';
    const phone = '+1 (202) 555-0100';
    const contact = { ...fixture, serviceAddress, phone, smsConsent: true };
    expect((await send(contact)).status).toBe(400);
    vi.stubEnv('CALMER_OPERATIONAL_VISIT_CONTACT_ENABLED', 'TRUE');
    expect((await send(contact)).status).toBe(400);
    vi.stubEnv('CALMER_OPERATIONAL_VISIT_CONTACT_ENABLED', 'true');
    expect((await send()).status).toBe(400);
    expect((await send({ ...contact, serviceAddress: '  ' })).status).toBe(400);
    expect((await send({ ...contact, phone: '' })).status).toBe(400);
    expect((await send({ ...contact, phone: '123' })).status).toBe(400);
    expect((await send({ ...contact, smsConsentVersion: 'client-supplied' })).status).toBe(400);
    expect(mocks.insert).not.toHaveBeenCalled();

    const response = await send(contact);
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ reference, status: 'received', appointmentConfirmed: false });
    expect(mocks.insert.mock.calls[0][0].intake_context).toMatchObject({
      serviceAddress, phone, smsConsent: true, smsConsentVersion: 'operational-visit-text-v1',
    });
    expect(mocks.after).not.toHaveBeenCalled();

    expect((await send({ ...fixture, serviceAddress })).status).toBe(201);
    expect(mocks.insert.mock.calls[1][0].intake_context).toMatchObject({
      serviceAddress, phone: null, smsConsent: false, smsConsentVersion: null,
    });
  });

  it('hands a saved out-of-area request to the pinned owner for review without confirming a visit', async () => {
    vi.stubEnv('CALMER_OPERATIONAL_VISIT_OWNER_INBOX_ENABLED', 'true');
    expect((await send({ ...fixture, zip: '99999' })).status).toBe(201);
    const saved = mocks.insert.mock.calls[0][0];
    expect(saved.intake_context).toMatchObject({ serviceZip: '99999', workflow: { state: 'received' } });
    const queue = {
      select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
      in: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(),
      limit: vi.fn().mockImplementation(async () => ({ data: [{
        id: saved.id, name: saved.name, email: saved.email, message: saved.message,
        service_zip: saved.intake_context.serviceZip, estimated_minutes: saved.intake_context.estimatedMinutes,
      }] })),
    };
    mocks.from.mockClear().mockReturnValue(queue);
    const inbox = () => readInbox(new Request(origin + '/api/visit-requests/operational/owner'));
    mocks.verifyAdmin.mockResolvedValueOnce({ user: { id: reference } });
    expect((await inbox()).status).toBe(404);
    expect(mocks.from).not.toHaveBeenCalled();
    mocks.verifyAdmin.mockResolvedValue({ user: { id: ownerId } });
    for (let read = 0; read < 2; read++) {
      const response = await inbox();
      expect(response.status).toBe(200);
      expect((await response.json()).visits).toEqual([expect.objectContaining({
        reference, serviceZip: '99999', serviceArea: 'manual_review',
        goals: fixture.goals, replyEmail: fixture.email.toLowerCase(),
      })]);
    }
    expect(queue.eq).toHaveBeenCalledWith('intake_context->>requestMode', saved.intake_context.requestMode);
  });

  it('hands a newly saved inquiry to the real owner alert through a mocked inbox ledger', async () => {
    const mailbox = 'owner@example.org';
    const providerId = '7448665b-6227-4643-8d67-355bfd7a4e9b';
    const operationKey = 'visit-v2:' + reference + ':request_received:owner';
    for (const [name, value] of Object.entries({
      CALMER_OPERATIONAL_VISIT_OWNER_ALERT_ENABLED: 'true', CALMER_OPERATIONAL_VISIT_OWNER_INBOX_ENABLED: 'true',
      SKIP_EMAILS: 'false', TRANSACTIONAL_RESEND_PROVIDER: 'live', OFFLINE_ASSEMBLY_PROOF: 'false',
      RESEND_API_KEY: 'mock-only', RESEND_FROM_EMAIL: 'sender@example.org', RESEND_ADMIN_EMAIL: mailbox,
    })) vi.stubEnv(name, value);
    const alert = await vi.importActual<typeof import('@/lib/operational-owner-intake-alert')>('@/lib/operational-owner-intake-alert');
    mocks.alert.mockImplementation(alert.dispatchOperationalOwnerIntakeAlert);

    expect((await send()).status).toBe(201);
    expect(mocks.after).toHaveBeenCalledOnce();
    expect(mocks.sendMail).not.toHaveBeenCalled();
    const written = mocks.insert.mock.calls[0][0];
    const saved = { id: written.id, updated_at: new Date().toISOString(), intake_context: written.intake_context };
    mocks.getUserById.mockResolvedValue({ data: { user: { id: ownerId, email: mailbox, email_confirmed_at: 'verified' } } });
    mocks.maybeSingle.mockResolvedValue({ data: saved });
    const operations = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), limit: vi.fn().mockResolvedValue({ data: [] }),
      insert: vi.fn().mockReturnThis(), single: vi.fn().mockResolvedValue({ data: { id: providerId } }) };
    mocks.from.mockImplementation(table => table === 'provider_operations' ? operations : { insert: mocks.insert, select: mocks.select });
    mocks.sendMail.mockImplementation(async message => {
      operations.limit.mockResolvedValue({ data: [{
        idempotency_key: operationKey, status: 'succeeded', provider_reference: providerId,
        request_metadata: { domain_reference: operationKey, subject: message.subject,
          recipient_hash: createHash('sha256').update(mailbox).digest('hex') },
      }] });
      return providerId;
    });
    await mocks.after.mock.calls[0][0]();
    expect(operations.insert).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ status: 'pending', idempotency_key: operationKey }));
    expect(mocks.sendMail).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      operationKey, to: mailbox, text: expect.stringContaining(origin + '/admin/operations/visit-requests/' + reference),
    }));
    const mailed = mocks.sendMail.mock.calls[0][0];
    expect(JSON.stringify(mailed)).not.toContain(fixture.goals);
    expect(JSON.stringify(mailed)).not.toContain('customer@example.invalid');

    mocks.single.mockResolvedValue({ error: { code: '23505' } });
    mocks.maybeSingle.mockResolvedValue({ data: { id: reference, fingerprint: saved.intake_context.submissionFingerprint } });
    expect((await send()).status).toBe(200);
    expect(mocks.after).toHaveBeenCalledOnce();
    expect(mocks.sendMail).toHaveBeenCalledOnce();
  });

  it('reconciles an identical scoped retry and rejects a conflicting request key', async () => {
    mocks.single.mockResolvedValue({ error: { code: '23505' } });
    mocks.maybeSingle.mockImplementationOnce(async () => ({
      data: { id: reference, fingerprint: mocks.insert.mock.calls[0][0].intake_context.submissionFingerprint },
    })).mockResolvedValueOnce({ data: { id: reference, fingerprint: 'other' } });
    expect((await send()).status).toBe(200);
    expect(mocks.eq).toHaveBeenCalledWith('intake_context->>requestMode', 'operational_visit_v1');
    expect((await send({ ...fixture, goals: 'Different request' })).status).toBe(409);
  });
});

it('schedules the owner alert only for the new saved request, not the same-draft retry', async () => {
  for (const [key, value] of Object.entries({
    CALMER_OPERATIONAL_VISIT_OWNER_ALERT_ENABLED: 'true', CALMER_OPERATIONAL_VISIT_OWNER_INBOX_ENABLED: 'true',
    RESEND_API_KEY: 'mock-only', RESEND_FROM_EMAIL: 'from@example.org', RESEND_ADMIN_EMAIL: 'owner@example.org',
    SKIP_EMAILS: 'false', TRANSACTIONAL_RESEND_PROVIDER: 'live', OFFLINE_ASSEMBLY_PROOF: 'false',
  })) vi.stubEnv(key, value);
  mocks.alert.mockResolvedValue('provider_accepted');
  expect((await send()).status).toBe(201);
  expect(mocks.after).toHaveBeenCalledTimes(1);
  expect(mocks.alert).not.toHaveBeenCalled();
  await mocks.after.mock.calls[0][0]();
  expect(mocks.alert).toHaveBeenCalledExactlyOnceWith(reference);
  mocks.single.mockResolvedValue({ error: { code: '23505' } });
  mocks.maybeSingle.mockImplementation(async () => ({
    data: { id: reference, fingerprint: mocks.insert.mock.calls[0][0].intake_context.submissionFingerprint },
  }));
  expect((await send()).status).toBe(200);
  expect(mocks.after).toHaveBeenCalledTimes(1);
  expect(mocks.alert).toHaveBeenCalledTimes(1);
});


it('reports a queued customer confirmation only when the fresh request registers a callback', async () => {
  for (const [key, value] of Object.entries({
    CALMER_OPERATIONAL_VISIT_CUSTOMER_NOTICE_ENABLED: 'true', CALMER_OPERATIONAL_VISIT_ACCESS_ENABLED: 'true',
    CALMER_STATUS_EMAIL_CLICK_TRACKING_VERIFIED_OFF: 'true', RESEND_API_KEY: 'mock-only', RESEND_FROM_EMAIL: 'from@example.org',
    SKIP_EMAILS: 'false', TRANSACTIONAL_RESEND_PROVIDER: 'live', OFFLINE_ASSEMBLY_PROOF: 'false',
  })) vi.stubEnv(key, value);
  const eligible = { ...fixture, email: 'customer@example.org' };
  expect(await (await send()).json()).not.toHaveProperty('confirmationEmailScheduled');
  expect(mocks.after).not.toHaveBeenCalled();
  expect(await (await send(eligible)).json()).toEqual({
    reference, status: 'received', appointmentConfirmed: false, confirmationEmailScheduled: true,
  });
  expect(mocks.after).toHaveBeenCalledTimes(1);
  expect(mocks.customerNotice).not.toHaveBeenCalled();
  mocks.customerNotice.mockResolvedValue('provider_accepted');
  await mocks.after.mock.calls[0][0]();
  expect(mocks.customerNotice).toHaveBeenCalledExactlyOnceWith(reference);

  mocks.after.mockImplementationOnce(() => { throw new Error('Scheduler unavailable'); });
  const unscheduled = await send(eligible);
  expect(unscheduled.status).toBe(201);
  expect(await unscheduled.json()).toEqual({ reference, status: 'received', appointmentConfirmed: false });

  mocks.single.mockResolvedValueOnce({ error: { code: '23505' } });
  mocks.maybeSingle.mockImplementationOnce(async () => ({
    data: { id: reference, fingerprint: mocks.insert.mock.lastCall?.[0].intake_context.submissionFingerprint },
  }));
  const retry = await send(eligible);
  expect(retry.status).toBe(200);
  expect(await retry.json()).not.toHaveProperty('confirmationEmailScheduled');
  expect(mocks.after).toHaveBeenCalledTimes(2);
  expect(mocks.customerNotice).toHaveBeenCalledTimes(1);
});
