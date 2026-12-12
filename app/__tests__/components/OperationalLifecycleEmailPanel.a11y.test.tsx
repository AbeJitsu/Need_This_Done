// @vitest-environment jsdom
import { render, screen, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import OperationalLifecycleEmailPanel from '@/components/dashboard/OperationalLifecycleEmailPanel';

const state = vi.hoisted(() => ({
  notice: vi.fn(), arrival: vi.fn(), paid: vi.fn(), ledger: vi.fn(), timelineDelivery: vi.fn(), receiptDelivery: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@/components/dashboard/OperationalVisitEmailControl', () => ({
  default: ({ kind, readiness }: { kind: { type: string; revision: number }; readiness: string }) =>
    <button type="button">{kind.type}:{kind.revision} {readiness}</button>,
}));
vi.mock('@/lib/operational-lifecycle-delivery-settings', () => ({
  operationalLifecycleDeliverySettings: () => ({ ownerId: 'owner', origin: 'https://example.invalid' }),
  operationalLifecycleDestinationEnabled: () => true,
  operationalLifecycleNoticeFields: 'id',
  operationalCheckoutNoticeReadable: () => true,
}));
vi.mock('@/lib/operational-paid-receipt-readiness', () => ({ readOperationalPaidReceiptReadiness: vi.fn() }));
vi.mock('@/lib/operational-lifecycle-readiness', () => ({ readOperationalLifecycleReadiness: vi.fn() }));
vi.mock('@/lib/operational-lifecycle-ledger', () => ({ readOperationalLifecycleLedger: vi.fn() }));
vi.mock('@/lib/protected-visit-notice-intents', () => ({ currentProtectedVisitDeliveryNotice: state.notice }));
vi.mock('@/lib/operational-visit-arrival-issuance', () => ({
  operationalArrivalDeliveryScope: state.arrival, readOperationalArrivalDelivery: state.ledger,
}));
vi.mock('@/lib/ordinary-paid-receipt-email', () => ({
  readPaidReceiptEmailDeliveryScope: state.paid, prepareOrdinaryPaidReceiptEmail: state.receiptDelivery,
}));
vi.mock('@/lib/visit-lifecycle-delivery', () => ({ prepareVisitLifecycleDelivery: state.timelineDelivery }));
vi.mock('@/lib/supabase', () => ({
  getSupabaseAdmin: () => ({
    from: () => {
      const query = { select: () => query, eq: () => query, maybeSingle: async () => ({
        data: { user_id: 'customer', email: 'customer@example.com', intake_context: {} },
      }) };
      return query;
    },
    auth: { admin: { getUserById: async () => ({
      data: { user: { id: 'customer', email: 'customer@example.com', email_confirmed_at: '2026-12-12' } },
    }) } },
  }),
}));

const renderClock = async () => render(await OperationalLifecycleEmailPanel({
  reference: '00000000-0000-4000-8000-000000000001', owner: 'owner', section: 'clock',
}));
beforeEach(() => {
  vi.resetAllMocks();
  state.timelineDelivery.mockResolvedValue({ outcome: 'prepared' });
});

it('presents independent guest and signed-in arrival confirmations and readiness', async () => {
  state.notice.mockReturnValue({ event: 'arrive', revision: 7 });
  state.arrival.mockReturnValue({ row: { user_id: 'customer' }, revision: 8 });
  state.ledger.mockResolvedValue('already_accepted');
  await renderClock();
  expect(within(screen.getByRole('region', { name: 'Guest arrival email' }))
    .getByRole('button', { name: 'arrival_link:8 accepted' })).toBeInTheDocument();
  expect(within(screen.getByRole('region', { name: 'Signed-in arrival email' }))
    .getByRole('button', { name: 'arrive:7 ready' })).toBeInTheDocument();
});

it('keeps the original completion confirmation available after payment, independently of receipt readiness', async () => {
  state.notice.mockReturnValue({ event: 'checkout', revision: 11 });
  state.paid.mockReturnValue({ mode: 'hold', revision: 12 });
  state.receiptDelivery.mockResolvedValue({ outcome: 'needs_review' });
  await renderClock();
  expect(within(screen.getByRole('region', { name: 'Completion email' }))
    .getByRole('button', { name: 'checkout:11 ready' })).toBeInTheDocument();
  expect(within(screen.getByRole('region', { name: 'Paid receipt email' }))
    .getByRole('button', { name: 'paid_receipt:12 review' })).toBeInTheDocument();
});
