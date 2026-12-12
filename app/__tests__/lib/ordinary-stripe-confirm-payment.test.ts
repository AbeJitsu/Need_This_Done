import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { readOrdinaryStripeIssuerHandoff, readOrdinaryStripeConfirmation, readOrdinaryStripePaidWitness, submitOrdinaryStripeConfirmation } from '@/lib/ordinary-stripe-confirm-payment';
import type { ReceiptRow } from '@/lib/operational-visit-receipt';

const mock = vi.hoisted(() => ({ retrieve: vi.fn(), confirm: vi.fn(), capture: vi.fn(), create: vi.fn(),
  enabled: vi.fn(), authorization: vi.fn(), review: vi.fn(), card: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('stripe', () => ({ default: class { paymentIntents = mock; } }));
vi.mock('@/lib/ordinary-visit-unconfirmed-stripe', () => ({ ordinaryUnconfirmedStripeEnabled: mock.enabled }));
vi.mock('@/lib/ordinary-final-payment-authorization', () => ({ planOrdinaryFinalPaymentAuthorization: mock.authorization }));
vi.mock('@/lib/ordinary-visit-payment-approval', () => ({ ordinaryVisitPaymentReview: mock.review }));
vi.mock('@/lib/ordinary-booked-live-card', () => ({ readOrdinaryBookedLiveCard: mock.card }));

const id = '00000000-0000-4000-8000-000000000001';
const owner = '00000000-0000-4000-8000-000000000002';
const row = { id, intake_context: {} } as ReceiptRow;
const origin = 'https://book.example.com';
const now = Date.parse('2026-12-12T00:10:00Z');
const auth = { intentId: 'pi_A', stageDigest: 'a'.repeat(64), totalCents: 900, authorizedAt: new Date(now).toISOString() };
const consent = { action: 'authorize_prepared_visit_payment', totalCents: 900, revision: 7, authorizeExactCharge: true } as const;
const intent = { id: 'pi_A', object: 'payment_intent', livemode: true, currency: 'usd', amount: 900,
  amount_received: 0, amount_capturable: 0, confirmation_method: 'automatic', capture_method: 'automatic_async',
  customer: 'cus_A', payment_method: 'pm_A', payment_method_types: ['card'],
  metadata: { calmer_purpose: 'ordinary_visit_checkout_v1', calmer_stage_digest: auth.stageDigest },
  status: 'requires_confirmation', client_secret: 'not-returned' };

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(now);
  for (const [key, value] of Object.entries({
    CALMER_ORDINARY_STRIPE_CONFIRM_SECRET_KEY: 'rk_live_Fictional',
    CALMER_ORDINARY_STRIPE_LIVE_CARD_ACCOUNT_ID: 'acct_A',
    CALMER_ORDINARY_FINAL_PAYMENT_AUTHORIZATION_ENABLED: 'true', CALMER_ORDINARY_STRIPE_CONFIRM_ENABLED: 'true',
  })) vi.stubEnv(key, value);
  mock.enabled.mockReturnValue(true);
  mock.authorization.mockReturnValue({ state: 'unchanged', record: auth });
  mock.review.mockReturnValue({ terms: {} });
  mock.card.mockReturnValue({ stripeAccountId: 'acct_A', stripeCustomerId: 'cus_A', paymentMethodId: 'pm_A' });
  mock.retrieve.mockResolvedValue(intent);
});
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

it('submits only the exact saved intent, with the same key and without returning issuer credentials', async () => {
  const check = vi.fn(async () => true);
  mock.confirm.mockResolvedValue({ ...intent, status: 'requires_action' });
  const submit = () => submitOrdinaryStripeConfirmation(row, owner, origin, consent, check);
  expect(await submit()).toEqual({ outcome: 'issuer_verification_required' });
  expect(mock.confirm).toHaveBeenCalledWith('pi_A', { use_stripe_sdk: true, return_url: origin + '/my-visits?receipt=' + id },
    { stripeAccount: 'acct_A', idempotencyKey: 'calmer-visit-confirm-v1:acct_A:pi_A' });
  expect(await submit()).toEqual({ outcome: 'issuer_verification_required' });
  expect(mock.confirm.mock.calls[0]).toEqual(mock.confirm.mock.calls[1]);
  mock.retrieve.mockResolvedValueOnce({ ...intent, status: 'requires_action' });
  expect(await submit()).toEqual({ outcome: 'issuer_verification_required' });
  expect(mock.confirm).toHaveBeenCalledTimes(2);
  expect(mock.capture).not.toHaveBeenCalled();
  expect(mock.create).not.toHaveBeenCalled();
});

it('does not submit without eligibility, a timely authorization, a fresh guard and exact provider evidence', async () => {
  const check = vi.fn(async () => false);
  const submit = () => submitOrdinaryStripeConfirmation(row, owner, origin, consent, check);
  vi.stubEnv('CALMER_ORDINARY_STRIPE_CONFIRM_ENABLED', 'false');
  expect(await submit()).toEqual({ outcome: 'unverified' });
  vi.stubEnv('CALMER_ORDINARY_STRIPE_CONFIRM_ENABLED', 'true');
  mock.authorization.mockReturnValueOnce({ state: 'new', record: auth });
  expect(await submit()).toEqual({ outcome: 'unverified' });
  expect(mock.retrieve).not.toHaveBeenCalled();
  expect(await submit()).toEqual({ outcome: 'unverified' });
  check.mockResolvedValue(true);
  mock.retrieve.mockResolvedValueOnce({ ...intent, amount: 901 });
  expect(await submit()).toEqual({ outcome: 'unverified' });
  vi.setSystemTime(now + 20 * 60 * 60 * 1000);
  expect(await submit()).toEqual({ outcome: 'unverified' });
  expect(check).toHaveBeenCalledTimes(1);
  expect(mock.confirm).not.toHaveBeenCalled();
});

it('reads success only for the exact captured total and distinguishes processing and decline', async () => {
  const read = () => readOrdinaryStripeConfirmation(row, owner, origin, consent);
  for (const [evidence, outcome] of [
    [{ ...intent, status: 'succeeded', amount_received: 900 }, 'paid'],
    [{ ...intent, status: 'succeeded', amount_received: 899 }, 'unverified'],
    [{ ...intent, status: 'succeeded', amount_received: 900, livemode: false }, 'unverified'],
    [{ ...intent, status: 'processing' }, 'processing'],
    [{ ...intent, status: 'requires_payment_method', payment_method: null }, 'not_paid'],
  ] as const) {
    mock.retrieve.mockResolvedValueOnce(evidence);
    expect(await read()).toEqual({ outcome });
  }
  expect(mock.confirm).not.toHaveBeenCalled();
});


it('returns an ephemeral handoff only for the exact live visit requiring Stripe bank verification', async () => {
  const read = () => readOrdinaryStripeIssuerHandoff(row, owner, origin, consent);
  expect(await read()).toBeNull();
  expect(mock.retrieve).not.toHaveBeenCalled();
  vi.stubEnv('CALMER_ORDINARY_STRIPE_CUSTOMER_PAYMENT_ENABLED', 'true');
  vi.stubEnv('NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY', 'pk_live_Fictional');
  const needsAction = { ...intent, status: 'requires_action', next_action: { type: 'use_stripe_sdk' }, client_secret: 'pi_A_secret_Fictional' };
  for (const unverified of [intent, { ...needsAction, client_secret: 'pi_B_secret_Fictional' },
    { ...needsAction, next_action: { type: 'redirect_to_url' } }, { ...needsAction, amount: 901 }]) {
    mock.retrieve.mockResolvedValueOnce(unverified);
    expect(await read()).toBeNull();
  }
  mock.retrieve.mockResolvedValueOnce(needsAction);
  expect(await read()).toEqual({ outcome: 'verify_with_bank', revision: 7, totalCents: 900, account: 'acct_A',
    publishableKey: 'pk_live_Fictional', clientSecret: 'pi_A_secret_Fictional' });
  expect(mock.confirm).not.toHaveBeenCalled();
  expect(mock.capture).not.toHaveBeenCalled();
});

it('records no ordinary paid witness unless an exact independently read charge is settled and unrefunded', async () => {
  const read = () => readOrdinaryStripePaidWitness(row, owner, origin, consent, auth.authorizedAt);
  expect(await read()).toBeNull();
  expect(mock.retrieve).not.toHaveBeenCalled();
  vi.stubEnv('CALMER_ORDINARY_STRIPE_PAID_WITNESS_ENABLED', 'true');
  const charge = { id: 'ch_A', object: 'charge', livemode: true, payment_intent: 'pi_A', customer: 'cus_A', payment_method: 'pm_A',
    currency: 'usd', amount: 900, amount_captured: 900, captured: true, paid: true, status: 'succeeded', disputed: false, refunded: false,
    amount_refunded: 0, created: Math.floor(now / 1000) };
  const paidIntent = { ...intent, status: 'succeeded', amount_received: 900 };
  for (const latest_charge of ['ch_A', { ...charge, amount_captured: 899 }, { ...charge, payment_method: 'pm_B' },
    { ...charge, disputed: true }, { ...charge, amount_refunded: 1 }, { ...charge, livemode: false }, { ...charge, created: charge.created - 1 }]) {
    mock.retrieve.mockResolvedValueOnce({ ...paidIntent, latest_charge });
    expect(await read()).toBeNull();
  }
  mock.retrieve.mockResolvedValueOnce({ ...paidIntent, latest_charge: charge });
  expect(await read()).toEqual({ kind: 'ordinary_live_paid_witness_v1', intentId: 'pi_A', chargeId: 'ch_A', stageDigest: auth.stageDigest,
    stripeAccountId: 'acct_A', totalCents: 900, currency: 'usd', authorizedAt: auth.authorizedAt, verifiedAt: auth.authorizedAt });
  expect(mock.retrieve).toHaveBeenLastCalledWith('pi_A', { expand: ['latest_charge'] }, { stripeAccount: 'acct_A' });
  expect(mock.confirm).not.toHaveBeenCalled();
});
