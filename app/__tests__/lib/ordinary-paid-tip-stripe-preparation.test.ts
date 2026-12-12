import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { planOrdinaryPaidTipAuthorization } from '@/lib/ordinary-paid-tip-authorization';
import { executeOrdinaryPaidTip, ordinaryPaidTipExecutionDispatchKey, prepareOrdinaryPaidTip, readOrdinaryPreparedTip,
  readOrdinaryPaidTipIssuerHandoff, readSettledOrdinaryPaidTip, recoverOrdinaryPreparedTip } from '@/lib/ordinary-paid-tip-stripe-preparation';
import type { ReceiptRow } from '@/lib/operational-visit-receipt';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/ordinary-stripe-live-booking-hold', () => ({
  ordinaryLiveHoldPaidWitnessKey: 'operationalOrdinaryLiveHoldPaidWitness',
}));
const mocks = vi.hoisted(() => ({ scope: vi.fn(), base: vi.fn(), witness: vi.fn(), card: vi.fn(),
  enabled: vi.fn(), paidEnabled: vi.fn(), customerEnabled: vi.fn(), create: vi.fn(), retrieve: vi.fn(), confirm: vi.fn(), list: vi.fn() }));
vi.mock('stripe', () => ({ default: class { paymentIntents = { create: mocks.create, retrieve: mocks.retrieve, confirm: mocks.confirm, list: mocks.list }; } }));
vi.mock('@/lib/ordinary-paid-checkout-evidence', () => ({
  readOrdinaryPaidCheckoutScope: mocks.scope, readSavedOrdinaryPaidCheckout: mocks.base,
}));
vi.mock('@/lib/ordinary-stripe-confirm-payment', () => ({
  ordinaryStripeCustomerPaymentEnabled: mocks.customerEnabled, ordinaryStripePaidWitnessEnabled: mocks.paidEnabled, readOrdinaryStripePaidWitness: mocks.witness,
}));
vi.mock('@/lib/ordinary-stripe-live-card-adapter', () => ({ recheckOrdinaryBookedLiveCard: mocks.card }));
vi.mock('@/lib/ordinary-visit-unconfirmed-stripe', () => ({ ordinaryUnconfirmedStripeEnabled: mocks.enabled }));

const origin = 'https://example.invalid';
const visitId = '00000000-0000-4000-8000-000000000001';
const now = Date.parse('2026-12-12T20:00:00Z');
const at = (minutesAgo: number) => new Date(now - minutesAgo * 60000).toISOString();
const paid = { witness: { intentId: 'pi_Base', chargeId: 'ch_Base', stageDigest: 'a'.repeat(64), currency: 'usd',
  totalCents: 3500, authorizedAt: at(8), verifiedAt: at(7) }, startedAt: at(7.5) };
const row = (patch: Record<string, unknown> = {}) => ({ id: visitId, user_id: 'customer', updated_at: at(0),
  intake_context: { operationalVisitTip: { percent: 7, cents: 140, selectedAt: at(4) }, ...patch } } as ReceiptRow);
const choice = { percent: 7, tipCents: 140, paymentRevision: 7, authorizeExactTip: true };
const owner = 'owner';

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(now);
  vi.stubEnv('CALMER_ORDINARY_PAID_TIP_PREPARATION_ENABLED', 'true');
  vi.stubEnv('CALMER_ORDINARY_STRIPE_LIVE_CARD_ACCOUNT_ID', 'acct_A');
  vi.stubEnv('CALMER_ORDINARY_STRIPE_LIVE_INTENT_SECRET_KEY', 'rk_live_Stub');
  mocks.enabled.mockReturnValue(true);
  mocks.paidEnabled.mockReturnValue(true);
  mocks.scope.mockImplementation(current => ({ row: current, consent: { revision: 7 },
    card: { mode: 'live', stripeAccountId: 'acct_A', stripeCustomerId: 'cus_Customer', paymentMethodId: 'pm_Customer' },
    basis: { visitId, bookingId: 'booking', agreementId: 'agreement', rateVersion: 'version', onSiteCents: 2000 } }));
  mocks.base.mockReturnValue(paid);
  mocks.witness.mockResolvedValue({ ...paid.witness, verifiedAt: at(0) });
  mocks.card.mockResolvedValue(true);
  mocks.create.mockResolvedValue({ id: 'pi_Tip', livemode: true });
});
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

