import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ordinaryUnconfirmedStripeKey, prepareOrdinaryUnconfirmedStripe, recoverOrdinaryUnconfirmedStripe } from '@/lib/ordinary-visit-unconfirmed-stripe';

const mock = vi.hoisted(() => ({ create: vi.fn(), retrieve: vi.fn(), list: vi.fn(), confirm: vi.fn(), capture: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('stripe', () => ({ default: class { paymentIntents = mock; } }));

const uuid = (n: number) => '00000000-0000-4000-8000-00000000000' + n;
const origin = 'https://book.example.com';
const now = Date.parse('2026-12-11T21:00:00Z');
const iso = (t: number) => new Date(t).toISOString();
const terms = { version: 'visit_total_review_v1', visitId: uuid(1), userId: uuid(2), bookingId: uuid(3), agreementId: uuid(4),
  approvalRevision: 2, rateVersion: 'rates-v1', acceptedAt: iso(now - 10000) };
const { version: _version, acceptedAt: _acceptedAt, ...booking } = terms;
const record = { kind: 'ordinary_visit_payment_stage_v1', terms, approvedAt: iso(now - 500), stagedAt: iso(now - 500),
  basis: { ...booking, currency: 'usd', endedAtMs: now - 1000, totalCents: 500,
    travelMinutes: 2, onSiteMinutes: 3, travelCents: 200, onSiteCents: 300 },
  card: { mode: 'live', stripeAccountId: 'acct_A', stripeCustomerId: 'cus_A', paymentMethodId: 'pm_A' } };
const evidence = { id: 'pi_A', object: 'payment_intent', livemode: true, status: 'requires_confirmation',
  amount: 500, amount_received: 0, amount_capturable: 0, currency: 'usd', customer: 'cus_A',
  payment_method: 'pm_A', payment_method_types: ['card'], client_secret: 'not-returned' };

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(now);
  for (const [key, value] of Object.entries({
    ENV_TARGET: 'cloud', VERCEL_ENV: 'production', OFFLINE_ASSEMBLY_PROOF: 'false',
    CALMER_ORDINARY_UNCONFIRMED_STRIPE_INTENT_ENABLED: 'true', CALMER_ORDINARY_PAYMENT_STAGE_ENABLED: 'true',
    CALMER_ORDINARY_CHECKOUT_CARD_PREFLIGHT_ENABLED: 'true', CALMER_ORDINARY_STRIPE_LIVE_CARD_ORIGIN: origin,
    CALMER_ORDINARY_STRIPE_LIVE_CARD_ACCOUNT_ID: 'acct_A', CALMER_ORDINARY_STRIPE_LIVE_INTENT_SECRET_KEY: 'rk_live_Fictional',
  })) vi.stubEnv(key, value);
  mock.create.mockImplementation(async info => ({ ...evidence, metadata: info.metadata }));
});
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

it('creates only an unconfirmed exact intent, reuses one key on retries, and reads a linked intent without creating', async () => {
  const result = await prepareOrdinaryUnconfirmedStripe(origin, record, {});
  expect(result).toEqual({ intentId: 'pi_A', stageDigest: expect.stringMatching(/^[a-f0-9]{64}$/), alreadyLinked: false });
  expect(mock.create).toHaveBeenCalledWith({
    amount: 500, currency: 'usd', customer: 'cus_A', payment_method: 'pm_A', payment_method_types: ['card'],
    confirm: false, metadata: { calmer_purpose: 'ordinary_visit_checkout_v1', calmer_stage_digest: result?.stageDigest },
  }, { stripeAccount: 'acct_A', idempotencyKey: 'calmer-visit-intent-v1:acct_A:' + uuid(1) });
  expect(await prepareOrdinaryUnconfirmedStripe(origin, record, {})).toEqual(result);
  expect(mock.create.mock.calls[0]).toEqual(mock.create.mock.calls[1]);
  const ctx = { [ordinaryUnconfirmedStripeKey]: { intentId: 'pi_A', stageDigest: result?.stageDigest } };
  mock.retrieve.mockResolvedValue({ ...evidence, metadata: mock.create.mock.calls[0][0].metadata });
  expect(await prepareOrdinaryUnconfirmedStripe(origin, record, ctx)).toMatchObject({ alreadyLinked: true });
  expect(mock.retrieve).toHaveBeenCalledWith('pi_A', { stripeAccount: 'acct_A' });
  expect(mock.create).toHaveBeenCalledTimes(2);
  expect(mock.confirm).not.toHaveBeenCalled();
  expect(mock.capture).not.toHaveBeenCalled();
});

it('fails closed on a stale claim, mismatched account, unknown result, or a link with a different digest', async () => {
  expect(await prepareOrdinaryUnconfirmedStripe(origin, { ...record, stagedAt: iso(now - 20 * 60 * 60 * 1000) }, {})).toBeNull();
  expect(await prepareOrdinaryUnconfirmedStripe(origin, { ...record, card: { ...record.card, stripeAccountId: 'acct_B' } }, {})).toBeNull();
  expect(await prepareOrdinaryUnconfirmedStripe(origin, record, {
    [ordinaryUnconfirmedStripeKey]: { intentId: 'pi_A', stageDigest: '0'.repeat(64) },
  })).toBeNull();
  expect(mock.create).not.toHaveBeenCalled();
  expect(mock.retrieve).not.toHaveBeenCalled();
  for (const patch of [{ amount: 501 }, { livemode: false }, { status: 'succeeded' }, { amount_received: 500 }, { payment_method: 'pm_B' }]) {
    mock.create.mockImplementationOnce(async info => ({ ...evidence, ...patch, metadata: info.metadata }));
    expect(await prepareOrdinaryUnconfirmedStripe(origin, record, {})).toBeNull();
  }
  vi.stubEnv('CALMER_ORDINARY_UNCONFIRMED_STRIPE_INTENT_ENABLED', 'false');
  mock.create.mockClear();
  expect(await prepareOrdinaryUnconfirmedStripe(origin, record, {})).toBeNull();
  expect(mock.create).not.toHaveBeenCalled();
});


it('recovers only one exact original reference after the creation window, without creating or confirming', async () => {
  const created = await prepareOrdinaryUnconfirmedStripe(origin, record, {});
  const tags = mock.create.mock.calls[0][0].metadata;
  const time = Math.floor(now / 1000);
  const matching = { ...evidence, metadata: tags, created: time };
  mock.create.mockClear();
  vi.setSystemTime(now + 21 * 60 * 60 * 1000);
  const recover = () => recoverOrdinaryUnconfirmedStripe(origin, record, {});
  expect(await recover()).toBeNull();
  expect(mock.list).not.toHaveBeenCalled();
  vi.stubEnv('CALMER_ORDINARY_STRIPE_INTENT_RECOVERY_ENABLED', 'true');
  const list = (data: unknown[], has_more = false) => ({ object: 'list', data, has_more });
  mock.list.mockResolvedValueOnce(list([matching], true))
    .mockResolvedValueOnce(list([matching, { ...matching, id: 'pi_B', status: 'canceled' }]))
    .mockResolvedValueOnce(list([{ ...matching, metadata: {} }]))
    .mockResolvedValueOnce(list([{ ...matching, created: time - 120 }]))
    .mockResolvedValue(list([matching]));
  for (let i = 0; i < 4; i++) expect(await recover()).toBeNull();
  expect(mock.retrieve).not.toHaveBeenCalled();
  mock.retrieve.mockResolvedValueOnce({ ...matching, amount: 501 }).mockResolvedValueOnce({ ...matching, id: 'pi_B' })
    .mockResolvedValue(matching);
  expect(await recover()).toBeNull();
  expect(await recover()).toBeNull();
  expect(await recover()).toEqual(created);
  expect(mock.list).toHaveBeenLastCalledWith({
    customer: 'cus_A', created: { gte: Math.floor((now - 500) / 1000), lte: Math.floor((now - 500) / 1000) + 72000 },
    limit: 20,
  }, { stripeAccount: 'acct_A' });
  expect(mock.retrieve).toHaveBeenLastCalledWith('pi_A', { stripeAccount: 'acct_A' });
  expect(mock.create).not.toHaveBeenCalled();
  expect(mock.confirm).not.toHaveBeenCalled();
  expect(mock.capture).not.toHaveBeenCalled();
});
