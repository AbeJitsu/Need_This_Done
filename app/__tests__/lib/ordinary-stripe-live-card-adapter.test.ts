import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ordinaryLiveCardReadyForReservation, stageOrdinaryLiveCardSetup, stageVerifiedOrdinaryLiveCardSetup } from '@/lib/ordinary-stripe-live-card-adapter';
import { ordinaryBookingCardSetupMetadata } from '@/lib/operational-ordinary-booking-card-evidence';
import { ordinaryLiveSetupKey } from '@/lib/ordinary-stripe-live-card-record';

const mock = vi.hoisted(() => ({ create: vi.fn(), retrieve: vi.fn(), intent: vi.fn(), card: vi.fn(), customer: vi.fn(), settings: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('stripe', () => ({ default: class {
  checkout = { sessions: { create: mock.create, retrieve: mock.retrieve } };
  setupIntents = { retrieve: mock.intent };
  paymentMethods = { retrieve: mock.card };
} }));
vi.mock('@/lib/operational-visit-booking', () => ({ operationalVisitBookingSettings: mock.settings }));
vi.mock('@/lib/ordinary-booking-stripe-customer-link-loader', () => ({ loadOrdinaryStripeCustomerLink: mock.customer }));

const uid = (n: number) => '00000000-0000-4000-8000-00000000000' + n;
const origin = 'https://book.example.com';
const binding = { visitId: uid(1), userId: uid(2), suggestionId: uid(3), revision: 1 };
const tags = ordinaryBookingCardSetupMetadata(binding);
const session = { id: 'cs_live_Valid', object: 'checkout.session', mode: 'setup', livemode: true, status: 'open',
  payment_status: 'no_payment_required', amount_total: null, payment_intent: null, client_reference_id: binding.visitId,
  customer: 'cus_A', metadata: tags, setup_intent: null, url: 'https://checkout.stripe.com/c/pay/cs_live_Valid' };

beforeEach(() => {
  vi.resetAllMocks();
  for (const [key, value] of Object.entries({
    CALMER_ORDINARY_STRIPE_LIVE_CARD_SETUP_ENABLED: 'true', CALMER_OPERATIONAL_VISIT_REQUIRE_CARD_SETUP: 'true',
    CALMER_OPERATIONAL_VISIT_BOOKING_ENABLED: 'true', CALMER_ORDINARY_STRIPE_LIVE_CARD_ORIGIN: origin,
    CALMER_ORDINARY_STRIPE_LIVE_CARD_SECRET_KEY: 'rk_live_Fictional', CALMER_ORDINARY_STRIPE_CUSTOMER_LINK_READ_ENABLED: 'true',
    CALMER_ORDINARY_STRIPE_LIVE_CARD_ACCOUNT_ID: 'acct_A', CALMER_REQUEST_PILOT_OWNER_ID: uid(4), NEXT_PUBLIC_SITE_URL: origin,
    VERCEL_ENV: 'production', ENV_TARGET: 'cloud', OFFLINE_ASSEMBLY_PROOF: 'false',
  })) vi.stubEnv(key, value);
  mock.settings.mockReturnValue({ origin, ownerId: uid(4) });
  mock.customer.mockResolvedValue({ customerId: 'cus_A' });
  mock.create.mockResolvedValue(session);
  mock.retrieve.mockResolvedValue(session);
});
afterEach(() => vi.unstubAllEnvs());

it('stages setup only and reopens the same saved session without recreating it', async () => {
  const started = await stageOrdinaryLiveCardSetup(binding, {});
  expect(started?.nextContext[ordinaryLiveSetupKey]).toMatchObject({ sessionId: session.id, state: 'started' });
  expect(mock.create).toHaveBeenCalledWith(expect.objectContaining({ mode: 'setup', customer: 'cus_A' }),
    { stripeAccount: 'acct_A', idempotencyKey: expect.stringMatching(/^ordinary-live-setup:/) });
  expect(await stageOrdinaryLiveCardSetup(binding, started!.nextContext)).toEqual(started);
  expect(mock.create).toHaveBeenCalledTimes(1);
  expect(mock.retrieve).toHaveBeenCalledWith(session.id, { stripeAccount: 'acct_A' });
});

it('fails closed if disabled, on a preview fixture, or after a changed linked customer', async () => {
  await expect(stageOrdinaryLiveCardSetup(binding, { operationalOrdinaryCardTestEligible: true })).resolves.toBeNull();
  vi.stubEnv('CALMER_ORDINARY_STRIPE_LIVE_CARD_SETUP_ENABLED', 'false');
  await expect(stageOrdinaryLiveCardSetup(binding, {})).resolves.toBeNull();
  expect(mock.create).not.toHaveBeenCalled();
  vi.stubEnv('CALMER_ORDINARY_STRIPE_LIVE_CARD_SETUP_ENABLED', 'true');
  mock.customer.mockResolvedValueOnce({ customerId: 'cus_A' }).mockResolvedValueOnce({ customerId: 'cus_B' });
  await expect(stageOrdinaryLiveCardSetup(binding, {})).resolves.toBeNull();
});

it('reads the saved setup and current attached card without creating anything during verification', async () => {
  const started = await stageOrdinaryLiveCardSetup(binding, {});
  mock.create.mockClear();
  mock.retrieve.mockResolvedValue({ ...session, status: 'complete', setup_intent: 'seti_A', url: null });
  mock.intent.mockResolvedValue({ id: 'seti_A', object: 'setup_intent', livemode: true, status: 'succeeded',
    usage: 'off_session', customer: 'cus_A', payment_method: 'pm_A', metadata: tags });
  mock.card.mockResolvedValue({ id: 'pm_A', object: 'payment_method', livemode: true, type: 'card',
    customer: 'cus_A', card: { exp_year: 2099, exp_month: 12 } });
  expect(await ordinaryLiveCardReadyForReservation(binding, started!.nextContext)).toBe(false);
  const verified = await stageVerifiedOrdinaryLiveCardSetup(binding, started!.nextContext);
  expect(verified?.[ordinaryLiveSetupKey]).toMatchObject({ sessionId: session.id, state: 'verified' });
  expect(mock.create).not.toHaveBeenCalled();
  expect(await ordinaryLiveCardReadyForReservation(binding, verified!)).toBe(true);
  mock.card.mockResolvedValue(null);
  expect(await ordinaryLiveCardReadyForReservation(binding, verified!)).toBe(false);
  await expect(stageVerifiedOrdinaryLiveCardSetup(binding, verified!)).resolves.toBeNull();
});
