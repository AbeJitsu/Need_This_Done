import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { readOrdinaryVisitTipReview } from '@/lib/ordinary-visit-tip-review';
import type { ReceiptRow } from '@/lib/operational-visit-receipt';

const { review, settlement } = vi.hoisted(() => ({ review: vi.fn(), settlement: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/ordinary-visit-payment-approval', () => ({ ordinaryVisitPaymentReview: review }));
vi.mock('@/lib/ordinary-stripe-confirm-payment', () => ({ readOrdinaryStripeConfirmation: settlement }));

const row = { intake_context: { operationalVisitTip: { percent: 20, cents: 600 } } } as unknown as ReceiptRow;
const origin = 'https://service.example';
const owner = 'owner';
const run = () => readOrdinaryVisitTipReview(row, owner, origin, 155);

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('CALMER_ORDINARY_VISIT_TIP_REVIEW_ENABLED', 'true');
  review.mockReturnValue({ view: { approval: 'approved', revision: 4, totalCents: 4500 }, basis: { onSiteCents: 3000 } });
  settlement.mockResolvedValue({ outcome: 'paid' });
});
afterEach(() => vi.unstubAllEnvs());

it('suggests 7% without carrying over a prior choice and uses existing percentages on work only after the exact payment settles', async () => {
  expect(await run()).toEqual({ outcome: 'review_optional_tip', currency: 'usd', revision: 4, defaultPercent: 7,
    choices: [{ percent: 0, cents: 0 }, { percent: 7, cents: 210 }, { percent: 15, cents: 450 }, { percent: 25, cents: 750 }] });
  expect(settlement).toHaveBeenCalledWith(row, owner, origin,
    { action: 'authorize_prepared_visit_payment', authorizeExactCharge: true, revision: 4, totalCents: 4500 });
});

it('does not check the provider when disabled or there is no eligible completed visit', async () => {
  vi.stubEnv('CALMER_ORDINARY_VISIT_TIP_REVIEW_ENABLED', 'false');
  expect(await run()).toBeNull();
  expect(review).not.toHaveBeenCalled();
  vi.stubEnv('CALMER_ORDINARY_VISIT_TIP_REVIEW_ENABLED', 'true');
  review.mockReturnValueOnce(null).mockReturnValueOnce({ view: { approval: 'required' } })
    .mockReturnValueOnce({ view: { approval: 'approved' }, basis: { onSiteCents: 0 } });
  for (let i = 0; i < 3; i++) expect(await run()).toBeNull();
  expect(settlement).not.toHaveBeenCalled();
});

it('keeps pending, unconfirmed, and unverifiable payments ineligible', async () => {
  for (const outcome of ['not_confirmed', 'not_paid', 'canceled', 'unverified', 'processing', 'issuer_verification_required']) {
    settlement.mockResolvedValueOnce({ outcome });
    expect(await run()).toBeNull();
  }
});

it('does not suggest a rounded-to-zero tip', async () => {
  review.mockReturnValue({ view: { approval: 'approved', revision: 4, totalCents: 7 }, basis: { onSiteCents: 7 } });
  expect(await run()).toMatchObject({ defaultPercent: 0, choices: [{ percent: 0, cents: 0 },
    { percent: 15, cents: 1 }, { percent: 25, cents: 2 }] });
});