function authorized() {
  const plan = planOrdinaryPaidTipAuthorization(row(), owner, now, choice);
  if (plan?.state !== 'new') throw Error('Missing test authorization');
  return row(plan.next);
}

it('creates one exact separate unconfirmed intent only after a proven immutable write', async () => {
  let committed: ReceiptRow | undefined;
  const save = vi.fn(async next => (committed = row(next)));
  mocks.retrieve.mockImplementation(async id => ({
    id, object: 'payment_intent', livemode: true, status: 'requires_confirmation', confirmation_method: 'automatic',
    capture_method: 'automatic', amount: 140, amount_received: 0, amount_capturable: 0, currency: 'usd',
    customer: 'cus_Customer', payment_method: 'pm_Customer', payment_method_types: ['card'], latest_charge: null,
    metadata: mocks.create.mock.calls[0][0].metadata, client_secret: 'never returned',
  }));
  const original = authorized();
  const prepared = await prepareOrdinaryPaidTip(original, owner, origin, save, () => true);
  expect(prepared).toMatchObject({ intentId: 'pi_Tip', operationKey: expect.stringMatching(/^calmer:live:visit-tip:v1:/) });
  expect(prepared).not.toHaveProperty('client_secret');
  expect(save).toHaveBeenCalledOnce();
  expect(mocks.create).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    amount: 140, confirm: false, capture_method: 'automatic', customer: 'cus_Customer', payment_method: 'pm_Customer',
  }), { stripeAccount: 'acct_A', idempotencyKey: prepared?.operationKey });
  if (!committed) throw Error('Missing committed receipt');
  expect(await prepareOrdinaryPaidTip(committed, owner, origin, save, () => true)).toBeNull();
  expect(mocks.create).toHaveBeenCalledOnce();
  expect(await readOrdinaryPreparedTip(committed, owner, origin, prepared)).toEqual(prepared);
  expect(await readOrdinaryPreparedTip(committed, owner, origin, { ...prepared, intentId: 'pi_Base' })).toBeNull();
});

it('rejects default-off, test keys, changed base, detached card, and stale CAS before creating', async () => {
  const original = authorized();
  const guard = vi.fn(() => true);
  const save = vi.fn(async next => row({ ...next, workflow: 'changed' }));
  const run = () => prepareOrdinaryPaidTip(original, owner, origin, save, guard);
  vi.stubEnv('CALMER_ORDINARY_PAID_TIP_PREPARATION_ENABLED', '');
  expect(await run()).toBeNull();
  vi.stubEnv('CALMER_ORDINARY_PAID_TIP_PREPARATION_ENABLED', 'true');
  vi.stubEnv('CALMER_ORDINARY_STRIPE_LIVE_INTENT_SECRET_KEY', 'rk_test_Stub');
  expect(await run()).toBeNull();
  expect(mocks.witness).not.toHaveBeenCalled();
  vi.stubEnv('CALMER_ORDINARY_STRIPE_LIVE_INTENT_SECRET_KEY', 'rk_live_Stub');
  mocks.witness.mockResolvedValueOnce({ ...paid.witness, chargeId: 'ch_Other', verifiedAt: at(0) });
  expect(await run()).toBeNull();
  mocks.card.mockResolvedValueOnce(false);
  expect(await run()).toBeNull();
  expect(save).not.toHaveBeenCalled();
  expect(await run()).toBeNull();
  expect(save).toHaveBeenCalledOnce();
  expect(mocks.create).not.toHaveBeenCalled();
});


