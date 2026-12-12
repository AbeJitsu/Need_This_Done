import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ordinaryPaidTipAuthorizationKey, ordinaryPaidTipPreparationDispatchKey, planOrdinaryPaidTipAuthorization,
  planOrdinaryPaidTipPreparation, readOrdinaryPaidTipAuthorization } from '@/lib/ordinary-paid-tip-authorization';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/ordinary-stripe-live-booking-hold', () => ({
  ordinaryLiveHoldPaidWitnessKey: 'operationalOrdinaryLiveHoldPaidWitness',
}));
const evidence = vi.hoisted(() => ({ scope: vi.fn(), paid: vi.fn() }));
vi.mock('@/lib/ordinary-paid-checkout-evidence', () => ({
  readOrdinaryPaidCheckoutScope: evidence.scope,
  readSavedOrdinaryPaidCheckout: evidence.paid,
}));

const now = Date.parse('2026-12-12T20:00:00Z');
const owner = 'owner';
const at = (minutesAgo: number) => new Date(now - minutesAgo * 60000).toISOString();
const paid = { witness: { intentId: 'pi_Original', chargeId: 'ch_Original', stageDigest: 'a'.repeat(64), currency: 'usd',
  totalCents: 3500, authorizedAt: at(8), verifiedAt: at(7) } };
const tip = { percent: 7, cents: 140, selectedAt: at(4) };
const row = (patch: Record<string, unknown> = {}) => ({ id: 'visit', user_id: 'customer',
  intake_context: { operationalVisitTip: tip, workflow: { revision: 7 }, ...patch } });
const choice = { percent: 7, tipCents: 140, paymentRevision: 7, authorizeExactTip: true };

beforeEach(() => {
  vi.resetAllMocks();
  evidence.scope.mockImplementation(current => ({ row: current, consent: { revision: 7 },
    card: { mode: 'live', stripeAccountId: 'acct_A', stripeCustomerId: 'cus_Customer', paymentMethodId: 'pm_Customer' },
    basis: { bookingId: 'booking', agreementId: 'agreement', rateVersion: 'version', onSiteCents: 2000 } }));
  evidence.paid.mockReturnValue(paid);
});

describe('ordinary paid gratuity authorization', () => {
  it('requires the live paid witness, exact labor-based amount, newer choice and separate opt-in', () => {
    for (const override of [{ authorizeExactTip: false }, { percent: 0, tipCents: 0 },
      { percent: 25 }, { tipCents: 245 }, { paymentRevision: 8 }, { intentId: 'pi_Original' }]) {
      expect(planOrdinaryPaidTipAuthorization(row(), owner, now, { ...choice, ...override })).toBeNull();
    }
    expect(planOrdinaryPaidTipAuthorization(row({ operationalVisitTip: { ...tip, selectedAt: at(9) } }), owner, now, choice)).toBeNull();
    expect(planOrdinaryPaidTipAuthorization(row({ operationalVisitTip: { ...tip, cents: 245 } }), owner, now, choice)).toBeNull();
    evidence.paid.mockReturnValueOnce(null);
    expect(planOrdinaryPaidTipAuthorization(row(), owner, now, choice)).toBeNull();
    const live = evidence.scope(row());
    evidence.scope.mockReturnValueOnce({ ...live, card: { ...live.card, mode: 'test' } });
    expect(planOrdinaryPaidTipAuthorization(row(), owner, now, choice)).toBeNull();
    expect(planOrdinaryPaidTipPreparation(row(), owner, now)).toBeNull();
  });

  it('keeps immutable authorization and one separate preparation key; retries cannot dispatch again', () => {
    const authorization = planOrdinaryPaidTipAuthorization(row(), owner, now, choice);
    if (authorization?.state !== 'new') throw Error('Missing authorized choice');
    expect(authorization.next.workflow).toEqual({ revision: 7 });
    const authorized = row(authorization.next);
    expect(planOrdinaryPaidTipAuthorization(authorized, owner, now + 1000, choice))
      .toMatchObject({ state: 'unchanged', view: { percent: 7, tipCents: 140, state: 'authorized' } });
    const preparation = planOrdinaryPaidTipPreparation(authorized, owner, now + 1000);
    if (preparation?.state !== 'new') throw Error('Missing preparation claim');
    expect(preparation.claim.operationKey).toMatch(/^calmer:live:visit-tip:v1:[a-f0-9]{64}:prepare$/);
    expect(planOrdinaryPaidTipPreparation(authorized, owner, now + 2000))
      .toMatchObject({ claim: { operationKey: preparation.claim.operationKey } });
    const claimed = row(preparation.next);
    expect(planOrdinaryPaidTipPreparation(claimed, owner, now + 2000))
      .toEqual({ state: 'already_claimed', view: { state: 'preparation_claimed', percent: 7, tipCents: 140, paymentRevision: 7 } });
    expect(JSON.stringify(preparation.view)).not.toMatch(/pi_Original|ch_Original|pm_Customer|operationKey|basisDigest/);
    expect(readOrdinaryPaidTipAuthorization(row({ ...preparation.next,
      [ordinaryPaidTipPreparationDispatchKey]: { ...preparation.claim, operationKey: 'wrong' } }), owner, now + 2000)).toBeNull();
    expect(planOrdinaryPaidTipPreparation(row({ ...authorization.next, operationalVisitTip: { percent: 0, cents: 0, selectedAt: at(1) } }),
      owner, now + 2000)).toBeNull();
    evidence.paid.mockReturnValue({ witness: { ...paid.witness, chargeId: 'ch_Changed' } });
    expect(planOrdinaryPaidTipPreparation(authorized, owner, now + 2000)).toBeNull();
    expect(authorization.next).toHaveProperty(ordinaryPaidTipAuthorizationKey);
  });
});
