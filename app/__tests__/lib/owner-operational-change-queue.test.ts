import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  settings: vi.fn(), from: vi.fn(), select: vi.fn(), eq: vi.fn(), not: vi.fn(),
  neq: vi.fn(), is: vi.fn(), gt: vi.fn(), order: vi.fn(), limit: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/operational-visit-change', () => ({ operationalVisitChangeSettings: mocks.settings }));
vi.mock('@/lib/supabase', () => ({ getSupabaseAdmin: () => ({ from: mocks.from }) }));
import { readOwnerOperationalChangeQueue } from '@/lib/owner-operational-change-queue';

const ownerId = '00000000-0000-4000-8000-000000000001';
const customerId = '00000000-0000-4000-8000-000000000002';
const reference = '00000000-0000-4000-8000-000000000003';
const changeId = '00000000-0000-4000-8000-000000000004';
const asOf = '2026-12-10T14:00:00.000Z';
const now = Date.parse(asOf);
const start = '2026-12-10T16:00:00.000Z';
const row = {
  id: reference, user_id: customerId, visit_scheduled_start: start,
  visit_change_request: { id: changeId, kind: 'reschedule', requestedAt: '2026-12-10T13:00:00.000Z' },
  request_mode: 'operational_visit_v1', workflow_state: 'accepted', payment_mode: 'no_charge', operational_clock: null,
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.settings.mockReturnValue({ ownerId });
  for (const method of ['from', 'select', 'eq', 'not', 'neq', 'is', 'gt', 'order'] as const) {
    mocks[method].mockReturnValue(mocks);
  }
  mocks.limit.mockResolvedValue({ data: [row], error: null });
});

describe('private owner pending operational changes queue', () => {
  it('never queries when disabled or not the pinned owner', async () => {
    mocks.settings.mockReturnValueOnce(null);
    expect(await readOwnerOperationalChangeQueue(ownerId, now)).toBeNull();
    expect(await readOwnerOperationalChangeQueue(customerId, now)).toBeNull();
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it('selects only ordinary, upcoming, linked accepted no-charge visits and emits only safe fields', async () => {
    const result = await readOwnerOperationalChangeQueue(ownerId, now);
    expect(result).toEqual({ items: [{ reference, startsAt: start, kind: 'reschedule' }], hasMore: false });
    expect(JSON.stringify(result)).not.toContain(changeId);
    expect(JSON.stringify(result)).not.toContain(customerId);
    expect(mocks.from).toHaveBeenCalledExactlyOnceWith('projects');
    const fields = String(mocks.select.mock.calls[0]?.[0]);
    expect(fields).toContain('visit_change_request');
    expect(fields).not.toMatch(/email|name|phone|address|preference/);
    for (const filter of [
      ['service', 'visit-request'], ['status', 'submitted'], ['intake_context->>requestMode', 'operational_visit_v1'],
      ['intake_context->workflow->>state', 'accepted'], ['intake_context->>operationalBookingPaymentMode', 'no_charge'],
    ]) expect(mocks.eq.mock.calls).toContainEqual(filter);
    expect(mocks.neq).toHaveBeenCalledWith('user_id', ownerId);
    expect(mocks.not).toHaveBeenCalledWith('user_id', 'is', null);
    expect(mocks.not).toHaveBeenCalledWith('visit_change_request', 'is', null);
    expect(mocks.is).toHaveBeenCalledWith('intake_context->>operationalVisitClock', null);
    expect(mocks.gt).toHaveBeenCalledWith('visit_scheduled_start', asOf);
    expect(mocks.order.mock.calls.map(args => args[0])).toEqual(['visit_scheduled_start', 'id']);
    expect(mocks.limit).toHaveBeenCalledExactlyOnceWith(11);
  });

  it.each([
    ['unlinked', { user_id: null }],
    ['owner as customer', { user_id: ownerId }],
    ['wrong mode', { request_mode: 'request_only_pilot' }],
    ['wrong workflow', { workflow_state: 'received' }],
    ['wrong payment mode', { payment_mode: 'test_checkout' }],
    ['a started clock', { operational_clock: { started: true } }],
    ['not in the future', { visit_scheduled_start: asOf }],
    ['invalid date', { visit_scheduled_start: 'no' }],
    ['invalid pending request', { visit_change_request: { ...row.visit_change_request, kind: 'pending' } }],
    ['no pending change', { visit_change_request: null }],
  ])('fails closed for a returned %s row', async (_label, patch) => {
    mocks.limit.mockResolvedValueOnce({ data: [{ ...row, ...patch }], error: null });
    expect(await readOwnerOperationalChangeQueue(ownerId, now)).toBeNull();
  });

  it('bounds the list and uses the eleventh valid item only as a more-results indicator', async () => {
    const rows = Array.from({ length: 11 }, (_, index) => ({
      ...row, id: '00000000-0000-4000-8000-' + String(index + 10).padStart(12, '0'),
    }));
    mocks.limit.mockResolvedValueOnce({ data: rows, error: null });
    expect(await readOwnerOperationalChangeQueue(ownerId, now)).toEqual({
      items: rows.slice(0, 10).map(item => ({ reference: item.id, startsAt: start, kind: 'reschedule' })),
      hasMore: true,
    });
    mocks.limit.mockResolvedValueOnce({ data: [...rows.slice(0, 10), { ...rows[10], user_id: null }], error: null });
    expect(await readOwnerOperationalChangeQueue(ownerId, now)).toBeNull();
  });

  it('distinguishes an empty queue from database errors', async () => {
    mocks.limit.mockResolvedValueOnce({ data: [], error: null });
    expect(await readOwnerOperationalChangeQueue(ownerId, now)).toEqual({ items: [], hasMore: false });
    mocks.limit.mockResolvedValueOnce({ data: null, error: { message: 'Private database details' } });
    expect(await readOwnerOperationalChangeQueue(ownerId, now)).toBeNull();
    mocks.limit.mockRejectedValueOnce(new Error('Private database details'));
    expect(await readOwnerOperationalChangeQueue(ownerId, now)).toBeNull();
  });
});
