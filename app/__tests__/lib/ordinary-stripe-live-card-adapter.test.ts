import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ordinaryLiveCardQuoteStatus, ordinaryLiveCardReadyForReservation, ordinaryLiveCardProofForReservation, recheckOrdinaryBookedLiveCard, stageOrdinaryLiveCardSetup, stageVerifiedOrdinaryLiveCardSetup } from '@/lib/ordinary-stripe-live-card-adapter';
import { ordinaryBookingCardSetupMetadata } from '@/lib/operational-ordinary-booking-card-evidence';
import { ordinaryLiveSetupKey } from '@/lib/ordinary-stripe-live-card-record';

const mock = vi.hoisted(() => ({ create: vi.fn(), retrieve: vi.fn(), intent: vi.fn(), card: vi.fn(), customer: vi.fn(), settings: vi.fn(), lookup: vi.fn(), customerCreate: vi.fn(), customerRetrieve: vi.fn(), customerCard: vi.fn(), claim: vi.fn(), store: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('stripe', () => ({ default: class {
  customers = { create: mock.customerCreate, retrieve: mock.customerRetrieve, retrievePaymentMethod: mock.customerCard };
  checkout = { sessions: { create: mock.create, retrieve: mock.retrieve } };
  setupIntents = { retrieve: mock.intent };
  paymentMethods = { retrieve: mock.card };
} }));
vi.mock('@/lib/operational-visit-booking', () => ({ operationalVisitBookingSettings: mock.settings }));
vi.mock('@/lib/ordinary-booking-stripe-customer-link-loader', () => ({ loadOrdinaryStripeCustomerLink: mock.customer, lookupOrdinaryStripeCustomerLink: mock.lookup }));
vi.mock('@/lib/ordinary-stripe-live-customer-claim', () => ({ claimOrdinaryStripeLiveCustomer: mock.claim }));
vi.mock('@/lib/ordinary-booking-stripe-customer-link-store', () => ({ storeOrdinaryStripeCustomerLink: mock.store }));
vi.mock('@/lib/supabase', () => ({ getSupabaseAdmin: () => ({}) }));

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
  expect(await ordinaryLiveCardProofForReservation(binding, verified!)).toEqual({
    mode: 'live', stripeAccountId: 'acct_A', stripeCustomerId: 'cus_A', paymentMethodId: 'pm_A',
  });
  mock.card.mockResolvedValue(null);
  expect(await ordinaryLiveCardReadyForReservation(binding, verified!)).toBe(false);
  await expect(stageVerifiedOrdinaryLiveCardSetup(binding, verified!)).resolves.toBeNull();
});

const enableEnrollment = () => vi.stubEnv('CALMER_ORDINARY_STRIPE_LIVE_CUSTOMER_ENROLLMENT_ENABLED', 'true');
const newCustomer = { id: 'cus_A', object: 'customer', livemode: true, metadata: {
  booking_customer_account_id: binding.userId, booking_customer_purpose: 'ordinary_booking_stripe_customer_link_v1',
} };

function firstTimeCustomer() {
  enableEnrollment();
  mock.lookup.mockResolvedValue({ status: 'missing' });
  mock.claim.mockResolvedValue({ status: 'ready', idempotencyKey: 'same-enrollment-key', expiresAt: Date.now() + 60000 });
  mock.customerCreate.mockResolvedValue(newCustomer);
  mock.customerRetrieve.mockResolvedValue(newCustomer);
  mock.store.mockResolvedValue('saved');
}

it('shows setup to a first-time customer without initiating enrollment during the read', async () => {
  firstTimeCustomer();
  mock.customer.mockResolvedValue(null);
  expect(await ordinaryLiveCardQuoteStatus(binding, {})).toBe('not_started');
  expect(mock.claim).not.toHaveBeenCalled();
  expect(mock.customerCreate).not.toHaveBeenCalled();
  expect(mock.create).not.toHaveBeenCalled();
  mock.lookup.mockResolvedValue({ status: 'unavailable' });
  expect(await ordinaryLiveCardQuoteStatus(binding, {})).toBeNull();
});

it('creates a customer only on explicit start, rereads and persists its link before setup', async () => {
  firstTimeCustomer();
  const started = await stageOrdinaryLiveCardSetup(binding, {});
  expect(started?.nextContext[ordinaryLiveSetupKey]).toMatchObject({ sessionId: session.id, state: 'started' });
  expect(mock.customerCreate).toHaveBeenCalledExactlyOnceWith({ metadata: newCustomer.metadata },
    { stripeAccount: 'acct_A', idempotencyKey: 'same-enrollment-key' });
  expect(mock.customerRetrieve).toHaveBeenCalledExactlyOnceWith('cus_A', { stripeAccount: 'acct_A' });
  expect(mock.store).toHaveBeenCalledExactlyOnceWith({}, { userId: binding.userId, stripeAccountId: 'acct_A', mode: 'live' },
    'acct_A', 'cus_A', newCustomer);
  expect(mock.store.mock.invocationCallOrder[0]).toBeLessThan(mock.create.mock.invocationCallOrder[0]);
  expect(mock.create).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ mode: 'setup', customer: 'cus_A' }), expect.anything());
});

