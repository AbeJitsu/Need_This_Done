import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import VisitRequestPage from '@/app/admin/operations/visit-requests/[reference]/page';

const stub = vi.hoisted(() => ({
  inbox: vi.fn(), operator: vi.fn(), from: vi.fn(), select: vi.fn(), eq: vi.fn(), read: vi.fn(),
  notFound: vi.fn(() => { throw new Error('Not found'); }),
}));
vi.mock('server-only', () => ({}));
vi.mock('next/navigation', () => ({ notFound: stub.notFound }));
vi.mock('@/lib/owner-visit-request-queue', () => ({ operationalOwnerInboxSettings: stub.inbox }));
vi.mock('@/lib/operator-access', () => ({ requireOperator: stub.operator }));
vi.mock('@/lib/supabase', () => ({ getSupabaseAdmin: () => ({ from: stub.from }) }));
vi.mock('@/components/dashboard/OperationalOwnerIntakeAlertStatus', () => ({ default: () => null }));
vi.mock('@/components/dashboard/OperationalCustomerIntakeNoticeStatus', () => ({ default: () => null }));
vi.mock('@/components/dashboard/OperationalLifecycleEmailPanel', () => ({ default: () => null }));
vi.mock('@/components/dashboard/OperationalVisitOwnerChange', () => ({ default: () => <p>Change controls</p> }));
vi.mock('@/components/dashboard/OperationalVisitProposal', () => ({ default: () => <p>Proposal controls</p> }));

const owner = '00000000-0000-4000-8000-000000000001';
const reference = '00000000-0000-4000-8000-000000000002';
const customer = '00000000-0000-4000-8000-000000000003';
const context = {
  kind: 'visit_request', requestMode: 'operational_visit_v1', goals: 'Organize a shelf',
  workflow: { state: 'received', revision: 0, events: [] }, estimatedMinutes: 35,
};
const row = { id: reference, user_id: customer, intake_context: context };
const params = (id = reference) => ({ params: Promise.resolve({ reference: id }) });

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('CALMER_OPERATIONAL_VISIT_BOOKING_ENABLED', 'false');
  vi.stubEnv('CALMER_OPERATIONAL_VISIT_CHANGE_ENABLED', 'false');
  stub.inbox.mockReturnValue({ ownerId: owner });
  stub.operator.mockResolvedValue({ id: owner });
  stub.from.mockReturnValue({ select: stub.select });
  stub.select.mockReturnValue({ eq: stub.eq });
  stub.eq.mockReturnValue({ eq: stub.eq, maybeSingle: stub.read });
  stub.read.mockResolvedValue({ data: row });
});
afterEach(() => { cleanup(); vi.unstubAllEnvs(); });

it('opens the exact saved request for the configured owner without enabling proposal or change controls', async () => {
  render(await VisitRequestPage(params()));
  expect(stub.eq).toHaveBeenCalledWith('id', reference);
  expect(stub.eq).toHaveBeenCalledWith('intake_context->>requestMode', 'operational_visit_v1');
  expect(screen.getByRole('heading', { name: 'Visit request' })).toBeVisible();
  expect(screen.getByText('Organize a shelf')).toBeVisible();
  expect(screen.getByText('Request received. This is not a confirmed appointment.')).toBeVisible();
  expect(screen.queryByText(/Proposal controls|Change controls/)).toBeNull();
});

it('refuses an invalid link, a different operator, or a disabled inbox before querying the saved record', async () => {
  await expect(VisitRequestPage(params('bad-reference'))).rejects.toThrow('Not found');
  stub.operator.mockResolvedValueOnce({ id: customer });
  await expect(VisitRequestPage(params())).rejects.toThrow('Not found');
  stub.inbox.mockReturnValueOnce(null);
  await expect(VisitRequestPage(params())).rejects.toThrow('Not found');
  expect(stub.from).not.toHaveBeenCalled();
});

it('refuses non-intake rows and mismatched readback in inbox-only mode', async () => {
  stub.read.mockResolvedValueOnce({ data: { ...row, intake_context: { ...context,
    workflow: { state: 'completed', revision: 8, events: [] },
  } } }).mockResolvedValueOnce({ data: { ...row, id: customer } });
  await expect(VisitRequestPage(params())).rejects.toThrow('Not found');
  await expect(VisitRequestPage(params())).rejects.toThrow('Not found');
});
