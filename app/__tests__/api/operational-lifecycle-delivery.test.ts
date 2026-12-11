import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { verifyAdmin, db, send } = vi.hoisted(() => ({ verifyAdmin: vi.fn(), db: vi.fn(), send: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/api-auth', () => ({ verifyAdmin }));
vi.mock('@/lib/supabase', () => ({ getSupabaseAdmin: db }));
vi.mock('@/lib/transactional-email-service', () => ({ sendDurableTransactionalEmail: send }));

import { POST } from '@/app/api/visit-requests/owner/lifecycle-delivery/[reference]/send/route';
import type { OperationalLifecycleNoticeKind } from '@/lib/operational-lifecycle-notice-kind';
import { protectedVisitNoticePatch } from '@/lib/protected-visit-notice-intents';
import { APPROVED_CLOUD_SUPABASE_URL } from '@/lib/request-only-staging-profile.mjs';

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
const operationKey = (event: string) => 'visit-v2:' + reference + ':3:' + event + ':customer';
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
    project.maybeSingle.mockResolvedValue({ data: saved(event) });
    operations.limit.mockResolvedValueOnce({ data: [] }).mockResolvedValue({ data: [entry(event, subject)] });
    const result = await POST(input('"' + event + ':3"'), context);
    expect(result.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await result.json()).toEqual({ outcome: 'accepted', delivery: 'provider_accepted' });
    expect(project.eq).toHaveBeenCalledWith('intake_context->>requestMode', 'operational_visit_v1');
    expect(project.eq).toHaveBeenCalledWith('intake_context', JSON.stringify(saved(event).intake_context));
    expect(send).toHaveBeenCalledTimes(1);
    const destination = origin + (event === 'checkout' ? '/my-visits?receipt=' : '/my-visits?visit=') + reference;
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ to: email, operationKey: operationKey(event), subject,
      html: expect.stringContaining(destination), text: expect.stringContaining(destination), redactProviderFailure: true }));
    expect((await POST(input('"' + event + ':3"'), context)).status).toBe(200);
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