it('does not create when the link conflicts, reads fail, or the claim expired', async () => {
  firstTimeCustomer();
  for (const status of ['conflict', 'unavailable']) {
    mock.lookup.mockResolvedValueOnce({ status });
    expect(await stageOrdinaryLiveCardSetup(binding, {})).toBeNull();
  }
  expect(mock.claim).not.toHaveBeenCalled();
  mock.claim.mockResolvedValueOnce({ status: 'expired' });
  expect(await stageOrdinaryLiveCardSetup(binding, {})).toBeNull();
  expect(mock.customerCreate).not.toHaveBeenCalled();
  expect(mock.create).not.toHaveBeenCalled();
});

it('reuses an association created by a concurrent request without creating another', async () => {
  firstTimeCustomer();
  mock.lookup.mockResolvedValueOnce({ status: 'missing' }).mockResolvedValueOnce({ status: 'found', customerId: 'cus_A' });
  expect(await stageOrdinaryLiveCardSetup(binding, {})).not.toBeNull();
  expect(mock.customerCreate).not.toHaveBeenCalled();
});

it('stops when Stripe returns the wrong mode or the saved link cannot be confirmed', async () => {
  firstTimeCustomer();
  mock.customerCreate.mockResolvedValueOnce({ ...newCustomer, livemode: false });
  expect(await stageOrdinaryLiveCardSetup(binding, {})).toBeNull();
  expect(mock.customerRetrieve).not.toHaveBeenCalled();
  mock.store.mockResolvedValueOnce('conflict');
  expect(await stageOrdinaryLiveCardSetup(binding, {})).toBeNull();
  mock.customer.mockResolvedValueOnce({ customerId: 'cus_Other' });
  expect(await stageOrdinaryLiveCardSetup(binding, {})).toBeNull();
  expect(mock.create).not.toHaveBeenCalled();
});

it('recovers the exact expired session on the same quote with a stable retry key', async () => {
  const context = (await stageOrdinaryLiveCardSetup(binding, { otherField: 'kept' }))!.nextContext;
  mock.create.mockClear();
  mock.retrieve.mockResolvedValue({ ...session, status: 'expired', url: null });
  const replacement = { ...session, id: 'cs_live_Replacement', url: 'https://checkout.stripe.com/c/pay/cs_live_Replacement' };
  mock.create.mockResolvedValue(replacement);
  const recovered = await stageOrdinaryLiveCardSetup(binding, context);
  expect(recovered?.nextContext).toMatchObject({
    otherField: 'kept',
    [ordinaryLiveSetupKey]: { sessionId: replacement.id, state: 'started', revision: binding.revision },
  });
  expect(recovered?.checkoutUrl).toBe(replacement.url);
  expect(await stageOrdinaryLiveCardSetup(binding, context)).toEqual(recovered);
  expect(mock.create).toHaveBeenCalledTimes(2);
  expect(mock.create.mock.calls[0]).toEqual(mock.create.mock.calls[1]);
  expect(mock.create.mock.calls[0][0]).toMatchObject({ mode: 'setup' });
  expect(mock.create.mock.calls[0][1].idempotencyKey).toMatch(/^ordinary-live-setup-recover:[a-f0-9]{64}$/);
});

it('does not replace a completed, mismatched or unverifiable session', async () => {
  const context = (await stageOrdinaryLiveCardSetup(binding, {}))!.nextContext;
  mock.create.mockClear();
  for (const prior of [
    { ...session, status: 'complete', url: null, setup_intent: 'seti_A' },
    { ...session, status: 'expired', url: null, customer: 'cus_Other' },
    { ...session, status: 'expired', url: null, id: 'cs_live_Other' },
    { ...session, status: 'expired' },
  ]) {
    mock.retrieve.mockResolvedValueOnce(prior);
    expect(await stageOrdinaryLiveCardSetup(binding, context)).toBeNull();
  }
  mock.retrieve.mockRejectedValueOnce(new Error('provider not reachable'));
  expect(await stageOrdinaryLiveCardSetup(binding, context)).toBeNull();
  expect(mock.create).not.toHaveBeenCalled();
});

