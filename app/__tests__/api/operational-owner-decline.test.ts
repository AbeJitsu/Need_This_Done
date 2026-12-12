import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ settings: vi.fn(), admin: vi.fn(), from: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/api-auth', () => ({ verifyAdmin: mocks.admin }));
vi.mock('@/lib/supabase', () => ({ getSupabaseAdmin: () => ({ from: mocks.from }) }));
vi.mock('@/lib/operational-visit-booking', async load => ({
  ...await load<typeof import('@/lib/operational-visit-booking')>(), operationalVisitBookingSettings: mocks.settings,
}));

import { POST } from '@/app/api/visit-requests/owner/decline/[reference]/route';
import { operationalVisitMode } from '@/lib/operational-visit-access';
import { ordinaryBookingHoldAttemptKey } from '@/lib/ordinary-visit-booking-hold';
import { protectedVisitNoticeAtRevision } from '@/lib/protected-visit-notice-intents';
import { initialVisitWorkflow } from '@/lib/visit-workflow';

const ownerId = '00000000-0000-4000-8000-000000000001';
const reference = '00000000-0000-4000-8000-000000000002';
const customerId = '00000000-0000-4000-8000-000000000003';
const origin = 'https://preview.example.invalid';
const path = '/api/visit-requests/owner/decline/' + reference;
const params = { params: Promise.resolve({ reference }) };
const send = (body: unknown = { revision: 0, confirmDecline: true }, sender = origin) => POST(new Request(origin + path, {
  method: 'POST', headers: { origin: sender, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' }, body: JSON.stringify(body),
}), params);
const at = '2026-12-12T16:20:00Z';

function fixture(user = null as string | null, initial = {}) {
  return {
    id: reference, email: 'customer@example.invalid', user_id: user, updated_at: at,
    visit_scheduled_start: null, visit_scheduled_end: null, visit_change_request: null,
    intake_context: { kind: 'visit_request', requestMode: operationalVisitMode, goals: 'Organize shelves',
      estimatedMinutes: 30, workflow: initialVisitWorkflow(at), ...initial },
  };
}

function fakeDb(initial: ReturnType<typeof fixture>) {
  let row = initial;
  const readBack = vi.fn(() => Promise.resolve({ data: row }));
  const read = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), maybeSingle: readBack };
  const check = { eq: vi.fn().mockReturnThis(), is: vi.fn().mockReturnThis(), select: vi.fn().mockReturnThis(), maybeSingle: vi.fn(async () => {
    row = { ...row, ...update.mock.calls.at(-1)?.[0] };
    return { data: row };
  }) };
  const update = vi.fn<(value: object) => typeof check>(() => check);
  mocks.from.mockReturnValue({ ...read, update });
  return { readBack, update, check, saved: () => row };
}

describe('owner declines an ordinary unbooked request', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.settings.mockReturnValue({ ownerId, origin });
    mocks.admin.mockResolvedValue({ user: { id: ownerId } });
  });

  it.each([null, customerId])('closes the exact visit for linked identity %s without updating reservation fields', async userId => {
    const row = fixture(userId);
    const db = fakeDb(row);
    const result = await send();
    expect(result.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await result.json()).toEqual({ outcome: 'declined', revision: 1, delivery: 'disabled', charge: 'disabled' });
    expect(db.check.eq).toHaveBeenCalledWith('intake_context', JSON.stringify(row.intake_context));
    expect(db.check.is).toHaveBeenCalledWith('visit_scheduled_start', null);
    expect(userId === null ? db.check.is : db.check.eq).toHaveBeenCalledWith('user_id', userId);
    expect(Object.keys(db.update.mock.calls[0][0])).toEqual(['intake_context', 'updated_at']);
    expect(db.saved().intake_context.workflow).toMatchObject({ state: 'declined', revision: 1, events: [
      row.intake_context.workflow.events[0], expect.objectContaining({ action: 'decline', actor: ownerId }),
    ] });
    expect(protectedVisitNoticeAtRevision(db.saved().intake_context, 1)).toMatchObject({ event: 'declined', delivery: 'disabled' });
    expect((await send()).status).toBe(409);
    expect(db.update).toHaveBeenCalledOnce();
  });

  it('denies a different operator, cross-origin input, and unconfirmed declines before reading', async () => {
    fakeDb(fixture());
    mocks.admin.mockResolvedValueOnce({ user: { id: customerId } });
    expect((await send()).status).toBe(404);
    expect((await send({ revision: 0, confirmDecline: false })).status).toBe(400);
    expect((await send(undefined, 'https://not-the-owner.invalid')).status).toBe(404);
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it('does not discard an ambiguous hold or compete with a newer visit', async () => {
    const db = fakeDb(fixture(customerId, { [ordinaryBookingHoldAttemptKey]: { intentId: null } }));
    expect((await (await send()).json()).code).toBe('booking_hold_needs_review');
    expect((await send({ revision: 1, confirmDecline: true })).status).toBe(409);
    expect(db.update).not.toHaveBeenCalled();
    const race = fakeDb(fixture());
    race.check.maybeSingle.mockResolvedValueOnce({ data: null as never });
    expect((await send()).status).toBe(409);
    expect(race.saved().intake_context.workflow.state).toBe('received');
  });
});
