import { createHash } from 'node:crypto';
import { beforeEach, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({
  settings: vi.fn(), from: vi.fn(), readLedger: vi.fn(), send: vi.fn(), getUserById: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase', () => ({ getSupabaseAdmin: () => ({ from: mocks.from, auth: { admin: { getUserById: mocks.getUserById } } }) }));
vi.mock('@/lib/operational-lifecycle-ledger', () => ({ readOperationalLifecycleLedger: mocks.readLedger }));
vi.mock('@/lib/operational-owner-intake-alert-settings', () => ({ operationalOwnerIntakeAlertSettings: mocks.settings }));
vi.mock('@/lib/transactional-email-service', () => ({ sendDurableTransactionalEmail: mocks.send }));

import { dispatchOperationalOwnerIntakeAlert } from '@/lib/operational-owner-intake-alert';

const ownerId = '00000000-0000-4000-8000-000000000001';
const reference = '00000000-0000-4000-8000-000000000002';
const receipt = '00000000-0000-4000-8000-000000000003';
const origin = 'https://preview.example.invalid';
const mailbox = 'owner@example.org';
const operationKey = 'visit-v2:' + reference + ':request_received:owner';
const saved = { id: reference, updated_at: '2026-12-09T23:00:00Z', intake_context: {
  kind: 'visit_request', requestMode: 'operational_visit_v1',
  workflow: { revision: 0, state: 'received', events: [{ state: 'received', at: '2026-12-09T23:00:00Z', actor: 'intake' }] },
  operationalRequestNotice: { version: 1, revision: 0, event: 'request_received', delivery: 'disabled', audiences: ['customer', 'owner'] },
  goals: 'PRIVATE CUSTOMER DETAILS',
} };
const row = { idempotency_key: operationKey, status: 'succeeded', provider_reference: receipt,
  request_metadata: { domain_reference: operationKey, subject: 'A visit request needs review',
    recipient_hash: createHash('sha256').update(mailbox).digest('hex') } };
const query = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), maybeSingle: vi.fn() };
const claim = { insert: vi.fn().mockReturnThis(), select: vi.fn().mockReturnThis(), single: vi.fn() };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.settings.mockReset().mockReturnValue({ ownerId, origin, mailbox });
  mocks.from.mockImplementation(table => table === 'provider_operations' ? claim : query);
  claim.single.mockReset().mockResolvedValue({ data: { id: receipt } });
  query.maybeSingle.mockReset().mockResolvedValue({ data: saved });
  mocks.getUserById.mockReset().mockResolvedValue({ data: { user: { id: ownerId, email: mailbox, email_confirmed_at: 'verified' } } });
  mocks.readLedger.mockReset().mockResolvedValue([]);
  mocks.send.mockReset().mockResolvedValue(receipt);
});

it('dispatches only the saved request alert and verifies the exact recorded acceptance before success', async () => {
  mocks.readLedger.mockResolvedValueOnce([]).mockResolvedValueOnce([row]);
  expect(await dispatchOperationalOwnerIntakeAlert(reference)).toBe('provider_accepted');
  expect(query.eq).toHaveBeenCalledWith('intake_context->>requestMode', 'operational_visit_v1');
  expect(mocks.getUserById).toHaveBeenCalledWith(ownerId);
  expect(query.eq).toHaveBeenCalledWith('updated_at', saved.updated_at);
  expect(query.eq).toHaveBeenCalledWith('intake_context', JSON.stringify(saved.intake_context));
  expect(mocks.getUserById).toHaveBeenCalledTimes(2);
  expect(claim.insert).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    provider: 'resend_transactional', operation_type: 'send_email', idempotency_key: operationKey, status: 'pending',
  }));
  expect(mocks.send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ to: mailbox, operationKey, redactProviderFailure: true }));
  expect(mocks.send.mock.calls[0][0].text).not.toContain('PRIVATE CUSTOMER DETAILS');
  expect(mocks.readLedger.mock.lastCall?.slice(1)).toEqual([operationKey, receipt]);
});

it('never sends when disabled, unsaved, mismatched, pending or already accepted', async () => {
  mocks.settings.mockReturnValueOnce(null);
  expect(await dispatchOperationalOwnerIntakeAlert(reference)).toBe('disabled');
  expect(mocks.from).not.toHaveBeenCalled();
  query.maybeSingle.mockResolvedValueOnce({ data: null });
  expect(await dispatchOperationalOwnerIntakeAlert(reference)).toBe('needs_review');
  mocks.getUserById.mockResolvedValueOnce({ data: { user: { id: ownerId, email: 'other@example.org', email_confirmed_at: 'verified' } } });
  expect(await dispatchOperationalOwnerIntakeAlert(reference)).toBe('needs_review');
  mocks.readLedger.mockResolvedValueOnce([{ ...row, status: 'pending' }]).mockResolvedValueOnce([row]);
  expect(await dispatchOperationalOwnerIntakeAlert(reference)).toBe('needs_review');
  expect(await dispatchOperationalOwnerIntakeAlert(reference)).toBe('already_accepted');
  expect(mocks.send).not.toHaveBeenCalled();
});

it('does not send when another attempt already claimed the operation', async () => {
  claim.single.mockResolvedValueOnce({ data: null, error: { code: '23505' } });
  expect(await dispatchOperationalOwnerIntakeAlert(reference)).toBe('needs_review');
  expect(mocks.send).not.toHaveBeenCalled();
});

it('never hands off a claimed alert after the request, linked mailbox, or rollout changes', async () => {
  const linked = { data: { user: { id: ownerId, email: mailbox, email_confirmed_at: 'verified' } } };
  mocks.getUserById.mockResolvedValueOnce(linked).mockResolvedValueOnce({ data: { user: { ...linked.data.user, email: 'other@example.org' } } });
  expect(await dispatchOperationalOwnerIntakeAlert(reference)).toBe('needs_review');

  query.maybeSingle.mockResolvedValueOnce({ data: saved }).mockResolvedValueOnce({ data: {
    ...saved, updated_at: '2026-12-09T23:00:01Z', intake_context: { ...saved.intake_context, workflow: { state: 'under_review', revision: 1 } },
  } });
  expect(await dispatchOperationalOwnerIntakeAlert(reference)).toBe('needs_review');

  mocks.settings.mockReturnValueOnce({ ownerId, origin, mailbox }).mockReturnValueOnce(null);
  expect(await dispatchOperationalOwnerIntakeAlert(reference)).toBe('needs_review');
  expect(claim.insert).toHaveBeenCalledTimes(3);
  expect(mocks.send).not.toHaveBeenCalled();
});
