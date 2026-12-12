import { afterEach, expect, it, vi } from 'vitest';
import { projectOwnerOperationalCheckout, summarizeOwnerOperationalCheckouts } from '@/lib/owner-operational-checkout-summary';
import { ordinaryLiveHoldPaidWitnessKey } from '@/lib/ordinary-stripe-live-booking-hold';
import { customerApprovedCheckoutMode } from '@/lib/visit-payment-review';

const reads = vi.hoisted(() => ({ paid: vi.fn(), frozen: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase', () => ({ getSupabaseAdmin: () => { throw new Error('No database'); } }));
vi.mock('@/lib/ordinary-stripe-live-booking-hold', async original => ({
  ...await original<typeof import('@/lib/ordinary-stripe-live-booking-hold')>(),
  readOrdinaryLiveHoldPaidCheckout: reads.paid,
}));
vi.mock('@/lib/operational-visit-receipt', async original => ({
  ...await original<typeof import('@/lib/operational-visit-receipt')>(),
  readFrozenOperationalVisitCheckout: reads.frozen,
}));

afterEach(() => vi.resetAllMocks());

it('keeps only independently verified hold captures in the owner collected total', () => {
  const owner = '00000000-0000-4000-8000-000000000001';
  const id = '00000000-0000-4000-8000-000000000002';
  const user_id = '00000000-0000-4000-8000-000000000003';
  const origin = 'https://example.invalid';
  const now = Date.parse('2026-12-12T22:00:00Z');
  const totals = { travelMinutes: 5, onSiteMinutes: 15, travelCents: 500, onSiteCents: 1500, totalCents: 2000 };
  const base = { id, user_id, email: 'fictional@example.invalid', updated_at: '2026-12-12T22:00:00Z', visit_change_request: null,
    visit_scheduled_start: '2026-12-12T20:00:00Z', visit_scheduled_end: '2026-12-12T21:00:00Z',
    intake_context: { operationalBookingPaymentMode: customerApprovedCheckoutMode } };
  const row = (witness: string) => ({ ...base, intake_context: { ...base.intake_context, [ordinaryLiveHoldPaidWitnessKey]: witness } });
  reads.paid.mockImplementation(candidate => candidate.intake_context[ordinaryLiveHoldPaidWitnessKey] === 'verified'
    ? { basis: totals, revision: 7 } : null);
  reads.frozen.mockReturnValue({ checkout: { ...totals, outcome: 'completed' } });
  const verified = row('verified');
  expect(projectOwnerOperationalCheckout(verified, owner, now, origin)).toEqual({ outcome: 'hold_payment_verified', ...totals });
  expect(reads.paid).toHaveBeenCalledWith(verified, owner, origin, now);
  for (const unsafe of [base, row('void'), row('conflicting'), row('prepared')]) {
    expect(projectOwnerOperationalCheckout(unsafe, owner, now, origin)).toEqual({ outcome: 'payment_review', ...totals });
  }
  expect(projectOwnerOperationalCheckout(verified, user_id, now, origin)).toBeNull();
  expect(projectOwnerOperationalCheckout(verified, owner, now)).toMatchObject({ outcome: 'payment_review' });
  const summary = (item: typeof base, state = {}) => ({
    ...item, ...state, request_mode: 'operational_visit_v1', workflow_state: 'completed',
    kind: undefined, goals: undefined, approval_revision: undefined, offer: undefined, booking_id: undefined,
    suggestion: undefined, consent_history: undefined, workflow: undefined, operational_clock: undefined, payment_mode: undefined,
  });
  expect(summarizeOwnerOperationalCheckouts([summary(verified), summary(row('void')),
    summary(verified, { test_card_fixture: true })], owner, now, origin))
    .toMatchObject({ completed: 0, totalCents: 0, holdPaid: { completed: 1, totalCents: 2000 },
      paymentReview: { completed: 1, totalCents: 2000 } });
});
