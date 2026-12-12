import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ auth: vi.fn(), from: vi.fn(), access: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/api-auth', () => ({ verifyAdmin: mocks.auth }));
vi.mock('@/lib/supabase', () => ({ getSupabaseAdmin: () => ({ from: mocks.from }) }));
vi.mock('@/lib/operational-visit-access', async load => ({
  ...await load<typeof import('@/lib/operational-visit-access')>(), operationalVisitAccessSettings: mocks.access,
}));

import { POST } from '@/app/api/visit-requests/owner/guest-links/[reference]/revoke/route';
import { readOwnerGuestLinkRevocation } from '@/lib/owner-operational-guest-link-revocation';
import { issueTestTracking, verifiedVisitTrackingScope } from '@/lib/visit-tracking';
import { initialVisitWorkflow } from '@/lib/visit-workflow';

const uuid = (i: number) => '00000000-0000-4000-8000-00000000000' + i;
const ownerId = uuid(1), customer = uuid(2), reference = uuid(3);
const origin = 'https://preview.example.invalid';
const at = '2026-12-12T18:20:00.000Z';
const status = issueTestTracking(new Date(at)), arrival = issueTestTracking(new Date(at));
const path = '/api/visit-requests/owner/guest-links/' + reference + '/revoke';
const post = (body: object, caller = origin) => POST(new Request(origin + path, {
  method: 'POST', headers: { origin: caller, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' },
  body: JSON.stringify(body),
}), { params: Promise.resolve({ reference }) });

function fixture(user = null as string | null) {
  return { id: reference, user_id: user, email: 'customer@example.invalid', updated_at: at, visit_claim_digest: 'existing claim',
    visit_scheduled_start: at, visit_scheduled_end: at, intake_context: {
      kind: 'visit_request', requestMode: 'operational_visit_v1', workflow: initialVisitWorkflow(at),
      tracking: status.record, arrivalTracking: arrival.record, operationalVisitClock: { safe: 'current clock' },
      operationalBookingOffer: { exact: 'saved quote' }, operationalBookingHoldAttempt: { exact: 'unchanged hold' },
    } };
}

function db(initial: ReturnType<typeof fixture>) {
  let row = initial, race = false;
  const read = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), maybeSingle: vi.fn(async () => ({ data: row })) };
  const where = { eq: vi.fn().mockReturnThis(), is: vi.fn().mockReturnThis(), select: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn(async () => {
      if (race) return { data: null };
      row = { ...row, ...write.mock.calls.at(-1)?.[0] };
      return { data: row };
    }) };
  const write = vi.fn<(data: object) => typeof where>(() => where);
  mocks.from.mockReturnValue({ ...read, update: write });
  return { write, where, read, row: () => row, race: () => { race = true; } };
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.auth.mockResolvedValue({ user: { id: ownerId } });
  mocks.access.mockReturnValue({ ownerId, origin });
  vi.stubEnv('CALMER_OPERATIONAL_GUEST_LINK_REVOCATION_ENABLED', 'true');
});
afterEach(() => vi.unstubAllEnvs());

it.each([null, customer])('revokes only the current pair of capabilities for user %s and preserves quote, clock, claim and account', async user => {
  const initial = fixture(user);
  const state = db(initial);
  const before = verifiedVisitTrackingScope(initial.intake_context, status.token, Date.parse(at));
  expect(before).toBe('status');
  expect(verifiedVisitTrackingScope(initial.intake_context, arrival.token, Date.parse(at))).toBe('arrival');
  const snapshot = readOwnerGuestLinkRevocation(initial, reference, ownerId)!.snapshot;
  const response = await post({ snapshot, confirmRevocation: true });
  expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  expect(await response.json()).toEqual({ outcome: 'revoked' });
  expect(state.where.eq).toHaveBeenCalledWith('intake_context', JSON.stringify(initial.intake_context));
  expect(user ? state.where.eq : state.where.is).toHaveBeenCalledWith('user_id', user);
  expect(Object.keys(state.write.mock.calls[0][0]).sort()).toEqual(['intake_context', 'updated_at']);
  expect(state.row()).toMatchObject({
    user_id: user, visit_claim_digest: initial.visit_claim_digest, visit_scheduled_start: at,
    intake_context: { workflow: initial.intake_context.workflow, operationalVisitClock: initial.intake_context.operationalVisitClock,
      operationalBookingOffer: initial.intake_context.operationalBookingOffer,
      operationalBookingHoldAttempt: initial.intake_context.operationalBookingHoldAttempt, trackingRevokedAt: expect.any(String) },
  });
  expect(state.row().intake_context).not.toHaveProperty('tracking');
  expect(state.row().intake_context).not.toHaveProperty('arrivalTracking');
  expect(verifiedVisitTrackingScope(state.row().intake_context, status.token, Date.parse(at))).toBeNull();
  expect(verifiedVisitTrackingScope(state.row().intake_context, arrival.token, Date.parse(at))).toBeNull();
  expect((await post({ snapshot, confirmRevocation: true })).status).toBe(409);
  expect(state.write).toHaveBeenCalledOnce();
});

it('fails closed for an old view, stale CAS, switched owner, and disabled configuration', async () => {
  const previous = fixture(customer);
  const snapshot = readOwnerGuestLinkRevocation(previous, reference, ownerId)!.snapshot;
  const changed = { ...previous, intake_context: { ...previous.intake_context, tracking: issueTestTracking(new Date(at)).record } };
  const state = db(changed);
  expect((await post({ snapshot, confirmRevocation: true })).status).toBe(409);
  expect(state.write).not.toHaveBeenCalled();
  const current = readOwnerGuestLinkRevocation(changed, reference, ownerId)!.snapshot;
  mocks.auth.mockResolvedValueOnce({ user: { id: customer } });
  expect((await post({ snapshot: current, confirmRevocation: true })).status).toBe(404);
  expect(state.read.maybeSingle).toHaveBeenCalledOnce();
  expect((await post({ snapshot: current, confirmRevocation: false })).status).toBe(400);
  expect((await post({ snapshot: current, confirmRevocation: true }, 'https://untrusted.invalid')).status).toBe(404);
  state.race();
  expect((await post({ snapshot: current, confirmRevocation: true })).status).toBe(409);
  expect(state.row().intake_context.tracking).toEqual(changed.intake_context.tracking);
  vi.stubEnv('CALMER_OPERATIONAL_GUEST_LINK_REVOCATION_ENABLED', '');
  expect((await post({ snapshot: current, confirmRevocation: true })).status).toBe(404);
});