it('executes an exact ordinary tip once; a lost response can only be verified', async () => {
  vi.stubEnv('CALMER_ORDINARY_PAID_TIP_EXECUTION_ENABLED', 'true');
  let committed: ReceiptRow | undefined;
  let charged = false;
  const save = vi.fn(async next => (committed = row(next)));
  mocks.retrieve.mockImplementation(async id => ({
    id, object: 'payment_intent', livemode: true, status: charged ? 'succeeded' : 'requires_confirmation',
    confirmation_method: 'automatic', capture_method: 'automatic', amount: 140,
    amount_received: charged ? 140 : 0, amount_capturable: 0, currency: 'usd',
    customer: 'cus_Customer', payment_method: 'pm_Customer', payment_method_types: ['card'],
    latest_charge: charged ? { id: 'ch_Tip', object: 'charge', livemode: true, payment_intent: 'pi_Tip',
      customer: 'cus_Customer', payment_method: 'pm_Customer', amount: 140, amount_captured: 140, currency: 'usd',
      status: 'succeeded', paid: true, captured: true, refunded: false, disputed: false, amount_refunded: 0, created: now / 1000 } : null,
    metadata: mocks.create.mock.calls[0][0].metadata,
  }));
  const prepared = await prepareOrdinaryPaidTip(authorized(), owner, origin, save, () => true);
  if (!committed || !prepared) throw Error('Missing prepared tip');
  const snapshot = committed;
  const { authorizeExactTip: _, ...rest } = choice;
  const request = { ...rest, confirmExactTip: true };
  expect(await readSettledOrdinaryPaidTip(snapshot, owner, origin, prepared)).toBeNull();
  expect(await executeOrdinaryPaidTip(snapshot, owner, origin, prepared, { ...request, tipCents: 141 }, save, () => true)).toBeNull();
  expect(mocks.confirm).not.toHaveBeenCalled();
  mocks.confirm.mockImplementation(async () => { charged = true; throw new Error('lost reply'); });
  expect(await executeOrdinaryPaidTip(snapshot, owner, origin, prepared, request, save, () => true)).toBeNull();
  if (!committed) throw Error('Missing durable execution');
  expect(committed.intake_context).toHaveProperty(ordinaryPaidTipExecutionDispatchKey);
  expect(mocks.confirm).toHaveBeenCalledExactlyOnceWith('pi_Tip', { error_on_requires_action: true },
    { stripeAccount: 'acct_A', idempotencyKey: prepared.operationKey.replace(/:prepare$/, ':confirm') });
  expect(await executeOrdinaryPaidTip(committed, owner, origin, prepared, request, save, () => true)).toBeNull();
  expect(mocks.confirm).toHaveBeenCalledOnce();
  expect(await readSettledOrdinaryPaidTip(committed, owner, origin, prepared)).toEqual({ tipCents: 140, status: 'paid' });
  mocks.witness.mockResolvedValueOnce(null);
  expect(await readSettledOrdinaryPaidTip(committed, owner, origin, prepared)).toBeNull();
});

it('only reconciles one exact unlinked tip intent from the original dispatch window', async () => {
  let committed: ReceiptRow | undefined;
  mocks.create.mockRejectedValueOnce(new Error('lost creation response'));
  expect(await prepareOrdinaryPaidTip(authorized(), owner, origin, async next => (committed = row(next)), () => true)).toBeNull();
  if (!committed) throw Error('Missing preparation dispatch');
  const metadata = mocks.create.mock.calls[0][0].metadata;
  const candidate = { id: 'pi_Found', created: now / 1000, metadata };
  mocks.list.mockResolvedValueOnce({ object: 'list', has_more: false, data: [candidate, { ...candidate, id: 'pi_Ambiguous' }] });
  expect(await recoverOrdinaryPreparedTip(committed, owner, origin)).toBeNull();
  expect(mocks.retrieve).not.toHaveBeenCalled();
  mocks.list.mockResolvedValue({ object: 'list', has_more: false, data: [candidate] });
  mocks.retrieve.mockResolvedValue({ ...candidate, object: 'payment_intent', livemode: true, status: 'requires_confirmation',
    confirmation_method: 'automatic', capture_method: 'automatic', amount: 140, amount_received: 0,
    amount_capturable: 0, currency: 'usd', customer: 'cus_Customer', payment_method: 'pm_Customer',
    payment_method_types: ['card'], latest_charge: null });
  expect(await recoverOrdinaryPreparedTip(committed, owner, origin))
    .toEqual({ intentId: 'pi_Found', operationKey: metadata.calmer_tip_operation });
  expect(mocks.create).toHaveBeenCalledOnce();
  expect(mocks.confirm).not.toHaveBeenCalled();
});


