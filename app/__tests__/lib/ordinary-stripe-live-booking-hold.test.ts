import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readOrdinaryStripeLiveBookingHold, startOrdinaryStripeLiveBookingHold } from '@/lib/ordinary-stripe-live-booking-hold';
import { createOrdinaryBookingHoldConsent, planOrdinaryVisitBookingHold } from '@/lib/ordinary-visit-booking-hold';

const mocks = vi.hoisted(() => ({ create: vi.fn(), retrieve: vi.fn(), recheck: vi.fn(), booking: vi.fn(), enabled: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('stripe', () => ({ default: class Stripe { paymentIntents = { create: mocks.create, retrieve: mocks.retrieve }; } }));
vi.mock('@/lib/operational-visit-booking', () => ({ operationalVisitBookingSettings: mocks.booking }));
vi.mock('@/lib/ordinary-stripe-live-card-adapter', () => ({ ordinaryLiveCardSetupEnabled: mocks.enabled, recheckOrdinaryBookedLiveCard: mocks.recheck }));

const origin = 'https://example.invalid';
const now = Date.parse('2026-12-12T19:30:00Z');
const uuid = (n: number) => '00000000-0000-4000-8000-00000000000' + n;
const ownerId = uuid(1);
const card = { mode: 'live', stripeAccountId: 'acct_A', stripeCustomerId: 'cus_A', paymentMethodId: 'pm_A' };
const currentBooking = { visitId: uuid(2), userId: uuid(3), proposalId: uuid(4), quoteRevision: 2, startsAtMs: now + 86_400_000, card };
const savedConsent = createOrdinaryBookingHoldConsent(currentBooking, now - 3000);
const first = planOrdinaryVisitBookingHold({ currentBooking, savedConsent, savedAttempt: undefined, providerHold: undefined, now: now - 1000, bookingState: 'pending' });
if (first.outcome !== 'claim_authorization') throw Error('fixture');
const input = { origin, ownerId, currentBooking, savedConsent, savedAttempt: first.next };
const dispatch = { bindingDigest: first.next.bindingDigest, generation: 1 };
const captureBeforeMs = now + 600_000;
const raw = {
  id: 'pi_A', object: 'payment_intent', livemode: true, amount: 5000, amount_received: 0,
  currency: 'usd', capture_method: 'manual', confirmation_method: 'automatic', customer: 'cus_A',
  payment_method: 'pm_A', payment_method_types: ['card'], status: 'requires_capture', amount_capturable: 5000,
  cancellation_reason: null, canceled_at: null, metadata: {
    calmer_purpose: 'ordinary_booking_hold_live_v1', calmer_hold_digest: first.next.bindingDigest, calmer_hold_generation: '1',
  }, latest_charge: {
    object: 'charge', livemode: true, payment_intent: 'pi_A', customer: 'cus_A', payment_method: 'pm_A',
    amount: 5000, currency: 'usd', captured: false, amount_captured: 0, amount_refunded: 0,
    payment_method_details: { type: 'card', card: { capture_before: captureBeforeMs / 1000 } },
  },
};
const linked = { ...input, savedAttempt: { ...first.next, intentId: 'pi_A', captureBeforeMs }, savedDispatch: dispatch };

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(now);
  vi.stubEnv('CALMER_ORDINARY_STRIPE_LIVE_BOOKING_HOLD_ENABLED', 'true');
  vi.stubEnv('CALMER_ORDINARY_STRIPE_LIVE_BOOKING_HOLD_SECRET_KEY', 'rk_live_Fictional');
  vi.stubEnv('CALMER_ORDINARY_STRIPE_LIVE_BOOKING_HOLD_ORIGIN', origin);
  vi.stubEnv('CALMER_ORDINARY_STRIPE_LIVE_CARD_ACCOUNT_ID', 'acct_A');
  vi.stubEnv('CALMER_ORDINARY_STRIPE_TEST_BOOKING_HOLD_ENABLED', 'false');
  mocks.booking.mockReturnValue({ origin, ownerId });
  mocks.enabled.mockReturnValue(true);
  mocks.recheck.mockResolvedValue(true);
  mocks.create.mockResolvedValue(raw);
  mocks.retrieve.mockResolvedValue(raw);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });
describe('ordinary live booking authorization adapter (SDK fully mocked)', () => {
  it('verifies the card and exact newly won dispatch before one manual hold; reads provider expiry separately', async () => {
    const claim = vi.fn().mockImplementation(() => { expect(mocks.create).not.toHaveBeenCalled(); return dispatch; });
    expect(await startOrdinaryStripeLiveBookingHold(input, claim)).toMatchObject({ status: 'requires_capture', captureBeforeMs, amountReceived: 0 });
    expect(mocks.recheck).toHaveBeenCalledWith(currentBooking.userId, origin, card);
    expect(claim).toHaveBeenCalledWith(dispatch);
    expect(mocks.create).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ amount: 5000, capture_method: 'manual', confirm: true }),
      { stripeAccount: 'acct_A', idempotencyKey: first.idempotencyKey });
    expect(await readOrdinaryStripeLiveBookingHold(linked)).toMatchObject({ intentId: 'pi_A', captureBeforeMs, amountReceived: 0 });
    expect(mocks.retrieve).toHaveBeenCalledWith('pi_A', { expand: ['latest_charge'] }, { stripeAccount: 'acct_A' });
  });

  it('does not call Stripe if disabled, already dispatched, card invalid, or exact CAS not won', async () => {
    const claim = vi.fn().mockResolvedValue(null);
    expect(await startOrdinaryStripeLiveBookingHold(input, claim)).toBeNull();
    expect(await startOrdinaryStripeLiveBookingHold({ ...input, savedDispatch: dispatch }, claim)).toBeNull();
    mocks.recheck.mockResolvedValue(false);
    expect(await startOrdinaryStripeLiveBookingHold(input, claim)).toBeNull();
    vi.stubEnv('CALMER_ORDINARY_STRIPE_LIVE_BOOKING_HOLD_ENABLED', 'false');
    expect(await readOrdinaryStripeLiveBookingHold(linked)).toBeNull();
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.retrieve).not.toHaveBeenCalled();
  });

  it('permits renewal only after a live read proves the prior exact generation expired without collection', async () => {
    const renewal = { ...input, savedAttempt: { ...first.next, generation: 2 } };
    const old = { ...linked, savedAttempt: { ...linked.savedAttempt, captureBeforeMs: now - 500 } };
    const nextDispatch = { ...dispatch, generation: 2 };
    const canceled = { ...raw, status: 'canceled', amount_capturable: 0, cancellation_reason: 'automatic',
      canceled_at: now / 1000, latest_charge: null };
    mocks.retrieve.mockResolvedValueOnce({ ...canceled, cancellation_reason: 'requested_by_customer' });
    expect(await startOrdinaryStripeLiveBookingHold(renewal, vi.fn(), old)).toBeNull();
    expect(mocks.create).not.toHaveBeenCalled();
    mocks.retrieve.mockResolvedValueOnce(canceled);
    mocks.create.mockResolvedValueOnce({ ...raw, id: 'pi_B', metadata: { ...raw.metadata, calmer_hold_generation: '2' },
      latest_charge: { ...raw.latest_charge, payment_intent: 'pi_B' } });
    const claim = vi.fn().mockResolvedValue(nextDispatch);
    expect(await startOrdinaryStripeLiveBookingHold(renewal, claim, old)).toMatchObject({ generation: 2, intentId: 'pi_B', captureBeforeMs });
    expect(claim).toHaveBeenCalledWith(nextDispatch);
    expect(mocks.create).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ off_session: true, capture_method: 'manual' }),
      expect.objectContaining({ idempotencyKey: expect.stringMatching(/:2$/) }));
  });

  it('rejects active old hold on attempted renewal and rejects test/captured/mismatched expanded provider evidence', async () => {
    const renewal = { ...input, savedAttempt: { ...first.next, generation: 2 } };
    expect(await startOrdinaryStripeLiveBookingHold(renewal, vi.fn(), linked)).toBeNull();
    expect(mocks.create).not.toHaveBeenCalled();
    for (const changed of [{ livemode: false }, { amount_received: 1 }, { customer: 'cus_B' },
      { latest_charge: { ...raw.latest_charge, payment_intent: 'pi_B' } }, { latest_charge: 'ch_A' }]) {
      mocks.retrieve.mockResolvedValueOnce({ ...raw, ...changed });
      expect(await readOrdinaryStripeLiveBookingHold(linked)).toBeNull();
    }
  });
});