it('will not hand back the old checkout link or a replacement for another customer', async () => {
  const context = (await stageOrdinaryLiveCardSetup(binding, {}))!.nextContext;
  mock.retrieve.mockResolvedValue({ ...session, status: 'expired', url: null });
  expect(await stageOrdinaryLiveCardSetup(binding, context)).toBeNull();
  mock.create.mockResolvedValue({ ...session, id: 'cs_live_Replacement', customer: 'cus_Other',
    url: 'https://checkout.stripe.com/c/pay/cs_live_Replacement' });
  expect(await stageOrdinaryLiveCardSetup(binding, context)).toBeNull();
});

it.each([
  { customer: null, card: { exp_year: 2099, exp_month: 12 } },
  { customer: 'cus_A', card: { exp_year: 2001, exp_month: 12 } },
])('reopens setup on the same quote when the exact saved card is no longer usable', async (changed) => {
  const started = await stageOrdinaryLiveCardSetup(binding, {});
  mock.retrieve.mockResolvedValue({ ...session, status: 'complete', setup_intent: 'seti_A', url: null });
  mock.intent.mockResolvedValue({ id: 'seti_A', object: 'setup_intent', livemode: true, status: 'succeeded',
    usage: 'off_session', customer: 'cus_A', payment_method: 'pm_A', metadata: tags });
  const method = { id: 'pm_A', object: 'payment_method', livemode: true, type: 'card',
    customer: 'cus_A', card: { exp_year: 2099, exp_month: 12 } };
  mock.card.mockResolvedValue(method);
  const verified = await stageVerifiedOrdinaryLiveCardSetup(binding, started!.nextContext);
  mock.create.mockClear();
  expect(await stageOrdinaryLiveCardSetup(binding, verified!)).toBeNull();
  expect(mock.create).not.toHaveBeenCalled();

  const replacement = { ...session, id: 'cs_live_Replacement', url: 'https://checkout.stripe.com/c/pay/cs_live_Replacement' };
  mock.create.mockResolvedValue(replacement);
  for (const invalidEvidence of [null, { ...method, id: 'pm_Other', customer: null }, { ...method, customer: 'cus_Other' }]) {
    mock.card.mockResolvedValueOnce(invalidEvidence);
    expect(await stageOrdinaryLiveCardSetup(binding, verified!)).toBeNull();
  }
  expect(mock.create).not.toHaveBeenCalled();
  mock.card.mockResolvedValue({ ...method, ...changed });
  expect(await ordinaryLiveCardReadyForReservation(binding, verified!)).toBe(false);
  const reopened = await stageOrdinaryLiveCardSetup(binding, verified!);
  expect(reopened?.nextContext[ordinaryLiveSetupKey]).toMatchObject({ state: 'started', sessionId: replacement.id });
  expect(await ordinaryLiveCardReadyForReservation(binding, reopened!.nextContext)).toBe(false);
  expect(mock.create).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ mode: 'setup' }),
    { stripeAccount: 'acct_A', idempotencyKey: expect.stringMatching(/^ordinary-live-card-replace:/) });
});

it('reads only the booked live method and fails closed when attachment, account or customer link changes', async () => {
  const card = { mode: 'live', stripeAccountId: 'acct_A', stripeCustomerId: 'cus_A', paymentMethodId: 'pm_A' };
  const attached = { id: 'pm_A', object: 'payment_method', livemode: true, type: 'card',
    customer: 'cus_A', card: { exp_year: 2099, exp_month: 12 } };
  mock.customerCard.mockResolvedValue(attached);
  const check = (record: unknown = card) => recheckOrdinaryBookedLiveCard(binding.userId, origin, record);
  expect(await check()).toBe(false);
  vi.stubEnv('CALMER_ORDINARY_CHECKOUT_CARD_PREFLIGHT_ENABLED', 'true');
  expect(await check({ ...card, stripeAccountId: 'acct_B' })).toBe(false);
  expect(await check({ ...card, mode: 'test' })).toBe(false);
  mock.customer.mockResolvedValueOnce({ customerId: 'cus_B' });
  expect(await check()).toBe(false);
  expect(mock.customerCard).not.toHaveBeenCalled();
  expect(await check()).toBe(true);
  expect(mock.customerCard).toHaveBeenLastCalledWith('cus_A', 'pm_A', { stripeAccount: 'acct_A' });
  mock.customer.mockResolvedValueOnce({ customerId: 'cus_A' }).mockResolvedValueOnce({ customerId: 'cus_B' });
  expect(await check()).toBe(false);
  for (const evidence of [{ ...attached, customer: null }, { ...attached, livemode: false },
    { ...attached, card: { exp_year: 2020, exp_month: 1 } }, { ...attached, id: 'pm_B' }]) {
    mock.customerCard.mockResolvedValueOnce(evidence);
    expect(await check()).toBe(false);
  }
  expect(mock.create).not.toHaveBeenCalled();
  expect(mock.retrieve).not.toHaveBeenCalled();
  expect(mock.customerCreate).not.toHaveBeenCalled();
});