it('hands off only one already-dispatched exact live tip challenge with a trusted live key', async () => {
  vi.stubEnv('CALMER_ORDINARY_PAID_TIP_EXECUTION_ENABLED', 'true');
  vi.stubEnv('CALMER_ORDINARY_PAID_TIP_ISSUER_ENABLED', 'true');
  vi.stubEnv('NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY', 'pk_live_Stub');
  mocks.customerEnabled.mockReturnValue(true);
  let committed: ReceiptRow | undefined;
  const save = vi.fn(async next => (committed = row(next)));
  let challenge: Record<string, unknown> | null = null;
  mocks.retrieve.mockImplementation(async id => ({
    id, object: 'payment_intent', livemode: true, status: 'requires_confirmation', confirmation_method: 'automatic',
    capture_method: 'automatic', amount: 140, amount_received: 0, amount_capturable: 0, currency: 'usd',
    customer: 'cus_Customer', payment_method: 'pm_Customer', payment_method_types: ['card'], latest_charge: null,
    metadata: mocks.create.mock.calls[0][0].metadata, ...challenge,
  }));
  const prepared = await prepareOrdinaryPaidTip(authorized(), owner, origin, save, () => true);
  if (!committed || !prepared) throw Error('Missing prepared test evidence');
  const exact = { percent: 7, tipCents: 140, paymentRevision: 7, confirmExactTip: true };
  expect(await readOrdinaryPaidTipIssuerHandoff(committed, owner, origin, prepared, exact)).toBeNull();
  mocks.confirm.mockImplementationOnce(async () => {
    challenge = { status: 'requires_action', next_action: { type: 'use_stripe_sdk' },
      client_secret: 'pi_Tip_secret_Fake' };
  });
  expect(await executeOrdinaryPaidTip(committed, owner, origin, prepared, exact, save, () => true)).toBeNull();
  expect(mocks.confirm).toHaveBeenCalledExactlyOnceWith('pi_Tip', {
    use_stripe_sdk: true, return_url: origin + '/my-visits?receipt=' + visitId,
  }, { stripeAccount: 'acct_A', idempotencyKey: prepared.operationKey.replace(/:prepare$/, ':confirm') });
  if (!committed || !challenge) throw Error('Missing exact execution claim');
  const handoff = () => readOrdinaryPaidTipIssuerHandoff(committed!, owner, origin, prepared, exact);
  expect(await handoff()).toEqual({ outcome: 'verify_tip_with_bank', revision: 7, totalCents: 3500, tipCents: 140,
    publishableKey: 'pk_live_Stub', account: 'acct_A', clientSecret: 'pi_Tip_secret_Fake' });
  const original: Record<string, unknown> = challenge;
  for (const foreign of [{ livemode: false }, { amount: 141 }, { customer: 'cus_Other' },
    { payment_method: 'pm_Other' }, { next_action: { type: 'redirect_to_url' } }, { client_secret: 'pi_Base_secret_Fake' }]) {
    challenge = { ...original, ...foreign };
    expect(await handoff()).toBeNull();
  }
  challenge = original;
  vi.stubEnv('NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY', 'pk_test_Stub');
  expect(await handoff()).toBeNull();
  expect(mocks.confirm).toHaveBeenCalledOnce();
});
