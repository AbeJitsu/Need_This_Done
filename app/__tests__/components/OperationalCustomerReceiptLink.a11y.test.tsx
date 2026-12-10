import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import OperationalCustomerVisits from '@/components/public/OperationalCustomerVisits';

const stub = vi.hoisted(() => {
  const limit = vi.fn();
  const eq = vi.fn(() => ({ eq, limit }));
  return { auth: vi.fn(), from: vi.fn(() => ({ select: () => ({ eq }) })), eq, limit,
    redirect: vi.fn((path: string) => { throw new Error(path); }) };
});
vi.mock('server-only', () => ({}));
vi.mock('next/navigation', () => ({ redirect: stub.redirect }));
vi.mock('@/lib/api-auth', () => ({ verifyAuth: stub.auth }));
vi.mock('@/lib/supabase', () => ({ getSupabaseAdmin: () => ({ from: stub.from }) }));
vi.mock('@/components/public/OperationalVisitReceipt', () => ({ default: ({ reference }: { reference: string }) =>
  <p>Summary reference: {reference}</p> }));

const reference = '00000000-0000-4000-8000-000000000001';
const other = '00000000-0000-4000-8000-000000000002';
const owner = '00000000-0000-4000-8000-000000000003';
const customer = { id: '00000000-0000-4000-8000-000000000004', email: 'customer@example.org',
  email_confirmed_at: '2026-12-09T00:00:00Z' };
const row = { id: reference, user_id: customer.id, email: customer.email,
  intake_context: { kind: 'visit_request', requestMode: 'operational_visit_v1', goals: 'Organize a shelf',
    workflow: { state: 'completed', revision: 8, events: [] } } };

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('CALMER_OPERATIONAL_VISIT_RECEIPT_ENABLED', 'true');
  stub.auth.mockResolvedValue({ user: customer });
});
afterEach(() => { cleanup(); vi.unstubAllEnvs(); });

it('opens just the linked completed visit from the email', async () => {
  stub.limit.mockResolvedValue({ data: [row, { ...row, id: other, intake_context: { ...row.intake_context, goals: 'Other visit' } }] });
  render(await OperationalCustomerVisits({ ownerId: owner, receiptReference: reference }));
  expect(stub.eq).toHaveBeenCalledWith('user_id', customer.id);
  expect(stub.eq).toHaveBeenCalledWith('email', customer.email);
  expect(stub.eq).toHaveBeenCalledWith('id', reference);
  expect(stub.limit).toHaveBeenCalledWith(1);
  expect(screen.getByText('Summary reference: ' + reference)).toBeVisible();
  expect(screen.queryByText('Other visit')).toBeNull();
});

it('does not expose a different account’s matching row', async () => {
  stub.limit.mockResolvedValue({ data: [{ ...row, user_id: other }] });
  render(await OperationalCustomerVisits({ ownerId: owner, receiptReference: reference }));
  expect(screen.getByText('This visit summary isn’t available.')).toBeVisible();
  expect(screen.queryByText('Organize a shelf')).toBeNull();
});

it('remembers the exact summary through sign-in without reading any visit', async () => {
  stub.auth.mockResolvedValue({ error: 'Not signed in' });
  await expect(OperationalCustomerVisits({ ownerId: owner, receiptReference: reference }))
    .rejects.toThrow('/login?next=%2Fmy-visits%3Freceipt%3D' + reference);
  expect(stub.from).not.toHaveBeenCalled();
});

it('does not present a receipt for a visit that has not ended', async () => {
  stub.limit.mockResolvedValue({ data: [{ ...row, intake_context: { ...row.intake_context,
    workflow: { state: 'in_progress', revision: 7, events: [] } } }] });
  render(await OperationalCustomerVisits({ ownerId: owner, receiptReference: reference }));
  expect(screen.getByText('This visit summary isn’t available.')).toBeVisible();
  expect(screen.queryByText('Summary reference: ' + reference)).toBeNull();
});

it('shows the saved fictional reservation after a reload, scoped to the pinned visit', async () => {
  stub.limit.mockResolvedValue({ data: [{ ...row,
    visit_scheduled_start: '2026-12-11T14:00:00Z',
    visit_scheduled_end: '2026-12-11T15:00:00Z',
    intake_context: { ...row.intake_context, workflow: { state: 'accepted', revision: 2, events: [] } },
  }] });
  render(await OperationalCustomerVisits({ ownerId: owner, fixture: { reference, userId: customer.id } }));
  expect(screen.getByRole('heading', { name: 'Fictional booking rehearsal' })).toBeVisible();
  expect(screen.getByText(/Reserved:/)).toBeVisible();
  expect(screen.queryByRole('link', { name: 'Request another visit' })).toBeNull();
  expect(stub.eq).toHaveBeenCalledWith('id', reference);
});
