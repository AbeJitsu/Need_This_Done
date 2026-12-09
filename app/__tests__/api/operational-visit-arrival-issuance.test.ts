import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
const mocks = vi.hoisted(() => ({ verifyAdmin: vi.fn(), getSupabaseAdmin: vi.fn(), send: vi.fn() }));
vi.mock('@/lib/api-auth', () => ({ verifyAdmin: mocks.verifyAdmin }));
vi.mock('@/lib/supabase', () => ({ getSupabaseAdmin: mocks.getSupabaseAdmin }));
vi.mock('@/lib/transactional-email-service', () => ({ sendDurableTransactionalEmail: mocks.send }));
vi.mock('@/lib/visit-notifications', () => ({
  visitTestCanSimulateEmail: (email: string) => process.env.TRANSACTIONAL_RESEND_PROVIDER === 'fake' && email.endsWith('.invalid'),
}));
vi.mock('@/lib/visit-request-test-mode', () => ({ isSameLocalVisitOrigin: () => true }));
import { POST } from '@/app/api/visit-requests/owner/arrival-link/[reference]/simulate/route';
import { simulateOperationalArrivalIssuance } from '@/lib/operational-visit-arrival-issuance';
import { prepareTestMeteredOffer, snapshotTestMeteredConsent } from '@/lib/visit-billing-consent';
import { issueTestTracking, verifiedVisitTrackingScope } from '@/lib/visit-tracking';
import { initialVisitWorkflow } from '@/lib/visit-workflow';
import type { DurableTransactionalEmail } from '@/lib/transactional-email-service';

const reference = '00000000-0000-4000-8000-000000000001';
const userId = '00000000-0000-4000-8000-000000000002';
const agreementId = '00000000-0000-4000-8000-000000000003';
const bookingId = '00000000-0000-4000-8000-000000000004';
const ownerId = '00000000-0000-4000-8000-000000000005';
const email = 'customer@example.invalid';
const siteUrl = 'http://127.0.0.1:3000';
const now = Date.parse('2026-10-01T14:07:00Z');
const start = new Date(now - 10 * 60_000).toISOString();
const end = new Date(now + 60 * 60_000).toISOString();
const scope = 'Private request';
const status = issueTestTracking(new Date(now));
function snapshot() {
  const offer = prepareTestMeteredOffer({ estimateMinutes: { travel: 1, work: 30 }, capMinutes: { travel: 1, work: 30 } },
    { revision: 2, scope, start, end });
  return {
    id: reference, user_id: userId, email, updated_at: start,
    visit_scheduled_start: start, visit_scheduled_end: end, visit_change_request: null,
    intake_context: {
      kind: 'visit_request', requestMode: 'operational_visit_v1', goals: scope,
      workflow: { ...initialVisitWorkflow(start), state: 'in_progress', revision: 3 },
      tracking: status.record,
      billingApprovalRevision: 2, meteredBillingOffer: offer,
      meteredBillingConsentHistory: [snapshotTestMeteredConsent(offer, { agreementId, userId, consentedAt: start })],
      timeSuggestion: { id: bookingId, start, end, date: '2026-10-01', time: '10:00', reply: 'works' },
      customerBookedSuggestionId: bookingId,
      operationalVisitClock: { version: 1, bookingId, approvalRevision: 2, agreementId, events: [
        { action: 'depart', atMs: now - 130_000, actorId: ownerId },
        { action: 'arrive', atMs: now - 65_000, actorId: ownerId },
      ] },
    },
  };
}
const input = (saved: unknown = snapshot()) => ({ reference, verifiedAccountEmail: email, siteUrl, now, saved });

describe('ordinary arrival link simulation', () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); });
  it('keeps the route closed if switched off, non-loopback, or no fake transport', async () => {
    const request = (origin = siteUrl) => new Request(origin + '/api/arrival', { method: 'POST' });
    const params = { params: Promise.resolve({ reference }) };
    expect((await POST(request(), params)).status).toBe(404);
    for (const [key, value] of Object.entries({
      CALMER_OPERATIONAL_VISIT_ARRIVAL_SIMULATION_ENABLED: 'true', SKIP_EMAILS: 'true',
      TRANSACTIONAL_RESEND_PROVIDER: 'fake', CALMER_REQUEST_PILOT_OWNER_ID: ownerId,
    })) vi.stubEnv(key, value);
    expect((await POST(request('https://hosted.example'), params)).status).toBe(404);
    vi.stubEnv('TRANSACTIONAL_RESEND_PROVIDER', 'disabled');
    expect((await POST(request(), params)).status).toBe(404);
    expect(mocks.verifyAdmin).not.toHaveBeenCalled();
    expect(mocks.getSupabaseAdmin).not.toHaveBeenCalled();
  });

  it('requires available custody, matching recipient and an actual arrival', async () => {
    const ports = { compareAndSave: vi.fn(), takeCustody: vi.fn() };
    expect(await simulateOperationalArrivalIssuance(input(), null)).toBe('disabled');
    expect(await simulateOperationalArrivalIssuance({ ...input(), verifiedAccountEmail: 'other@example.invalid' }, ports)).toBe('unavailable');
    const row = snapshot();
    row.intake_context.operationalVisitClock.events.pop();
    expect(await simulateOperationalArrivalIssuance(input(row), ports)).toBe('unavailable');
    expect(ports.compareAndSave).not.toHaveBeenCalled();
    expect(ports.takeCustody).not.toHaveBeenCalled();
  });

  it('saves only digest and sends only the committed arrival-scoped capability', async () => {
    const row = snapshot();
    let saved: Record<string, unknown> | undefined;
    const ports = {
      compareAndSave: vi.fn(async (_previous: unknown, next: Record<string, unknown>) => {
        saved = next;
        return { ...row, intake_context: next };
      }),
      takeCustody: vi.fn(async (message: DurableTransactionalEmail) => 'fake-resend-' + message.operationKey),
    };
    expect(await simulateOperationalArrivalIssuance(input(row), ports)).toBe('simulated');
    const message = ports.takeCustody.mock.calls[0][0];
    const token = message.text.match(/\/visit#[a-f0-9-]{36}\.([A-Za-z0-9_-]{43})/)?.[1] ?? '';
    expect(token).toHaveLength(43);
    expect(JSON.stringify(saved)).not.toContain(token);
    expect(verifiedVisitTrackingScope({ tracking: saved?.tracking, arrivalTracking: saved?.arrivalTracking }, token, now)).toBe('arrival');
    expect(verifiedVisitTrackingScope({ tracking: saved?.tracking, arrivalTracking: saved?.arrivalTracking }, status.token, now)).toBe('status');
    expect(await simulateOperationalArrivalIssuance(input({ ...row, intake_context: saved }), ports)).toBe('already_recorded');
    expect(ports.takeCustody).toHaveBeenCalledTimes(1);
  });

  it('does not deliver after lost compare or mismatched saved state', async () => {
    const ports = { compareAndSave: vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(snapshot()), takeCustody: vi.fn() };
    expect(await simulateOperationalArrivalIssuance(input(), ports)).toBe('conflict');
    expect(await simulateOperationalArrivalIssuance(input(), ports)).toBe('needs_review');
    expect(ports.takeCustody).not.toHaveBeenCalled();
  });
});
