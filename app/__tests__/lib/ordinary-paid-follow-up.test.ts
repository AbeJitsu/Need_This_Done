import { describe, expect, it, vi } from 'vitest';
import { ordinaryPaidWitnessKey, confirmationDispatchKey } from '@/lib/ordinary-live-paid-witness';
import { ordinaryPaidFollowUpInput, planOrdinaryPaidFollowUp, readOrdinaryPaidFollowUp } from '@/lib/ordinary-paid-follow-up';
import type { ReceiptRow } from '@/lib/operational-visit-receipt';
import { ordinaryPaidTipAuthorizationKey, ordinaryPaidTipPreparationDispatchKey } from '@/lib/ordinary-paid-tip-authorization';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/ordinary-stripe-live-booking-hold', () => ({ readOrdinaryLiveHoldPaidCheckout: () => null }));
const mocks = vi.hoisted(() => ({ review: vi.fn(), authorization: vi.fn(), card: vi.fn() }));
vi.mock('@/lib/ordinary-visit-payment-approval', () => ({ ordinaryVisitPaymentReview: mocks.review }));
vi.mock('@/lib/ordinary-final-payment-authorization', () => ({ planOrdinaryFinalPaymentAuthorization: mocks.authorization }));
vi.mock('@/lib/ordinary-booked-live-card', () => ({ readOrdinaryBookedLiveCard: mocks.card }));

const now = Date.parse('2026-12-12T19:30:00Z');
const authorizedAt = '2026-12-12T19:25:00Z';
const startedAt = '2026-12-12T19:26:00.000Z';
const verifiedAt = '2026-12-12T19:27:00.000Z';
const binding = { intentId: 'pi_A', stageDigest: 'a'.repeat(64), authorizedAt };
const witness = {
  kind: 'ordinary_live_paid_witness_v1', ...binding, stripeAccountId: 'acct_A',
  chargeId: 'ch_A', totalCents: 1800, currency: 'usd', verifiedAt,
};
const fixture = () => {
  mocks.review.mockReturnValue({ view: { revision: 7, approval: 'approved' }, basis: { totalCents: 1800, onSiteCents: 1000 }, terms: {} });
  mocks.authorization.mockReturnValue({ state: 'unchanged', record: { ...binding, totalCents: 1800, currency: 'usd' } });
  mocks.card.mockReturnValue({ stripeAccountId: 'acct_A' });
  return {
    id: '00000000-0000-4000-8000-000000000001', user_id: '00000000-0000-4000-8000-000000000002',
    email: 'paid@example.org', updated_at: verifiedAt, visit_scheduled_start: '2026-12-12T18:00:00Z',
    visit_scheduled_end: '2026-12-12T19:20:00Z', visit_change_request: null, intake_context: {
    workflow: { state: 'completed', revision: 7 },
    [confirmationDispatchKey]: { kind: 'ordinary_live_confirmation_dispatch_v1', ...binding, startedAt },
    [ordinaryPaidWitnessKey]: witness,
  } } as ReceiptRow;
};
describe('ordinary paid follow-up', () => {
  it('requires exact paid witness on the dispatched checkout, not just saved authorization', () => {
    const row = fixture();
    const view = readOrdinaryPaidFollowUp(row, 'owner', now);
    expect(view).toMatchObject({ revision: 0, paymentRevision: 7, laborCents: 1000 });
    expect(JSON.stringify(view)).not.toMatch(/pi_A|acct_A|ch_A|stageDigest/);
    for (const changed of [undefined, { ...witness, totalCents: 1801 },
      { ...witness, stripeAccountId: 'acct_B' }, { ...witness, verifiedAt: '2026-12-12T19:25:59.000Z' },
      { ...witness, verifiedAt: '2026-12-12T19:30:01.000Z' }]) {
      expect(readOrdinaryPaidFollowUp({ ...row, intake_context: { ...row.intake_context, [ordinaryPaidWitnessKey]: changed } }, 'owner', now)).toBeNull();
    }
  });
  it('saves independent rating/review/withdrawal without altering workflow or payment proof', () => {
    const row = fixture();
    const review = { permission: 'named', comment: 'Very helpful', displayName: 'A' } as const;
    expect(planOrdinaryPaidFollowUp(row, 'owner', now, { action: 'review', revision: 0, review })).toBeNull();
    const rating = planOrdinaryPaidFollowUp(row, 'owner', now, { action: 'rating', revision: 0, rating: 'happy' });
    expect(rating?.state).toBe('new');
    if (rating?.state !== 'new') throw Error('Missing saved plan');
    expect(rating.next.workflow).toEqual(row.intake_context.workflow);
    expect(rating.next[ordinaryPaidWitnessKey]).toEqual(witness);
    const rated = { ...row, intake_context: rating.next };
    expect(planOrdinaryPaidFollowUp(rated, 'owner', now, { action: 'review', revision: 0, review })).toBeNull();
    const publish = planOrdinaryPaidFollowUp(rated, 'owner', now, { action: 'review', revision: 1, review });
    if (publish?.state !== 'new') throw Error('Missing saved review');
    const withdrawal = planOrdinaryPaidFollowUp({ ...rated, intake_context: publish.next }, 'owner', now,
      { action: 'withdraw_review_permission', revision: 2 });
    expect(withdrawal?.view.review).toEqual({ permission: 'private', comment: 'Very helpful' });
  });
  it('only saves an explicitly selected, labor-only tip choice; no tip and rebooking are independent', () => {
    const row = fixture();
    expect(ordinaryPaidFollowUpInput.safeParse({ action: 'tip', revision: 0, percent: 30 }).success).toBe(false);
    expect(planOrdinaryPaidFollowUp(row, 'owner', now, { action: 'tip', revision: 0, percent: 7 })?.view.tipChoice)
      .toEqual({ percent: 7, cents: 70 });
    expect(planOrdinaryPaidFollowUp(row, 'owner', now, { action: 'tip', revision: 0, percent: 0 })?.view.tipChoice)
      .toEqual({ percent: 0, cents: 0 });
    expect(planOrdinaryPaidFollowUp(row, 'owner', now, { action: 'dismiss_rebooking', revision: 0 })?.view)
      .toMatchObject({ rebookingDismissed: true, tipChoice: null });
  });
});

it('never overwrites tip evidence once a separate preparation was dispatched', () => {
  const row = fixture();
  const chosen = planOrdinaryPaidFollowUp(row, 'owner', now, { action: 'tip', revision: 0, percent: 7 });
  if (chosen?.state !== 'new') throw Error('Missing tip choice');
  const authorized = { ...row, intake_context: { ...chosen.next, [ordinaryPaidTipAuthorizationKey]: { authorized: true } } };
  const result = planOrdinaryPaidFollowUp(authorized, 'owner', now, { action: 'withdraw_tip', revision: 1 });
  expect(result?.state === 'new' && result.next[ordinaryPaidTipAuthorizationKey]).toBeUndefined();
  expect(result?.view.tipChoice).toEqual({ percent: 0, cents: 0 });
  const dispatched = { ...authorized, intake_context: { ...authorized.intake_context, [ordinaryPaidTipPreparationDispatchKey]: { dispatched: true } } };
  expect(planOrdinaryPaidFollowUp(dispatched, 'owner', now, { action: 'withdraw_tip', revision: 1 })).toBeNull();
});
