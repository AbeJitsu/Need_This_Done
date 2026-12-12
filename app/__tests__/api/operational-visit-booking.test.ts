import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { preparePreBookingTestCard, verifyPreBookingTestCard } from '@/lib/operational-booking-card-gate';
import { operationalBookedStripeTestCardKey, readOperationalBookedStripeTestCard } from '@/lib/operational-pre-booking-stripe-test';
import { APPROVED_CLOUD_SUPABASE_URL } from '@/lib/request-only-staging-profile.mjs';
import { initialVisitWorkflow } from '@/lib/visit-workflow';
import { readOperationalBookingAlternate, readOperationalBookingContext } from '@/lib/operational-visit-booking';
import { planOperationalVisitClock } from '@/lib/operational-visit-clock';
import { ordinaryVisitPaymentReview } from '@/lib/ordinary-visit-payment-approval';
import { ordinaryBookedLiveCardKey, readOrdinaryBookedLiveCard } from '@/lib/ordinary-booked-live-card';
import { createOrdinaryBookingHoldConsent, ordinaryBookingHoldAttemptKey, ordinaryBookingHoldConsentKey, planOrdinaryVisitBookingHold } from '@/lib/ordinary-visit-booking-hold';
import { visitMeteredRates } from '@/lib/visit-pricing';

const owner = '10000000-0000-4000-8000-000000000001';
const customer = '10000000-0000-4000-8000-000000000002';
const reference = '10000000-0000-4000-8000-000000000003';
const email = 'customer@example.com';
const origin = 'https://needthisdone.com';
const url = `${origin}/api/visit-requests/operational/booking/${reference}`;
const params = { params: Promise.resolve({ reference }) };
const { verifyAdmin, verifyAuth, getSupabaseAdmin, checkVisitReservation, selectRow, write, equalities } = vi.hoisted(() => ({
  verifyAdmin: vi.fn(), verifyAuth: vi.fn(), getSupabaseAdmin: vi.fn(), checkVisitReservation: vi.fn(),
  selectRow: vi.fn(), write: vi.fn(), equalities: vi.fn(),
}));
const notices = vi.hoisted(() => ({ settings: vi.fn(), send: vi.fn(), after: vi.fn() }));
vi.mock('next/server', async original => ({ ...await original<typeof import('next/server')>(), after: notices.after }));
vi.mock('@/lib/operational-clock-notice-simulation', () => ({
  localOperationalBookingNoticeSettings: notices.settings, simulateSavedOperationalBookingNotice: notices.send,
}));
const sdk = vi.hoisted(() => {
  const start = vi.fn(), readSession = vi.fn(), readSetup = vi.fn(), readCard = vi.fn(), pay = vi.fn();
  return { start, readSession, readSetup, readCard, pay, Stripe: vi.fn(function () {
    return { checkout: { sessions: { create: start, retrieve: readSession } },
      setupIntents: { retrieve: readSetup }, paymentMethods: { retrieve: readCard }, paymentIntents: { create: pay, confirm: pay } };
  }) };
});
const stripeWriteReadback = vi.fn();
const ordinary = vi.hoisted(() => ({ settings: vi.fn(), available: vi.fn(), start: vi.fn(), verify: vi.fn(), proof: vi.fn(), quota: vi.fn() }));
vi.mock('@/lib/ordinary-stripe-test-card-setup', () => ({
  ordinaryStripeTestCardSetupSettings: ordinary.settings, ordinaryStripeTestCardSetupAvailable: ordinary.available,
  startOrdinaryStripeTestCardSetup: ordinary.start, verifyOrdinaryStripeTestCardSetup: ordinary.verify,
  ordinaryStripeTestCardProofForHold: ordinary.proof,
}));
const holds = vi.hoisted(() => ({ enabled: vi.fn(), start: vi.fn(), read: vi.fn(), handoff: vi.fn(), recover: vi.fn() }));
vi.mock('@/lib/ordinary-stripe-test-booking-hold', () => ({
  ordinaryStripeTestBookingHoldEnabled: holds.enabled, startOrdinaryStripeTestBookingHold: holds.start,
  readOrdinaryStripeTestBookingHold: holds.read, recoverOrdinaryStripeTestBookingHold: holds.recover, readOrdinaryStripeTestBookingHoldIssuerHandoff: holds.handoff,
}));
const liveHold = vi.hoisted(() => ({ read: vi.fn(), available: vi.fn(), start: vi.fn(), recover: vi.fn(), handoff: vi.fn() }));
vi.mock('@/lib/ordinary-stripe-live-booking-hold', () => ({ readOrdinaryStripeLiveBookingHold: liveHold.read,
  ordinaryLiveBookingHoldAvailable: liveHold.available, startOrdinaryStripeLiveBookingHold: liveHold.start,
  recoverOrdinaryStripeLiveBookingHold: liveHold.recover, readOrdinaryLiveBookingHoldIssuer: liveHold.handoff,
}));
const live = vi.hoisted(() => ({ enabled: vi.fn(), start: vi.fn(), verify: vi.fn(), canReserve: vi.fn(), proof: vi.fn(), status: vi.fn() }));
vi.mock('@/lib/ordinary-stripe-live-card-adapter', () => ({
  ordinaryLiveCardSetupEnabled: live.enabled, ordinaryLiveCardReadyForReservation: live.canReserve, ordinaryLiveCardQuoteStatus: live.status, stageOrdinaryLiveCardSetup: live.start,
  stageVerifiedOrdinaryLiveCardSetup: live.verify, ordinaryLiveCardProofForReservation: live.proof,
}));
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: ordinary.quota }));
vi.mock('server-only', () => ({}));
vi.mock('stripe', () => ({ default: sdk.Stripe }));
vi.mock('@/lib/api-auth', () => ({ verifyAdmin, verifyAuth }));
vi.mock('@/lib/supabase', () => ({ getSupabaseAdmin }));
vi.mock('@/lib/visit-reservation-check', () => ({ checkVisitReservation }));
vi.mock('@/lib/operational-visit-access', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/operational-visit-access')>(),
  operationalVisitAccessSettings: () => ({ ownerId: owner, origin }),
}));

import { GET, POST } from '@/app/api/visit-requests/operational/booking/[reference]/route';

const context = () => ({ kind: 'visit_request', requestMode: 'operational_visit_v1',
  workflow: initialVisitWorkflow('2026-01-01T00:00:00Z'), goals: 'Help tidy the kitchen.', estimatedMinutes: 50,
  unrelated: { preserved: true } });
const row = () => ({ id: reference, updated_at: '2026-01-01T00:00:00Z', intake_context: context(), email,
  user_id: customer, visit_scheduled_start: null, visit_scheduled_end: null, visit_change_request: null });
const proposed = { action: 'propose', revision: 0, date: '2026-01-08', time: '12:30',
  quotedTravelMinutes: 15, caps: { travel: 20, work: 75 } };
const action = (body: object, requestOrigin = origin) => POST(new Request(url, {
  method: 'POST', headers: { origin: requestOrigin, 'content-type': 'application/json' }, body: JSON.stringify(body),
}), params);
const accepted = (suggestionId: string) => ({ action: 'accept', revision: 1, suggestionId,
  termsVersion: visitMeteredRates.version, acceptNoChargeTerms: true });

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
  vi.stubEnv('CALMER_OPERATIONAL_VISIT_BOOKING_ENABLED', 'true');
  vi.stubEnv('STRIPE_INVOICE_PROVIDER', 'disabled');
  vi.stubEnv('SKIP_EMAILS', 'true');
  vi.stubEnv('TRANSACTIONAL_RESEND_PROVIDER', 'disabled');
  verifyAdmin.mockResolvedValue({ user: { id: owner } });
  verifyAuth.mockResolvedValue({ user: { id: customer, email, email_confirmed_at: '2025-12-01' } });
  selectRow.mockResolvedValue({ data: row() });
  checkVisitReservation.mockResolvedValue({ ok: true, routeCheck: null });
  getSupabaseAdmin.mockImplementation(() => ({ from: () => {
    let writing = false;
    let fields = '';
    const query = { select: (value: string) => { fields = value; return query; }, eq: (k: string, v: unknown) => { if (writing) equalities(k, v); return query; },
      is: () => query, update: (patch: unknown) => { writing = true; write(patch); return query; },
      maybeSingle: () => {
        if (!writing) return selectRow();
        const saved = { id: reference, user_id: customer, email, intake_context: write.mock.calls.at(-1)?.[0]?.intake_context };
        if (fields.includes('user_id') && fields.includes('email')) {
          return Promise.resolve(stripeWriteReadback(saved) ?? { data: saved });
        }
        return Promise.resolve({ data: saved });
      } };
    return query;
  } }));
});
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

describe('ordinary visit booking', () => {
  it('is dark by default and denies cross-origin requests before auth or storage', async () => {
    vi.stubEnv('CALMER_OPERATIONAL_VISIT_BOOKING_ENABLED', '');
    expect((await action(proposed)).status).toBe(404);
    vi.stubEnv('CALMER_OPERATIONAL_VISIT_BOOKING_ENABLED', 'true');
    expect((await action(proposed, 'https://elsewhere.example')).status).toBe(404);
    expect(verifyAdmin).not.toHaveBeenCalled();
    expect(getSupabaseAdmin).not.toHaveBeenCalled();
  });

  it('saves a pinned owner proposal without reserving; only the linked verified account can see the terms', async () => {
    const response = await action(proposed);
    expect(response.status).toBe(200);
    const proposal = write.mock.calls[0][0].intake_context;
    expect(write.mock.calls[0][0]).not.toHaveProperty('visit_scheduled_start');
    expect(proposal).toMatchObject({ unrelated: { preserved: true }, workflow: { state: 'under_review', revision: 1 },
      protectedNoticeIntents: [{ event: 'quote_ready', delivery: 'disabled' }] });
    expect(equalities).toHaveBeenCalledWith('intake_context', JSON.stringify(row().intake_context));
    selectRow.mockResolvedValue({ data: { ...row(), intake_context: proposal } });
    const get = () => GET(new Request(url), params);
    const current = await get();
    expect(current.status).toBe(200);
    expect(await current.json()).toMatchObject({ revision: 1, capMinutes: { travel: 20, work: 75 }, charge: 'disabled' });
    verifyAuth.mockResolvedValue({ user: { id: customer, email: 'other@example.com', email_confirmed_at: '2025-12-01' } });
    expect((await get()).status).toBe(404);
  });

  it('saves the linked customer’s alternate preference for the owner without reserving a slot', async () => {
    expect((await action(proposed)).status).toBe(200);
    const proposal = write.mock.calls[0][0].intake_context;
    selectRow.mockResolvedValue({ data: { ...row(), intake_context: proposal } });
    const input = { action: 'decline', revision: 1, suggestionId: proposal.timeSuggestion.id };
    expect((await action({ ...input, alternate: { date: '2026-02-30', time: '13:00' } })).status).toBe(400);
    expect(write).toHaveBeenCalledTimes(1);
    const alternate = { date: '2026-01-09', time: '13:00' };
    const response = await action({ ...input, alternate });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ booked: false, revision: 2, alternateRequested: true, charge: 'disabled' });
    const saved = write.mock.calls[1][0];
    expect(saved).not.toHaveProperty('visit_scheduled_start');
    expect(saved).not.toHaveProperty('visit_scheduled_end');
    expect(saved.intake_context.protectedNoticeIntents).toEqual(proposal.protectedNoticeIntents);
    expect(checkVisitReservation).toHaveBeenCalledTimes(1);
    const readback = readOperationalBookingContext(saved.intake_context);
    if (!readback) throw new Error('Could not read the saved customer preference');
    expect(readOperationalBookingAlternate(readback)).toEqual(alternate);
    expect(readOperationalBookingAlternate({ ...readback,
      workflow: { ...readback.workflow, revision: readback.workflow.revision + 1 } })).toBeNull();
    selectRow.mockResolvedValue({ data: { ...row(), intake_context: saved.intake_context } });
    expect((await action({ ...input, alternate })).status).toBe(409);
    expect(write).toHaveBeenCalledTimes(2);
  });

  it('atomically reserves only the current accepted proposal and saves the exact no-charge agreement', async () => {
    expect((await action(proposed)).status).toBe(200);
    const proposal = write.mock.calls[0][0].intake_context;
    selectRow.mockResolvedValue({ data: { ...row(), intake_context: proposal } });
    const input = accepted(proposal.timeSuggestion.id);
    expect((await action({ ...input, acceptNoChargeTerms: false })).status).toBe(400);
    expect((await action({ ...input, revision: 0 })).status).toBe(409);
    const response = await action(input);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ booked: true, revision: 2, charge: 'disabled' });
    const saved = write.mock.calls[1][0];
    expect((Date.parse(saved.visit_scheduled_end) - Date.parse(saved.visit_scheduled_start)) / 60_000).toBe(75);
    expect(saved.intake_context).toMatchObject({ workflow: { state: 'accepted' },
      operationalBookingPaymentMode: 'no_charge', customerBookedSuggestionId: proposal.timeSuggestion.id, meteredBillingOffer: proposal.operationalBookingOffer.offer,
      meteredBillingConsentHistory: [{ userId: customer, approvalRevision: 1, startsAt: saved.visit_scheduled_start }],
      protectedNoticeIntents: [{ event: 'quote_ready' }, { event: 'booked', delivery: 'disabled' }] });
  });

  it('queues quote and booking notices only after the exact local fictional save', async () => {
    const fakeEmail = 'customer@example.invalid';
    notices.settings.mockReturnValue({ visitId: reference, userId: customer, ownerId: owner, origin });
    verifyAuth.mockResolvedValue({ user: { id: customer, email: fakeEmail, email_confirmed_at: '2025-12-01' } });
    selectRow.mockResolvedValue({ data: { ...row(), email: fakeEmail } });
    expect((await action(proposed)).status).toBe(200);
    const proposal = write.mock.calls[0][0].intake_context;
    expect(notices.send).not.toHaveBeenCalled();
    await notices.after.mock.calls[0][0]();
    expect(notices.send).toHaveBeenCalledWith({ reference, userId: customer, ownerId: owner, event: 'quote_ready', revision: 1 });
    selectRow.mockResolvedValue({ data: { ...row(), email: fakeEmail, intake_context: proposal } });
    expect((await action(accepted(proposal.timeSuggestion.id))).status).toBe(200);
    notices.send.mockRejectedValueOnce(new Error('Simulated notice unavailable'));
    await expect(notices.after.mock.calls[1][0]()).resolves.toBeUndefined();
    expect(notices.send).toHaveBeenLastCalledWith({ reference, userId: customer, ownerId: owner, event: 'booked', revision: 2 });
    selectRow.mockResolvedValue({ data: { ...row(), ...write.mock.calls[1][0], email: fakeEmail } });
    expect((await action(accepted(proposal.timeSuggestion.id))).status).toBe(404);
    expect(notices.after).toHaveBeenCalledTimes(2);
  });

  it('saves ordinary test card setup for a marked linked quote without reserving it', async () => {
    expect((await action(proposed)).status).toBe(200);
    const proposal = write.mock.calls[0][0].intake_context;
    const suggestionId = proposal.timeSuggestion.id;
    const marked = { ...proposal, operationalOrdinaryCardTestEligible: true };
    vi.stubEnv('CALMER_ORDINARY_STRIPE_TEST_CARD_SETUP_ENABLED', 'true');
    ordinary.settings.mockReturnValue({ origin, ownerId: owner });
    ordinary.available.mockResolvedValue(true);
    ordinary.quota.mockResolvedValue({ allowed: true });
    const start = { action: 'start_ordinary_stripe_test_card_setup', suggestionId, revision: 1 };
    const verify = { ...start, action: 'verify_ordinary_stripe_test_card_setup' };
    const offer = () => GET(new Request(url), params);
    selectRow.mockResolvedValue({ data: { ...row(), intake_context: proposal } });
    expect((await action(start)).status).toBe(404);
    expect(ordinary.start).not.toHaveBeenCalled();
    selectRow.mockResolvedValue({ data: { ...row(), intake_context: marked } });
    expect(await (await offer()).json()).toMatchObject({ cardSetup: 'required', ordinaryStripeTestCardSetup: true });
    expect((await action({ ...start, sessionId: 'cs_test_Outside' })).status).toBe(400);
    const checkoutUrl = 'https://checkout.stripe.com/c/pay/cs_test_Fixture';
    ordinary.start.mockResolvedValue({ sessionId: 'cs_test_Fixture', checkoutUrl });
    expect(await (await action(start)).json()).toEqual({ outcome: 'card_setup_started', checkoutUrl });
    const started = write.mock.calls.at(-1)?.[0];
    expect(started).not.toHaveProperty('visit_scheduled_start');
    expect(started.intake_context.operationalOrdinaryStripeTestSetup).toMatchObject({ state: 'started', sessionId: 'cs_test_Fixture' });
    selectRow.mockResolvedValue({ data: { ...row(), intake_context: started.intake_context } });
    expect(await (await offer()).json()).toMatchObject({ ordinaryStripeTestCardStarted: true });
    ordinary.verify.mockResolvedValue(true);
    expect(await (await action(verify)).json()).toEqual({ outcome: 'card_setup_verified', cardSetup: { status: 'test_verified' } });
    const verified = write.mock.calls.at(-1)?.[0];
    expect(verified).not.toHaveProperty('visit_scheduled_start');
    expect(verified.intake_context.operationalOrdinaryStripeTestSetup).toMatchObject({ state: 'verified' });
    selectRow.mockResolvedValue({ data: { ...row(), intake_context: verified.intake_context } });
    const result = await (await offer()).json();
    expect(result).toMatchObject({ cardSetup: 'test_verified', ordinaryStripeTestCardSetup: true });
    expect(result).not.toHaveProperty('sessionId');
    expect((await action(accepted(suggestionId))).status).toBe(428);
    expect(checkVisitReservation).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledTimes(3);
    vi.stubEnv('CALMER_ORDINARY_STRIPE_TEST_CARD_SETUP_ENABLED', 'false');
    expect((await action(accepted(suggestionId))).status).toBe(404);
  });

  it('commits one proven expired-session replacement before returning its new setup link', async () => {
    expect((await action(proposed)).status).toBe(200);
    const proposal = write.mock.calls[0][0].intake_context;
    const suggestionId = proposal.timeSuggestion.id;
    const binding = { visitId: reference, userId: customer, suggestionId, revision: 1 };
    const oldSession = { ...binding, state: 'started', sessionId: 'cs_test_Old' };
    const marked = { ...proposal, operationalOrdinaryCardTestEligible: true, operationalOrdinaryStripeTestSetup: oldSession };
    vi.stubEnv('CALMER_ORDINARY_STRIPE_TEST_CARD_SETUP_ENABLED', 'true');
    ordinary.settings.mockReturnValue({ origin, ownerId: owner });
    ordinary.quota.mockResolvedValue({ allowed: true });
    selectRow.mockResolvedValue({ data: { ...row(), intake_context: marked } });
    const start = { action: 'start_ordinary_stripe_test_card_setup', suggestionId, revision: 1 };
    const checkoutUrl = 'https://checkout.stripe.com/c/pay/cs_test_New';
    ordinary.start.mockResolvedValueOnce({ sessionId: 'cs_test_New', checkoutUrl });
    expect((await action(start)).status).toBe(409);
    expect(write).toHaveBeenCalledTimes(1);

    ordinary.start.mockResolvedValueOnce({ sessionId: 'cs_test_New', checkoutUrl, replacedSessionId: 'cs_test_Old' });
    expect(await (await action(start)).json()).toEqual({ outcome: 'card_setup_started', checkoutUrl });
    expect(ordinary.start).toHaveBeenLastCalledWith(binding, 'cs_test_Old', true);
    const saved = write.mock.calls.at(-1)?.[0];
    expect(saved).not.toHaveProperty('visit_scheduled_start');
    expect(saved.intake_context.operationalOrdinaryStripeTestSetup).toEqual({
      ...oldSession, sessionId: 'cs_test_New', replacedExpiredSession: true,
    });

    selectRow.mockResolvedValue({ data: { ...row(), intake_context: saved.intake_context } });
    ordinary.start.mockResolvedValueOnce({ sessionId: 'cs_test_Newer', checkoutUrl, replacedSessionId: 'cs_test_New' });
    expect((await action(start)).status).toBe(409);
    expect(ordinary.start).toHaveBeenLastCalledWith(binding, 'cs_test_New', false);
    expect(write).toHaveBeenCalledTimes(2);
    expect((await action(accepted(suggestionId))).status).toBe(428);
  });

  it('checks current test card and exact availability without booking or writing the quote', async () => {
    expect((await action(proposed)).status).toBe(200);
    const proposal = write.mock.calls[0][0].intake_context;
    const suggestionId = proposal.timeSuggestion.id;
    const binding = { visitId: reference, userId: customer, suggestionId, revision: 1 };
    const setup = { ...binding, sessionId: 'cs_test_Saved' };
    vi.stubEnv('CALMER_ORDINARY_STRIPE_TEST_CARD_SETUP_ENABLED', 'true');
    ordinary.settings.mockReturnValue({ origin, ownerId: owner });
    ordinary.quota.mockResolvedValue({ allowed: true });
    const saved = (state: string) => ({ ...row(), intake_context: {
      ...proposal, operationalOrdinaryCardTestEligible: true,
      operationalOrdinaryStripeTestSetup: { ...setup, state },
    } });
    const check = { action: 'check_ordinary_stripe_test_availability', suggestionId, revision: 1 };
    selectRow.mockResolvedValueOnce({ data: saved('started') }).mockResolvedValue({ data: saved('verified') });
    expect((await action(check)).status).toBe(428);
    expect(ordinary.verify).not.toHaveBeenCalled();
    ordinary.verify.mockResolvedValueOnce(false).mockResolvedValue(true);
    expect((await action(check)).status).toBe(428);
    expect(checkVisitReservation).toHaveBeenCalledTimes(1);
    expect(await (await action(check)).json()).toEqual({
      outcome: 'test_availability_checked', revision: 1, reserved: false, charge: 'disabled',
    });
    expect(ordinary.verify).toHaveBeenLastCalledWith(binding, setup.sessionId);
    checkVisitReservation.mockResolvedValueOnce({ ok: false, status: 409 });
    expect((await action(check)).status).toBe(409);
    selectRow.mockResolvedValueOnce({ data: saved('verified') }).mockResolvedValueOnce({ data: saved('started') });
    expect((await action(check)).status).toBe(409);
    expect(write).toHaveBeenCalledTimes(1);
    expect((await action(accepted(suggestionId))).status).toBe(428);
  });

  it('records a no-charge test acceptance once without touching workflow or availability', async () => {
    expect((await action(proposed)).status).toBe(200);
    const proposal = write.mock.calls[0][0].intake_context;
    const suggestionId = proposal.timeSuggestion.id;
    const setup = { visitId: reference, userId: customer, suggestionId, revision: 1,
      sessionId: 'cs_test_Saved', state: 'verified' };
    const quote = { ...proposal, operationalOrdinaryCardTestEligible: true, operationalOrdinaryStripeTestSetup: setup };
    vi.stubEnv('CALMER_ORDINARY_STRIPE_TEST_CARD_SETUP_ENABLED', 'true');
    ordinary.settings.mockReturnValue({ origin, ownerId: owner });
    ordinary.available.mockResolvedValue(true);
    ordinary.quota.mockResolvedValue({ allowed: true });
    ordinary.verify.mockResolvedValue(true);
    selectRow.mockResolvedValue({ data: { ...row(), intake_context: quote } });
    const accept = { ...accepted(suggestionId), action: 'accept_ordinary_stripe_test_quote' };
    expect((await action({ ...accept, acceptNoChargeTerms: false })).status).toBe(400);
    expect(await (await action(accept)).json()).toEqual({
      outcome: 'test_quote_accepted', revision: 1, reserved: false, charge: 'disabled',
    });
    const saved = write.mock.calls.at(-1)?.[0];
    expect(Object.keys(saved).sort()).toEqual(['intake_context', 'updated_at']);
    expect(saved.intake_context).toEqual({ ...quote, operationalOrdinaryTestAcceptance: {
      suggestionId, revision: 1, termsVersion: accept.termsVersion, mode: 'test_no_reservation', acceptedAt: expect.any(String),
    } });
    expect(ordinary.verify).toHaveBeenCalledTimes(1);
    selectRow.mockResolvedValue({ data: { ...row(), intake_context: saved.intake_context } });
    expect(await (await GET(new Request(url), params)).json()).toMatchObject({ ordinaryStripeTestAccepted: true });
    expect((await action(accept)).status).toBe(200);
    expect((await action(accepted(suggestionId))).status).toBe(428);
    expect(write).toHaveBeenCalledTimes(2);
    expect(ordinary.verify).toHaveBeenCalledTimes(1);
    expect(notices.after).not.toHaveBeenCalled();
  });

  it('does not replace a quote while a hold attempt is unresolved, including lost Stripe replies', async () => {
    expect((await action(proposed)).status).toBe(200);
    const original = write.mock.calls[0][0].intake_context;
    const replacement = { ...proposed, revision: 1, time: '14:30' };
    checkVisitReservation.mockClear();
    write.mockClear();
    for (const intentId of [null, 'pi_Existing']) {
      selectRow.mockResolvedValue({ data: { ...row(), intake_context: { ...original,
        [ordinaryBookingHoldConsentKey]: { policy: 'visit_booking_hold_v1' },
        [ordinaryBookingHoldAttemptKey]: { intentId, bindingDigest: 'a'.repeat(64), generation: 1, claimedAtMs: Date.now() },
      } } });
      const refused = await action(replacement);
      expect(refused.status).toBe(409);
      expect(await refused.json()).toMatchObject({ code: 'booking_hold_needs_review' });
    }
    expect(write).not.toHaveBeenCalled();
    expect(checkVisitReservation).not.toHaveBeenCalled();
    expect(holds.start).not.toHaveBeenCalled();
    expect(holds.read).not.toHaveBeenCalled();
    selectRow.mockResolvedValue({ data: { ...row(), intake_context: {
      ...original, [ordinaryBookingHoldConsentKey]: { policy: 'visit_booking_hold_v1' },
    } } });
    expect((await action(replacement)).status).toBe(200);
    const updated = write.mock.calls[0][0].intake_context;
    expect(updated.timeSuggestion.id).not.toBe(original.timeSuggestion.id);
    expect(updated[ordinaryBookingHoldConsentKey]).toBeUndefined();
  });

  it('records exact booking-hold consent and dispatches once before allowing a fake quote acceptance', async () => {
    expect((await action(proposed)).status).toBe(200);
    const draft = write.mock.calls[0][0].intake_context;
    const suggestionId = draft.timeSuggestion.id;
    const verified = { visitId: reference, userId: customer, suggestionId, revision: 1, sessionId: 'cs_test_Hold', state: 'verified' };
    const quote = { ...draft, operationalOrdinaryCardTestEligible: true, operationalOrdinaryStripeTestSetup: verified };
    vi.stubEnv('CALMER_ORDINARY_STRIPE_TEST_CARD_SETUP_ENABLED', 'true');
    ordinary.settings.mockReturnValue({ origin, ownerId: owner });
    ordinary.available.mockResolvedValue(true);
    ordinary.verify.mockResolvedValue(true);
    ordinary.quota.mockResolvedValue({ allowed: true });
    const card = { mode: 'test', stripeAccountId: 'acct_A', stripeCustomerId: 'cus_A', paymentMethodId: 'pm_A' };
    ordinary.proof.mockResolvedValue(card);
    selectRow.mockResolvedValue({ data: { ...row(), intake_context: quote } });
    stripeWriteReadback.mockImplementation(saved => {
      selectRow.mockResolvedValue({ data: { ...row(), intake_context: saved.intake_context } });
      return { data: saved };
    });
    const quoteAction = { revision: 1, suggestionId };
    const consent = { ...quoteAction, action: 'authorize_ordinary_stripe_test_booking_hold',
      amountCents: 5000, holdTermsVersion: 'visit_booking_hold_v1', acceptTestBookingHold: true, renewAfterExpiry: true };
    const testAccept = { ...accepted(suggestionId), action: 'accept_ordinary_stripe_test_quote' };
    const start = { ...quoteAction, action: 'start_ordinary_stripe_test_booking_hold' };
    const read = { ...quoteAction, action: 'read_ordinary_stripe_test_booking_hold' };
    const bank = { ...quoteAction, action: 'start_ordinary_stripe_test_hold_bank_verification' };
    expect((await action(consent)).status).toBe(404);
    vi.stubEnv('CALMER_ORDINARY_STRIPE_TEST_BOOKING_HOLD_ENABLED', 'true');
    holds.enabled.mockReturnValue(true);
    expect((await action({ ...consent, acceptTestBookingHold: false })).status).toBe(400);
    expect((await action({ ...consent, amountCents: 5100 })).status).toBe(400);
    expect((await action(testAccept)).status).toBe(428);
    expect((await action(start)).status).toBe(428);
    expect((await action(bank)).status).toBe(428);
    expect(holds.handoff).not.toHaveBeenCalled();
    expect(holds.start).not.toHaveBeenCalled();

    expect(await (await action(consent)).json()).toEqual({
      outcome: 'test_hold_consent_saved', revision: 1, amountCents: 5000, reserved: false, charge: 'disabled',
    });
    expect(ordinary.proof).toHaveBeenCalledOnce();
    expect(holds.start).not.toHaveBeenCalled();
    expect((await action(consent)).status).toBe(200);
    const claimed = write.mock.calls.at(-1)?.[0].intake_context.operationalOrdinaryStripeTestHoldAttempt;
    expect(claimed).toMatchObject({ generation: 1, intentId: null });
    const consentView = await (await GET(new Request(url), params)).json();
    expect(consentView.ordinaryStripeTestBookingHold).toMatchObject({ amountCents: 5000, consentSaved: true, attemptRecorded: false });
    expect(JSON.stringify(consentView)).not.toMatch(/pm_A|cus_A|bindingDigest/);
    expect(await (await action(read)).json()).toMatchObject({ outcome: 'test_hold_needs_review' });
    expect(holds.start).not.toHaveBeenCalled();
    expect(holds.recover).not.toHaveBeenCalled();

    const evidence = { ...claimed, intentId: 'pi_Test', captureBeforeMs: Date.now() + 86_400_000,
      card, readAtMs: Date.now(), captureMethod: 'manual', amountCents: 5000, currency: 'usd',
      status: 'requires_capture', amountCapturable: 5000, amountReceived: 0,
      cancellationReason: null, canceledAtMs: null };
    delete evidence.claimedAtMs;
    const challenge = { ...evidence, status: 'requires_action', amountCapturable: 0, captureBeforeMs: null };
    holds.start.mockImplementationOnce(async (_input, dispatch) => {
      expect(await dispatch()).toBe(true);
      expect(await dispatch()).toBe(false);
      return challenge;
    });
    holds.read.mockResolvedValue(challenge);
    expect(await (await action(start)).json()).toEqual({
      outcome: 'test_hold_bank_verification_required', revision: 1, amountCents: 5000, reserved: false, charge: 'disabled',
    });
    expect(await (await action(start)).json()).toMatchObject({ outcome: 'test_hold_bank_verification_required' });
    expect(holds.start).toHaveBeenCalledOnce();
    const handoff = { outcome: 'verify_test_hold_with_bank', revision: 1, amountCents: 5000,
      account: 'acct_A', publishableKey: 'pk_test_Fictional', clientSecret: 'pi_Test_secret_Fictional' };
    holds.handoff.mockResolvedValueOnce(handoff);
    const writeCount = write.mock.calls.length;
    const response = await action(bank);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await response.json()).toEqual(handoff);
    expect(holds.handoff).toHaveBeenCalledWith(expect.objectContaining({
      savedAttempt: expect.objectContaining({ intentId: 'pi_Test' }),
    }), 1);
    expect(write).toHaveBeenCalledTimes(writeCount);
    expect(holds.start).toHaveBeenCalledOnce();
    expect(JSON.stringify(await (await action(read)).json())).not.toContain(handoff.clientSecret);
    expect((await action(testAccept)).status).toBe(428);
    holds.read.mockResolvedValue(evidence);
    expect(await (await action(read)).json()).toMatchObject({ outcome: 'test_hold_verified' });
    expect(write.mock.calls.at(-1)?.[0].intake_context.operationalOrdinaryStripeTestHoldAttempt).toMatchObject({
      intentId: evidence.intentId, generation: 1, captureBeforeMs: evidence.captureBeforeMs,
    });
    expect(write).toHaveBeenCalledTimes(writeCount + 1);
    const divergentExpiry = { ...evidence, captureBeforeMs: evidence.captureBeforeMs + 60000 };
    holds.read.mockResolvedValueOnce(divergentExpiry);
    expect(await (await action(read)).json()).toMatchObject({ outcome: 'test_hold_needs_review' });
    expect(await (await action(read)).json()).toMatchObject({ outcome: 'test_hold_verified' });
    expect(write).toHaveBeenCalledTimes(writeCount + 1);
    expect(holds.start).toHaveBeenCalledOnce();
    expect(await (await action(testAccept)).json()).toMatchObject({ outcome: 'test_quote_accepted', reserved: false });
    expect((await action(accepted(suggestionId))).status).toBe(428);

    const renewal = { ...quoteAction, action: 'renew_ordinary_stripe_test_booking_hold', expiredGeneration: 1 };
    expect((await action(renewal)).status).toBe(428);
    vi.setSystemTime(evidence.captureBeforeMs);
    expect((await action(renewal)).status).toBe(428); // An elapsed clock is not provider confirmation.
    const canceled = { ...evidence, status: 'canceled', amountCapturable: 0, captureBeforeMs: null,
      canceledAtMs: evidence.captureBeforeMs, readAtMs: Date.now() };
    holds.read.mockResolvedValue({ ...canceled, cancellationReason: 'requested_by_customer' });
    expect((await action(renewal)).status).toBe(428);
    holds.read.mockResolvedValue({ ...canceled, cancellationReason: 'automatic' });
    expect(await (await action(read)).json()).toMatchObject({ outcome: 'test_hold_expired', expiredGeneration: 1 });
    expect(holds.start).toHaveBeenCalledOnce();
    holds.start.mockImplementationOnce(async (input, dispatch) => {
      expect(input.savedAttempt).toMatchObject({ generation: 2, intentId: null, captureBeforeMs: null });
      expect(await dispatch()).toBe(true);
      expect(await dispatch()).toBe(false);
      // Simulate a lost reply after the provider request was sent.
      return null;
    });
    expect(await (await action(renewal)).json()).toMatchObject({ outcome: 'test_hold_needs_review' });
    const rowAfterRenewal = write.mock.calls.at(-1)?.[0].intake_context;
    expect(rowAfterRenewal.operationalOrdinaryStripeTestHoldPrevious).toMatchObject({
      generation: 1, intentId: evidence.intentId, captureBeforeMs: evidence.captureBeforeMs,
    });
    expect(rowAfterRenewal.operationalOrdinaryStripeTestHoldDispatch.generation).toBe(2);
    expect((await action(renewal)).status).toBe(409);
    expect(await (await action(start)).json()).toMatchObject({ outcome: 'test_hold_needs_review' });
    expect(holds.start).toHaveBeenCalledTimes(2);
    expect(holds.recover).not.toHaveBeenCalled();
    const writeCountAfterRenewal = write.mock.calls.length;
    expect(await (await action(read)).json()).toMatchObject({ outcome: 'test_hold_needs_review' });
    expect(write).toHaveBeenCalledTimes(writeCountAfterRenewal);
    const recovered = { ...evidence, intentId: 'pi_Recovered', generation: 2, readAtMs: Date.now(),
      captureBeforeMs: Date.now() + 86_400_000 };
    holds.recover.mockResolvedValueOnce(recovered);
    const recovery = await action(read);
    expect(await recovery.json()).toEqual({ outcome: 'test_hold_verified', revision: 1,
      amountCents: 5000, reserved: false, charge: 'disabled' });
    expect(write.mock.calls.at(-1)?.[0].intake_context.operationalOrdinaryStripeTestHoldAttempt).toMatchObject({
      intentId: recovered.intentId, generation: 2, captureBeforeMs: recovered.captureBeforeMs,
    });
    holds.read.mockResolvedValue(recovered);
    expect(await (await action(read)).json()).toMatchObject({ outcome: 'test_hold_verified' });
    expect(write).toHaveBeenCalledTimes(writeCountAfterRenewal + 1);
    expect(holds.recover).toHaveBeenCalledTimes(2);
    expect(holds.start).toHaveBeenCalledTimes(2);
    expect(write.mock.calls.every(([patch]) => !('visit_scheduled_start' in patch))).toBe(true);
    expect(notices.after).not.toHaveBeenCalled();
  });

  it('leaves a regular quote unreserved when required secure card setup is unavailable', async () => {
    vi.stubEnv('CALMER_OPERATIONAL_VISIT_REQUIRE_CARD_SETUP', 'true');
    vi.stubEnv('ENV_TARGET', 'cloud');
    vi.stubEnv('VERCEL_ENV', 'production');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', APPROVED_CLOUD_SUPABASE_URL);
    expect((await action(proposed)).status).toBe(200);
    const quote = write.mock.calls[0][0].intake_context;
    const suggestionId = quote.timeSuggestion.id;
    selectRow.mockResolvedValue({ data: { ...row(), intake_context: {
      ...quote, operationalPreBookingCard: { kind: 'booking_card_test_v1', visitId: reference,
        userId: customer, suggestionId, revision: 1 },
    } } });
    const snapshot = await (await GET(new Request(url), params)).json();
    expect(snapshot).toMatchObject({ cardSetup: 'required', cardSetupUnavailable: true, charge: 'disabled' });
    expect(snapshot).not.toHaveProperty('simulateCardSetup');
    expect(snapshot).not.toHaveProperty('stripeTestCardSetup');
    const blocked = await action(accepted(suggestionId));
    expect(blocked.status).toBe(428);
    expect(await blocked.json()).toMatchObject({ code: 'card_setup_unavailable' });
    expect(checkVisitReservation).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledTimes(1);
    expect(sdk.Stripe).not.toHaveBeenCalled();
    expect((await action({ action: 'decline', revision: 1, suggestionId,
      alternate: { date: '2026-01-09', time: '13:00' } })).status).toBe(200);
    expect(write.mock.calls[1][0]).not.toHaveProperty('visit_scheduled_start');
  });

  it('blocks reservation before any write unless the current customer and quote have trusted test-card evidence', async () => {
    vi.stubEnv('CALMER_OPERATIONAL_VISIT_REQUIRE_CARD_SETUP', 'true');
    vi.stubEnv('ENV_TARGET', 'local');
    vi.stubEnv('VERCEL_ENV', 'preview');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://127.0.0.1:54321');
    vi.stubEnv('OFFLINE_ASSEMBLY_PROOF', 'true');
    expect((await action(proposed)).status).toBe(200);
    const proposal = write.mock.calls[0][0].intake_context;
    const suggestionId = proposal.timeSuggestion.id;
    const binding = { visitId: reference, userId: customer, suggestionId, revision: 1 };
    const pins = { customerId: 'cus_TestCustomer', expectedIntent: 'seti_TestSetup' };
    const intent = { id: pins.expectedIntent, object: 'setup_intent', livemode: false, status: 'succeeded',
      customer: pins.customerId, payment_method: 'pm_TestOnly', usage: 'off_session', metadata: {
        visit_id: reference, visit_customer_account_id: customer, visit_proposal_id: suggestionId,
        visit_approval_revision: '1', visit_payment_purpose: 'pre_booking_card_setup_v1',
      } };
    const plan = preparePreBookingTestCard(binding, pins.customerId, 'http://127.0.0.1:3000');
    expect(plan?.parameters).toMatchObject({ mode: 'setup', customer: pins.customerId, payment_method_types: ['card'],
      metadata: intent.metadata, setup_intent_data: { metadata: intent.metadata } });
    expect(plan?.parameters).not.toHaveProperty('line_items');
    expect(plan?.parameters).not.toHaveProperty('payment_intent_data');
    expect(preparePreBookingTestCard(binding, pins.customerId, origin)).toBeNull();
    const proof = verifyPreBookingTestCard(binding, pins, intent);
    expect(proof).toEqual({ ...binding, kind: 'booking_card_test_v1' });
    for (const invalid of [{ status: 'requires_payment_method' }, { status: 'requires_action' },
      { status: 'processing' }, { livemode: true }, { id: 'seti_Other' }, { customer: 'cus_Other' },
      { payment_method: null }, { metadata: { ...intent.metadata, visit_approval_revision: '2' } }]) {
      expect(verifyPreBookingTestCard(binding, pins, { ...intent, ...invalid })).toBeNull();
    }
    const stored = (witness: unknown) => ({
      data: { ...row(), intake_context: { ...proposal, operationalPreBookingCard: witness } },
    });
    const input = accepted(suggestionId);
    for (const witness of [undefined, { ...proof, revision: 2 }, { ...proof, userId: owner },
      { ...proof, visitId: customer }, { ...proof, suggestionId: owner }]) {
      selectRow.mockResolvedValue(stored(witness));
      expect(await (await GET(new Request(url), params)).json()).toMatchObject({ cardSetup: 'required' });
      const response = await action(input);
      expect(response.status).toBe(428);
      expect(await response.json()).toMatchObject({ code: 'card_setup_required' });
    }
    expect(write).toHaveBeenCalledTimes(1);
    expect(checkVisitReservation).toHaveBeenCalledTimes(1);
    expect((await action({ ...input, operationalPreBookingCard: proof })).status).toBe(400);
    selectRow.mockResolvedValue(stored(proof));
    vi.stubEnv('OFFLINE_ASSEMBLY_PROOF', 'false');
    expect((await action(input)).status).toBe(428);
    vi.stubEnv('OFFLINE_ASSEMBLY_PROOF', 'true');
    vi.stubEnv('VERCEL_ENV', 'production');
    expect((await action(input)).status).toBe(428);
    vi.stubEnv('VERCEL_ENV', 'preview');
    const ready = await (await GET(new Request(url), params)).json();
    expect(ready).toMatchObject({ cardSetup: 'test_verified' });
    expect(JSON.stringify(ready)).not.toContain('TestSetup');
    const response = await action(input);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ booked: true, charge: 'disabled' });
    expect(write).toHaveBeenCalledTimes(2);
    expect(write.mock.calls[1][0].intake_context).not.toHaveProperty('operationalPreBookingCard');
  });

  it('saves, reloads, and uses fictional verification for one pinned local quote without reserving at setup', async () => {
    const site = 'http://127.0.0.1:3000';
    const localUrl = url.replace(origin, site);
    for (const [key, value] of Object.entries({
      CALMER_OPERATIONAL_VISIT_REQUIRE_CARD_SETUP: 'true', CALMER_LOCAL_PRE_BOOKING_CARD_ENABLED: 'true',
      CALMER_LOCAL_TEST_CARD_BROWSER_ENABLED: 'true', ENV_TARGET: 'local', VERCEL_ENV: 'preview',
      NEXT_PUBLIC_SITE_URL: site, NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321', OFFLINE_ASSEMBLY_PROOF: 'true',
      CALMER_LOCAL_TEST_CARD_EVIDENCE_VISIT_ID: reference, CALMER_LOCAL_TEST_CARD_EVIDENCE_USER_ID: customer,
      CALMER_REQUEST_PILOT_OWNER_ID: owner,
    })) vi.stubEnv(key, value);
    const post = (body: object, requestOrigin = site) => POST(new Request(localUrl, {
      method: 'POST', headers: { origin: requestOrigin, 'content-type': 'application/json' }, body: JSON.stringify(body),
    }), params);
    const read = () => GET(new Request(localUrl), params);

    expect((await post(proposed)).status).toBe(200);
    const proposal = write.mock.calls[0][0].intake_context;
    const suggestionId = proposal.timeSuggestion.id;
    const setup = { action: 'simulate_card_setup', revision: 1, suggestionId };
    const book = accepted(suggestionId);
    selectRow.mockResolvedValue({ data: { ...row(), intake_context: proposal } });
    expect(await (await read()).json()).toMatchObject({ cardSetup: 'required', simulateCardSetup: true });
    expect((await post(book)).status).toBe(428);
    expect((await post(setup, 'http://outside.invalid')).status).toBe(404);
    expect((await post({ ...setup, intentId: 'seti_Browser' })).status).toBe(400);
    verifyAuth.mockResolvedValueOnce({ user: { id: owner, email, email_confirmed_at: '2025-12-01' } });
    expect((await post(setup)).status).toBe(404);
    expect((await post({ ...setup, revision: 0 })).status).toBe(409);
    expect(write).toHaveBeenCalledTimes(1);
    expect(await (await post(setup)).json()).toEqual({ cardSetup: 'test_verified', revision: 1, charge: 'disabled' });
    const setupWrite = write.mock.calls[1][0];
    expect(setupWrite).not.toHaveProperty('visit_scheduled_start');
    expect(setupWrite).not.toHaveProperty('visit_scheduled_end');
    expect(setupWrite.intake_context.workflow).toEqual(proposal.workflow);
    expect(setupWrite.intake_context.operationalPreBookingCard).toEqual({
      kind: 'booking_card_test_v1', visitId: reference, userId: customer, suggestionId, revision: 1,
    });
    expect(equalities).toHaveBeenCalledWith('intake_context', JSON.stringify(proposal));
    selectRow.mockResolvedValue({ data: { ...row(), intake_context: setupWrite.intake_context } });
    expect(await (await read()).json()).toMatchObject({ cardSetup: 'test_verified' });
    expect(await (await post(setup)).json()).toMatchObject({ cardSetup: 'test_verified' });
    expect(write).toHaveBeenCalledTimes(2);
    expect((await post(book)).status).toBe(200);
    expect(write.mock.calls[2][0]).toHaveProperty('visit_scheduled_start');
    expect(write.mock.calls[2][0].intake_context).not.toHaveProperty('operationalPreBookingCard');
    expect(write.mock.calls[2][0].intake_context).not.toHaveProperty(operationalBookedStripeTestCardKey);

    vi.stubEnv('VERCEL_ENV', 'production');
    expect((await post(setup)).status).toBe(404);
    expect(write).toHaveBeenCalledTimes(3);
  });

  it('requires exact fictional hold consent and writes the reservation and synthetic hold together', async () => {
    const site = 'http://127.0.0.1:3000';
    const localUrl = url.replace(origin, site);
    const fakeEmail = 'customer@example.invalid';
    for (const [key, value] of Object.entries({
      CALMER_OPERATIONAL_VISIT_REQUIRE_CARD_SETUP: 'true', CALMER_LOCAL_PRE_BOOKING_CARD_ENABLED: 'true',
      CALMER_LOCAL_TEST_CARD_BROWSER_ENABLED: 'true', ENV_TARGET: 'local', VERCEL_ENV: 'preview',
      NEXT_PUBLIC_SITE_URL: site, NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321', OFFLINE_ASSEMBLY_PROOF: 'true',
      CALMER_LOCAL_TEST_CARD_EVIDENCE_VISIT_ID: reference, CALMER_LOCAL_TEST_CARD_EVIDENCE_USER_ID: customer,
      CALMER_REQUEST_PILOT_OWNER_ID: owner, CALMER_OPERATIONAL_VISIT_CLOCK_ENABLED: 'true', VISIT_REQUEST_TEST_MODE: 'true',
      CALMER_OPERATIONAL_VISIT_LIFECYCLE_SIMULATION_ENABLED: 'true', CALMER_OPERATIONAL_VISIT_CLOCK_NOTICE_SIMULATION_ENABLED: 'true',
      CALMER_OPERATIONAL_VISIT_RECEIPT_ENABLED: 'true', CALMER_BOOKING_HOLD_CHECKOUT_REHEARSAL_ENABLED: 'true',
      TRANSACTIONAL_RESEND_PROVIDER: 'fake',
    })) vi.stubEnv(key, value);
    notices.settings.mockReturnValue({ visitId: reference, userId: customer, ownerId: owner, origin: site });
    verifyAuth.mockResolvedValue({ user: { id: customer, email: fakeEmail, email_confirmed_at: '2025-12-01' } });
    const post = (body: object) => POST(new Request(localUrl, {
      method: 'POST', headers: { origin: site, 'content-type': 'application/json' }, body: JSON.stringify(body),
    }), params);
    const select = (context: object) => selectRow.mockResolvedValue({ data: { ...row(), email: fakeEmail, intake_context: context } });
    select({ ...row().intake_context, operationalBookingHoldCheckoutFixture: true });
    expect((await post(proposed)).status).toBe(200);
    const quote = write.mock.calls.at(-1)?.[0].intake_context;
    select(quote);
    const id = quote.timeSuggestion.id;
    const book = accepted(id);
    const fictionalHoldConsent = { amountCents: 5000, policyVersion: 'visit_booking_hold_v1', renewAfterExpiry: true };
    expect(await (await GET(new Request(localUrl), params)).json()).toMatchObject({
      fictionalBookingHold: { amountCents: 5000, version: fictionalHoldConsent.policyVersion }, cardSetup: 'required',
    });
    expect((await post(book)).status).toBe(428);
    expect((await post({ ...book, fictionalHoldConsent })).status).toBe(428);
    expect((await post({ ...book, fictionalHoldConsent: { ...fictionalHoldConsent, amountCents: 4900 } })).status).toBe(400);
    expect((await post({ action: 'simulate_card_setup', revision: 1, suggestionId: id })).status).toBe(200);
    const setup = write.mock.calls.at(-1)?.[0].intake_context;
    select({ ...setup, operationalOrdinaryStripeTestHoldAttempt: { intentId: null } });
    expect((await post({ action: 'decline', revision: 1, suggestionId: id })).status).toBe(409);
    expect(write).toHaveBeenCalledTimes(2);
    select(setup);
    expect((await post({ ...book, fictionalHoldConsent })).status).toBe(200);
    const booked = write.mock.calls.at(-1)?.[0];
    expect(booked).toMatchObject({ visit_scheduled_start: quote.timeSuggestion.start, visit_scheduled_end: quote.timeSuggestion.end,
      intake_context: { operationalBookingPaymentMode: 'no_charge', workflow: { state: 'accepted' },
        operationalOrdinaryStripeTestHoldAttempt: { intentId: expect.stringMatching(/^pi_Fictional/), generation: 1 },
        operationalOrdinaryStripeTestHoldConsent: { booking: { visitId: reference, proposalId: id, userId: customer },
          amountCents: 5000, renewAfterExpiry: true },
      },
    });
    expect(holds.start).not.toHaveBeenCalled();
    selectRow.mockResolvedValue({ data: { ...row(), ...booked, email: fakeEmail } });
    expect((await post({ ...book, fictionalHoldConsent })).status).toBe(404);
    expect(write).toHaveBeenCalledTimes(3);
  });

  it('opens and verifies only the persisted Stripe test session for one account and quote before booking', async () => {
    const site = 'http://127.0.0.1:3000';
    const localUrl = url.replace(origin, site);
    const stripeCustomer = 'cus_Fictional';
    const sessionId = 'cs_test_Fictional';
    const setupIntent = 'seti_Fictional';
    const checkoutUrl = 'https://checkout.stripe.com/c/pay/' + sessionId;
    for (const [key, value] of Object.entries({
      CALMER_OPERATIONAL_VISIT_REQUIRE_CARD_SETUP: 'true', CALMER_PRE_BOOKING_STRIPE_TEST_ENABLED: 'true',
      ENV_TARGET: 'local', VERCEL_ENV: 'preview', VISIT_REQUEST_TEST_MODE: 'true', NEXT_PUBLIC_SITE_URL: site,
      NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321', OFFLINE_ASSEMBLY_PROOF: 'false',
      CALMER_LOCAL_TEST_CARD_EVIDENCE_VISIT_ID: reference, CALMER_LOCAL_TEST_CARD_EVIDENCE_USER_ID: customer,
      CALMER_REQUEST_PILOT_OWNER_ID: owner, VISIT_STRIPE_SANDBOX_SECRET_KEY: 'rk_test_Fictional',
      CALMER_PRE_BOOKING_STRIPE_TEST_CUSTOMER_ID: stripeCustomer,
    })) vi.stubEnv(key, value);
    const post = (body: object, requestOrigin = site) => POST(new Request(localUrl, { method: 'POST',
      headers: { origin: requestOrigin, 'content-type': 'application/json' }, body: JSON.stringify(body) }), params);
    const read = () => GET(new Request(localUrl), params);
    expect((await post(proposed)).status).toBe(200);
    const proposal = write.mock.calls[0][0].intake_context;
    const suggestionId = proposal.timeSuggestion.id;
    const start = { action: 'start_stripe_test_card_setup', revision: 1, suggestionId };
    const verify = { ...start, action: 'verify_stripe_test_card_setup' };
    const book = accepted(suggestionId);
    const metadata = { visit_id: reference, visit_customer_account_id: customer, visit_proposal_id: suggestionId,
      visit_approval_revision: '1', visit_payment_purpose: 'pre_booking_card_setup_v1' };
    const open = { id: sessionId, object: 'checkout.session', livemode: false, status: 'open',
      mode: 'setup', customer: stripeCustomer, payment_status: 'no_payment_required', amount_total: null,
      payment_intent: null, client_reference_id: reference, metadata, url: checkoutUrl, setup_intent: null };
    const completed = { ...open, url: null, status: 'complete', setup_intent: setupIntent };

    selectRow.mockResolvedValue({ data: { ...row(), intake_context: { ...proposal,
      operationalPreBookingCard: { kind: 'booking_card_test_v1', visitId: reference, userId: customer, suggestionId, revision: 1 },
    } } });
    expect(await (await read()).json()).toMatchObject({ cardSetup: 'required', stripeTestCardSetup: true });
    expect((await post(book)).status).toBe(428);
    expect(await (await post(verify)).json()).toMatchObject({ code: 'card_setup_not_started' });
    expect((await post(start, 'http://outside.invalid')).status).toBe(404);
    expect((await post({ ...verify, sessionId })).status).toBe(400);
    expect((await post({ ...start, suggestionId: owner })).status).toBe(409);
    verifyAuth.mockResolvedValueOnce({ user: { id: owner, email, email_confirmed_at: '2025-12-01' } });
    expect((await post(start)).status).toBe(404);
    expect(sdk.Stripe).not.toHaveBeenCalled();

    sdk.start.mockResolvedValue(open);
    stripeWriteReadback.mockReturnValueOnce({ data: null });
    const conflicted = await post(start);
    expect(conflicted.status).toBe(409);
    expect(JSON.stringify(await conflicted.json())).not.toContain(checkoutUrl);
    sdk.start.mockClear();
    expect(await (await post(start)).json()).toEqual({ outcome: 'card_setup_started', checkoutUrl });
    expect(sdk.start).toHaveBeenCalledOnce();
    expect(sdk.start.mock.calls[0][0]).toMatchObject({ mode: 'setup', metadata });
    expect(sdk.start.mock.calls[0][0]).not.toHaveProperty('payment_intent_data');
    const staged = write.mock.calls.at(-1)![0];
    expect(staged).not.toHaveProperty('visit_scheduled_start');
    expect(staged.intake_context.operationalPreBookingStripeCard).toMatchObject({ state: 'started', sessionId,
      visitId: reference, userId: customer, suggestionId, revision: 1 });
    selectRow.mockResolvedValue({ data: { ...row(), intake_context: staged.intake_context } });
    const quote = await (await read()).json();
    expect(quote).toMatchObject({ cardSetup: 'required', stripeTestCardSetup: true, stripeTestCardStarted: true });
    expect(JSON.stringify(quote)).not.toContain(sessionId);
    expect((await post(book)).status).toBe(428);

    const stagedWrites = write.mock.calls.length;
    sdk.readSession.mockResolvedValue(open);
    expect(await (await post(start)).json()).toEqual({ outcome: 'card_setup_started', checkoutUrl });
    expect(sdk.start).toHaveBeenCalledOnce();
    expect(write).toHaveBeenCalledTimes(stagedWrites);
    const pending = await post(verify);
    expect(pending.status).toBe(409);
    expect(await pending.json()).toMatchObject({ code: 'card_setup_pending' });
    expect(sdk.readSession).toHaveBeenLastCalledWith(sessionId);
    expect(sdk.readSetup).not.toHaveBeenCalled();

    sdk.readSession.mockResolvedValue(completed);
    sdk.readSetup.mockResolvedValue({ id: setupIntent, object: 'setup_intent', livemode: false, status: 'succeeded',
      customer: stripeCustomer, payment_method: 'pm_Fictional', usage: 'off_session', metadata });
    expect(await (await post(verify)).json()).toEqual({ outcome: 'card_setup_verified', cardSetup: { status: 'test_verified' } });
    expect(sdk.readSetup).toHaveBeenCalledExactlyOnceWith(setupIntent);
    const proof = write.mock.calls.at(-1)![0];
    expect(proof.intake_context.operationalPreBookingStripeCard).toMatchObject({ state: 'verified', sessionId });
    expect(JSON.stringify(proof.intake_context.operationalPreBookingStripeCard)).not.toMatch(/cus_|seti_|pm_/);
    expect(proof).not.toHaveProperty('visit_scheduled_start');
    selectRow.mockResolvedValue({ data: { ...row(), intake_context: proof.intake_context } });
    const verifiedQuote = await (await read()).json();
    expect(verifiedQuote).toMatchObject({ cardSetup: 'test_verified', stripeTestCardSetup: true });
    expect(verifiedQuote).not.toHaveProperty('stripeTestCardStarted');
    expect(JSON.stringify(verifiedQuote)).not.toContain(sessionId);
    const { sessionId: _oldSessionId, ...legacyVerified } = proof.intake_context.operationalPreBookingStripeCard;
    selectRow.mockResolvedValue({ data: { ...row(), intake_context: { ...proof.intake_context,
      operationalPreBookingStripeCard: legacyVerified } } });
    expect((await post(book)).status).toBe(428);
    expect(await (await read()).json()).toMatchObject({ cardSetup: 'required' });

    selectRow.mockResolvedValue({ data: { ...row(), intake_context: proof.intake_context } });
    const acceptedResponse = await post(book);
    expect(acceptedResponse.status).toBe(200);
    expect(await acceptedResponse.json()).toEqual({ booked: true, revision: 2, charge: 'disabled' });
    const reservation = write.mock.calls.at(-1)![0];
    expect(reservation).toHaveProperty('visit_scheduled_start');
    expect(reservation.intake_context).not.toHaveProperty('operationalPreBookingStripeCard');
    const association = reservation.intake_context[operationalBookedStripeTestCardKey];
    const agreement = reservation.intake_context.meteredBillingConsentHistory[0];
    const binding = { visitId: reference, userId: customer, bookingId: suggestionId, agreementId: agreement.agreementId,
      approvalRevision: agreement.approvalRevision, rateVersion: agreement.rates.version };
    expect(association).toEqual({ ...binding, kind: 'booked_stripe_test_setup_v1', sessionId,
      fixtureDigest: proof.intake_context.operationalPreBookingStripeCard.fixtureDigest });
    expect(readOperationalBookedStripeTestCard(binding, association)).toEqual({ sessionId });
    for (const changes of [{ visitId: owner }, { userId: owner }, { bookingId: owner }, { agreementId: owner },
      { approvalRevision: agreement.approvalRevision + 1 }, { rateVersion: 'wrong-version' }]) {
      expect(readOperationalBookedStripeTestCard({ ...binding, ...changes }, association)).toBeNull();
    }
    expect(readOperationalBookedStripeTestCard(binding, { ...association, sessionId: 'cs_live_Fictional' })).toBeNull();
    vi.stubEnv('CALMER_PRE_BOOKING_STRIPE_TEST_CUSTOMER_ID', 'cus_Changed');
    expect(readOperationalBookedStripeTestCard(binding, association)).toBeNull();
    vi.stubEnv('CALMER_PRE_BOOKING_STRIPE_TEST_CUSTOMER_ID', stripeCustomer);
    vi.stubEnv('OFFLINE_ASSEMBLY_PROOF', 'true');
    expect(readOperationalBookedStripeTestCard(binding, association)).toBeNull();
    expect(sdk.pay).not.toHaveBeenCalled();
  });

  it('reserves a marked hosted preview fixture only after fresh matching test-card evidence', async () => {
    const site = 'https://calmer-private-preview.vercel.app';
    const previewUrl = url.replace(origin, site);
    const stripeCustomer = 'cus_Fictional';
    const sessionId = 'cs_test_Fictional';
    const setupIntentId = 'seti_Fictional';
    const methodId = 'pm_Fictional';
    const checkoutUrl = 'https://checkout.stripe.com/c/pay/' + sessionId;
    const post = (body: object) => POST(new Request(previewUrl, {
      method: 'POST', headers: { origin: site, 'content-type': 'application/json' }, body: JSON.stringify(body),
    }), params);
    for (const [key, value] of Object.entries({
      CALMER_OPERATIONAL_VISIT_REQUIRE_CARD_SETUP: 'true',
      CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_ENABLED: 'true',
      CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_VISIT_ID: reference,
      CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_USER_ID: customer,
      CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_OWNER_ID: owner,
      CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_CUSTOMER_ID: stripeCustomer,
      ENV_TARGET: 'cloud', VERCEL_ENV: 'preview', VERCEL_URL: new URL(site).hostname,
      NEXT_PUBLIC_SITE_URL: site, NEXT_PUBLIC_SUPABASE_URL: APPROVED_CLOUD_SUPABASE_URL,
      VISIT_STRIPE_SANDBOX_SECRET_KEY: 'rk_test_Fictional', OFFLINE_ASSEMBLY_PROOF: 'false',
    })) vi.stubEnv(key, value);

    expect((await post(proposed)).status).toBe(404); // Pin alone is not a fictional record.
    expect(write).not.toHaveBeenCalled();
    expect(sdk.Stripe).not.toHaveBeenCalled();
    selectRow.mockResolvedValue({ data: { ...row(), intake_context: { ...context(), operationalHostedCardTestFixture: true } } });
    vi.stubEnv('VERCEL_ENV', 'production');
    expect((await action(proposed)).status).toBe(404); // No ordinary fallback on a misconfigured preview deployment.
    vi.stubEnv('VERCEL_ENV', 'preview');
    expect((await post(proposed)).status).toBe(200);
    const proposal = write.mock.calls.at(-1)![0].intake_context;
    const suggestionId = proposal.timeSuggestion.id;
    selectRow.mockResolvedValue({ data: { ...row(), intake_context: proposal } });
    const start = { action: 'start_stripe_test_card_setup', revision: 1, suggestionId };
    const verify = { ...start, action: 'verify_stripe_test_card_setup' };
    const book = accepted(suggestionId);
    expect((await post(book)).status).toBe(428);
    expect(sdk.Stripe).not.toHaveBeenCalled();

    sdk.start.mockImplementation(async params => ({
      id: sessionId, object: 'checkout.session', livemode: false, status: 'open', mode: 'setup', customer: stripeCustomer,
      payment_status: 'no_payment_required', amount_total: null, payment_intent: null, client_reference_id: reference,
      metadata: params.metadata, url: checkoutUrl, setup_intent: null,
    }));
    const started = await post(start);
    expect(await started.json()).toEqual({ outcome: 'card_setup_started', checkoutUrl });
    const request = sdk.start.mock.calls[0][0];
    expect(request).toMatchObject({ mode: 'setup', customer: stripeCustomer, payment_method_types: ['card'] });
    expect(request).not.toHaveProperty('payment_intent_data');
    expect(new URL(request.success_url).origin).toBe(site);
    const staged = write.mock.calls.at(-1)![0].intake_context;
    selectRow.mockResolvedValue({ data: { ...row(), intake_context: staged } });
    sdk.readSession.mockResolvedValue({ id: sessionId, object: 'checkout.session', livemode: false, status: 'complete',
      mode: 'setup', customer: stripeCustomer, payment_status: 'no_payment_required', amount_total: null, payment_intent: null,
      client_reference_id: reference, metadata: request.metadata, url: null, setup_intent: setupIntentId });
    sdk.readSetup.mockResolvedValue({ id: setupIntentId, object: 'setup_intent', livemode: false, status: 'succeeded',
      customer: stripeCustomer, payment_method: methodId, usage: 'off_session', metadata: request.metadata });
    const activeCard = { id: methodId, object: 'payment_method', livemode: false, type: 'card',
      customer: stripeCustomer, card: { exp_month: 12, exp_year: 2028 } };
    sdk.readCard.mockResolvedValue(activeCard);
    expect((await post(verify)).status).toBe(200);

    const verified = write.mock.calls.at(-1)![0].intake_context;
    selectRow.mockResolvedValue({ data: { ...row(), intake_context: verified } });
    const writtenBeforeAcceptance = write.mock.calls.length;
    sdk.readCard.mockResolvedValueOnce({ ...activeCard, customer: null });
    expect((await post(book)).status).toBe(428);
    expect(write).toHaveBeenCalledTimes(writtenBeforeAcceptance);
    expect(await (await post(book)).json()).toEqual({ booked: true, revision: 2, charge: 'disabled' });
    expect(write.mock.calls.at(-1)![0].visit_scheduled_start).toBeDefined();
    const saved = write.mock.calls.at(-1)![0].intake_context;
    expect(saved.operationalBookingPaymentMode).toBe('no_charge');
    expect(saved[operationalBookedStripeTestCardKey]).toBeDefined();
    expect(sdk.readCard).toHaveBeenCalledTimes(3);
    expect(sdk.pay).not.toHaveBeenCalled();
  });

  it('never reuses a drive estimate after the other reservation changes', async () => {
    expect((await action(proposed)).status).toBe(200);
    const proposal = write.mock.calls[0][0].intake_context;
    selectRow.mockResolvedValue({ data: { ...row(), intake_context: proposal } });
    checkVisitReservation.mockResolvedValue({ ok: true, routeCheck: {
      neighborId: customer, start: '2026-01-08T19:00:00Z', end: '2026-01-08T20:00:00Z', driveMinutes: 30,
    } });
    expect((await action(accepted(proposal.timeSuggestion.id))).status).toBe(409);
    expect(write).toHaveBeenCalledTimes(1);
  });
});


it('gates ordinary card actions before provider access and returns a URL only after exact save', async () => {
  const proposal = await (await action(proposed)).json();
  const offered = write.mock.calls.at(-1)?.[0].intake_context;
  selectRow.mockResolvedValue({ data: { ...row(), intake_context: offered } });
  write.mockClear();
  const start = { action: 'start_ordinary_live_card_setup', revision: 1, suggestionId: proposal.suggestionId };
  expect((await action(start)).status).toBe(404);
  live.enabled.mockReturnValue(true);
  ordinary.quota.mockResolvedValue({ allowed: true });
  verifyAuth.mockResolvedValueOnce({ user: { id: owner, email, email_confirmed_at: '2025-12-01' } });
  expect((await action(start)).status).toBe(404);
  expect((await action({ ...start, revision: 0 })).status).toBe(409);
  expect(live.start).not.toHaveBeenCalled();

  const checkoutUrl = 'https://checkout.stripe.com/c/pay/cs_live_Fictional';
  const next = { ...offered, operationalOrdinaryStripeLiveSetup: { state: 'started' } };
  live.start.mockResolvedValue({ checkoutUrl, nextContext: next });
  stripeWriteReadback.mockReturnValueOnce({ data: null });
  const lost = await action(start);
  expect(lost.status).toBe(409);
  expect(await lost.text()).not.toContain(checkoutUrl);
  const opened = await action(start);
  expect(await opened.json()).toEqual({ outcome: 'card_setup_started', checkoutUrl, charge: 'disabled' });
  expect(write.mock.calls.at(-1)?.[0]).not.toHaveProperty('visit_scheduled_start');
  selectRow.mockResolvedValue({ data: { ...row(), intake_context: next } });
  live.verify.mockResolvedValue({ ...next, operationalOrdinaryStripeLiveSetup: { state: 'verified' } });
  const verify = await action({ ...start, action: 'verify_ordinary_live_card_setup' });
  expect(await verify.json()).toEqual({ outcome: 'card_setup_verified', cardSetup: { status: 'verified' }, charge: 'disabled' });
  expect(write.mock.calls.at(-1)?.[0]).not.toHaveProperty('visit_scheduled_end');
  expect(notices.send).not.toHaveBeenCalled();
});


it('reserves only after explicit no-charge acceptance and a fresh regular card check when separately enabled', async () => {
  const proposal = await (await action(proposed)).json();
  const offered = write.mock.calls.at(-1)?.[0].intake_context;
  const visit = { ...row(), intake_context: offered };
  selectRow.mockResolvedValue({ data: visit });
  vi.stubEnv('CALMER_OPERATIONAL_VISIT_REQUIRE_CARD_SETUP', 'true');
  live.enabled.mockReturnValue(true);
  write.mockClear();
  checkVisitReservation.mockClear();
  const request = accepted(proposal.suggestionId);
  expect((await action(request)).status).toBe(428);
  expect(live.canReserve).not.toHaveBeenCalled();

  vi.stubEnv('CALMER_ORDINARY_VERIFIED_CARD_RESERVATION_ENABLED', 'true');
  expect((await action({ ...request, acceptNoChargeTerms: false })).status).toBe(400);
  expect((await action(request)).status).toBe(428);
  expect(live.canReserve).not.toHaveBeenCalled();
  const linked = { ...offered, operationalOrdinaryStripeLiveSetup: { state: 'verified' } };
  selectRow.mockResolvedValue({ data: { ...visit, intake_context: linked } });
  ordinary.quota.mockResolvedValue({ allowed: true });
  live.canReserve.mockResolvedValueOnce(false);
  expect((await action(request)).status).toBe(428);
  expect(checkVisitReservation).not.toHaveBeenCalled();
  expect(write).not.toHaveBeenCalled();

  live.canReserve.mockResolvedValueOnce(true);
  expect(await (await action(request)).json()).toMatchObject({ booked: true });
  expect(live.canReserve).toHaveBeenLastCalledWith({
    visitId: reference, userId: customer, suggestionId: proposal.suggestionId, revision: 1,
  }, linked);
  const patch = write.mock.calls.at(-1)?.[0];
  expect(patch).toMatchObject({ visit_scheduled_start: expect.any(String), intake_context: { operationalBookingPaymentMode: 'no_charge' } });
  expect(patch.intake_context).not.toHaveProperty('operationalOrdinaryStripeLiveSetup');
  expect(patch.intake_context).not.toHaveProperty(ordinaryBookedLiveCardKey);
  expect(sdk.pay).not.toHaveBeenCalled();
  expect(notices.send).not.toHaveBeenCalled();
});

it('only projects safe saved regular card status for the linked customer', async () => {
  const proposal = await (await action(proposed)).json();
  const offered = write.mock.calls.at(-1)?.[0].intake_context;
  selectRow.mockResolvedValue({ data: { ...row(), intake_context: offered } });
  vi.stubEnv('CALMER_OPERATIONAL_VISIT_REQUIRE_CARD_SETUP', 'true');
  live.enabled.mockReturnValue(true);
  live.status.mockResolvedValue('started');
  const started = await (await GET(new Request(url), params)).json();
  expect(started).toMatchObject({ suggestionId: proposal.suggestionId, cardSetup: 'required',
    ordinaryLiveCardSetup: true, ordinaryLiveCardStarted: true });
  expect(started).not.toHaveProperty('ordinaryLiveReservation');
  expect(started).not.toHaveProperty('checkoutUrl');
  live.status.mockResolvedValue('verified');
  vi.stubEnv('CALMER_ORDINARY_VERIFIED_CARD_RESERVATION_ENABLED', 'true');
  expect(await (await GET(new Request(url), params)).json()).toMatchObject({
    cardSetup: 'verified', ordinaryLiveCardSetup: true, ordinaryLiveReservation: true,
  });
  expect(live.start).not.toHaveBeenCalled();
});

it('saves paid-review eligibility only with separate terms and never takes a payment', async () => {
  const proposal = await (await action(proposed)).json();
  const offered = write.mock.calls.at(-1)?.[0].intake_context;
  const linked = { ...offered, operationalOrdinaryStripeLiveSetup: { state: 'verified' } };
  selectRow.mockResolvedValue({ data: { ...row(), intake_context: linked } });
  const request = { action: 'accept_visit_total_review', revision: 1, suggestionId: proposal.suggestionId,
    termsVersion: visitMeteredRates.version, reviewTermsVersion: 'visit_total_review_v1', acceptTotalReviewTerms: true };
  for (const [key, value] of Object.entries({
    CALMER_OPERATIONAL_VISIT_REQUIRE_CARD_SETUP: 'true', CALMER_ORDINARY_VERIFIED_CARD_RESERVATION_ENABLED: 'true',
    CALMER_ORDINARY_VISIT_PAYMENT_APPROVAL_ENABLED: 'true', CALMER_OPERATIONAL_VISIT_RECEIPT_ENABLED: 'true',
    ENV_TARGET: 'cloud', VERCEL_ENV: 'production', OFFLINE_ASSEMBLY_PROOF: 'false',
  })) vi.stubEnv(key, value);
  live.enabled.mockReturnValue(true);
  live.status.mockResolvedValue('verified');
  ordinary.quota.mockResolvedValue({ allowed: true });
  live.canReserve.mockResolvedValue(true);
  write.mockClear();

  expect((await action(request)).status).toBe(404);
  vi.stubEnv('CALMER_ORDINARY_TOTAL_REVIEW_RESERVATION_ENABLED', 'true');
  expect(await (await GET(new Request(url), params)).json()).toMatchObject({ reviewTermsVersion: 'visit_total_review_v1' });
  expect((await action(accepted(proposal.suggestionId))).status).toBe(409);
  expect((await action({ ...request, acceptTotalReviewTerms: false })).status).toBe(400);
  expect(write).not.toHaveBeenCalled();
  live.proof.mockResolvedValueOnce(null);
  expect((await action(request)).status).toBe(428);
  expect(write).not.toHaveBeenCalled();
  const card = { mode: 'live', stripeAccountId: 'acct_A', stripeCustomerId: 'cus_A', paymentMethodId: 'pm_A' };
  vi.stubEnv('CALMER_ORDINARY_STRIPE_LIVE_BOOKING_HOLD_RESERVATION_ENABLED', 'true');
  live.proof.mockResolvedValueOnce(card);
  const unheld = await action(request);
  expect(unheld.status).toBe(428);
  expect(await unheld.json()).toMatchObject({ code: 'booking_hold_unverified' });
  expect(write).not.toHaveBeenCalled();
  vi.stubEnv('CALMER_ORDINARY_STRIPE_LIVE_BOOKING_HOLD_RESERVATION_ENABLED', 'false');
  selectRow.mockResolvedValueOnce({ data: { ...row(), intake_context: { ...linked, operationalOrdinaryLiveHoldDispatch: {} } } });
  expect((await action(request)).status).toBe(428);
  expect(write).not.toHaveBeenCalled();
  vi.stubEnv('CALMER_ORDINARY_STRIPE_LIVE_BOOKING_HOLD_RESERVATION_ENABLED', 'true');
  const now = Date.now();
  const currentBooking = { visitId: reference, userId: customer, proposalId: proposal.suggestionId,
    quoteRevision: 1, startsAtMs: Date.parse(offered.operationalBookingOffer.offer.startsAt), card };
  const consent = createOrdinaryBookingHoldConsent(currentBooking, now - 2000);
  const claim = planOrdinaryVisitBookingHold({ currentBooking, savedConsent: consent, savedAttempt: undefined,
    providerHold: undefined, now: now - 1000, bookingState: 'pending' });
  if (!consent || claim.outcome !== 'claim_authorization') throw new Error('Hold rehearsal setup failed');
  const binding = { bindingDigest: claim.next.bindingDigest, generation: 1 };
  const evidence = { ...binding, intentId: 'pi_FictionalHold', card, readAtMs: now, status: 'requires_capture',
    captureMethod: 'manual', amountCents: 5000, currency: 'usd', amountCapturable: 5000, amountReceived: 0,
    captureBeforeMs: now + 60_000, cancellationReason: null, canceledAtMs: null };
  const heldContext = { ...linked, operationalOrdinaryLiveHoldConsent: consent,
    operationalOrdinaryLiveHoldAttempt: { ...claim.next, intentId: evidence.intentId, captureBeforeMs: evidence.captureBeforeMs },
    operationalOrdinaryLiveHoldDispatch: binding };
  selectRow.mockResolvedValueOnce({ data: { ...row(), intake_context: heldContext } });
  liveHold.read.mockResolvedValueOnce({ ...evidence, captureBeforeMs: now });
  live.proof.mockResolvedValueOnce(card);
  expect((await action(request)).status).toBe(428);
  expect(write).not.toHaveBeenCalled();
  selectRow.mockResolvedValueOnce({ data: { ...row(), intake_context: heldContext } });
  liveHold.read.mockResolvedValueOnce(evidence);
  live.proof.mockResolvedValueOnce(card);
  const heldResult = await action(request);
  expect(heldResult.status).toBe(200);
  expect(await heldResult.json()).toMatchObject({ booked: true, charge: 'disabled' });
  expect(write.mock.calls.at(-1)?.[0].intake_context.operationalOrdinaryLiveHoldDispatch).toEqual(binding);
  expect(equalities).toHaveBeenCalledWith('intake_context', JSON.stringify(heldContext));
  vi.stubEnv('CALMER_ORDINARY_STRIPE_LIVE_BOOKING_HOLD_RESERVATION_ENABLED', 'false');
  live.proof.mockResolvedValueOnce(card);
  const result = await action(request);
  const body = await result.json();
  expect(body).toMatchObject({ booked: true, charge: 'disabled' });
  expect(JSON.stringify(body)).not.toContain('pm_A');
  expect(live.proof).toHaveBeenLastCalledWith({ visitId: reference, userId: customer, suggestionId: proposal.suggestionId, revision: 1 }, linked);
  const saved = write.mock.calls.at(-1)?.[0].intake_context;
  expect(saved).toMatchObject({ operationalBookingPaymentMode: 'customer_approved_checkout',
    operationalVisitTotalReviewTerms: { version: 'visit_total_review_v1', visitId: reference, userId: customer, bookingId: proposal.suggestionId,
      agreementId: saved.meteredBillingConsentHistory[0].agreementId, acceptedAt: saved.meteredBillingConsentHistory[0].consentedAt },
  });
  const terms = saved.operationalVisitTotalReviewTerms;
  expect(readOrdinaryBookedLiveCard(saved, terms)).toEqual(card);
  expect(readOrdinaryBookedLiveCard(saved, { ...terms, approvalRevision: 2 })).toBeNull();
  const wrongTermsOnRecord = { ...saved, [ordinaryBookedLiveCardKey]: { ...saved[ordinaryBookedLiveCardKey], terms: { ...terms, approvalRevision: 2 } } };
  expect(readOrdinaryBookedLiveCard(wrongTermsOnRecord, terms)).toBeNull();
  const testRecord = { ...saved, [ordinaryBookedLiveCardKey]: { ...saved[ordinaryBookedLiveCardKey], card: { ...card, mode: 'test' } } };
  expect(readOrdinaryBookedLiveCard(testRecord, terms)).toBeNull();
  expect(saved).not.toHaveProperty('operationalOrdinaryStripeLiveSetup');
  expect(saved).not.toHaveProperty('operationalOrdinaryVisitPaymentApproval');
  const { visit_scheduled_start, visit_scheduled_end } = write.mock.calls.at(-1)?.[0];
  const booked = { id: reference, user_id: customer, email, visit_scheduled_start, visit_scheduled_end, visit_change_request: null,
    updated_at: new Date().toISOString(), intake_context: saved };
  const start = Date.parse(visit_scheduled_start);
  const steps = ['depart', 'arrive', 'with_customer', 'checkout'] as const;
  for (const [index, step] of steps.entries()) {
    const clock = planOperationalVisitClock(booked, { revision: 2 + index, step,
      ...(step === 'checkout' ? { confirmCheckout: true as const } : {}) }, owner, start + index * 60_000);
    expect(clock).not.toBeNull();
    booked.intake_context = clock!.next;
  }
  expect(ordinaryVisitPaymentReview(booked, owner, start + 4 * 60_000)?.view).toMatchObject({
    totalCents: 300, approval: 'required', charge: 'disabled',
  });
  booked.intake_context = { ...booked.intake_context, operationalVisitTotalReviewTerms: undefined };
  expect(ordinaryVisitPaymentReview(booked, owner, start + 4 * 60_000)).toBeNull();
  expect(sdk.pay).not.toHaveBeenCalled();
});

it('records live-shaped hold consent and exactly one dispatch before accepting a separately verified reservation', async () => {
  const proposal = await (await action(proposed)).json();
  const offered = write.mock.calls.at(-1)?.[0].intake_context;
  const linked = { ...offered, operationalOrdinaryStripeLiveSetup: { state: 'verified' } };
  for (const key of ['CALMER_OPERATIONAL_VISIT_REQUIRE_CARD_SETUP', 'CALMER_ORDINARY_VERIFIED_CARD_RESERVATION_ENABLED',
    'CALMER_ORDINARY_VISIT_PAYMENT_APPROVAL_ENABLED', 'CALMER_OPERATIONAL_VISIT_RECEIPT_ENABLED',
    'CALMER_ORDINARY_TOTAL_REVIEW_RESERVATION_ENABLED']) vi.stubEnv(key, 'true');
  vi.stubEnv('ENV_TARGET', 'cloud');
  vi.stubEnv('VERCEL_ENV', 'production');
  vi.stubEnv('OFFLINE_ASSEMBLY_PROOF', 'false');
  live.enabled.mockReturnValue(true);
  liveHold.available.mockReturnValue(true);
  const card = { mode: 'live', stripeAccountId: 'acct_A', stripeCustomerId: 'cus_A', paymentMethodId: 'pm_A' };
  live.proof.mockResolvedValue(card);
  ordinary.quota.mockResolvedValue({ allowed: true });
  const request = { action: 'authorize_ordinary_live_booking_hold', revision: 1, suggestionId: proposal.suggestionId,
    holdConsent: { amountCents: 5000, policyVersion: 'visit_booking_hold_v1', renewAfterExpiry: true } };
  write.mockClear();
  selectRow.mockImplementation(async () => ({ data: { ...row(), intake_context: write.mock.calls.at(-1)?.[0]?.intake_context ?? linked } }));
  expect((await action(request)).status).toBe(404);
  vi.stubEnv('CALMER_ORDINARY_STRIPE_LIVE_BOOKING_HOLD_RESERVATION_ENABLED', 'true');
  expect((await action({ ...request, holdConsent: { ...request.holdConsent, amountCents: 5001 } })).status).toBe(400);
  expect(write).not.toHaveBeenCalled();
  const now = Date.now();
  const providerHold = { intentId: 'pi_Mocked', card, readAtMs: now, status: 'requires_capture', captureMethod: 'manual',
    amountCents: 5000, currency: 'usd', amountCapturable: 5000, amountReceived: 0, captureBeforeMs: now + 60_000,
    cancellationReason: null, canceledAtMs: null };
  liveHold.start.mockImplementationOnce(async (_input, dispatch) => {
    expect(write).toHaveBeenCalledTimes(1);
    const binding = { bindingDigest: _input.savedAttempt.bindingDigest, generation: 1 };
    expect(await dispatch(binding)).toEqual(binding);
    expect(write).toHaveBeenCalledTimes(2);
    const held = { ...providerHold, ...binding };
    liveHold.read.mockResolvedValue(held);
    return held;
  });
  // The SDK is mocked; this creates only private row state, not a real hold.
  const held = await action(request);
  expect(held.status).toBe(200);
  expect(await held.json()).toMatchObject({ outcome: 'live_hold_verified', reserved: false });
  expect(write).toHaveBeenCalledTimes(3);
  expect(write.mock.calls.every(([patch]) => !('visit_scheduled_start' in patch))).toBe(true);
  const again = await action(request);
  expect(again.status).toBe(200);
  expect(liveHold.start).toHaveBeenCalledTimes(1);
  expect(write).toHaveBeenCalledTimes(3);
  const booked = await action({ action: 'accept_visit_total_review', revision: 1, suggestionId: proposal.suggestionId,
    termsVersion: visitMeteredRates.version, reviewTermsVersion: 'visit_total_review_v1', acceptTotalReviewTerms: true });
  expect(booked.status).toBe(200);
  expect(await booked.json()).toMatchObject({ booked: true, charge: 'disabled' });
  const bookedRow = write.mock.calls.at(-1)?.[0];
  expect(bookedRow).toHaveProperty('visit_scheduled_start');
  selectRow.mockImplementation(async () => ({ data: { ...row(),
    visit_scheduled_start: bookedRow.visit_scheduled_start, visit_scheduled_end: bookedRow.visit_scheduled_end,
    intake_context: write.mock.calls.at(-1)?.[0]?.intake_context ?? bookedRow.intake_context,
    updated_at: write.mock.calls.at(-1)?.[0]?.updated_at,
  } }));
  const bookedRequest = { action: 'ordinary_booked_hold', revision: 2, operation: 'check' };
  expect((await action(bookedRequest)).status).toBe(404);
  vi.stubEnv('CALMER_ORDINARY_STRIPE_LIVE_BOOKING_HOLD_RENEWAL_ENABLED', 'true');
  vi.setSystemTime(now + 120_000);
  liveHold.read.mockResolvedValue({ ...providerHold,
    bindingDigest: bookedRow.intake_context.operationalOrdinaryLiveHoldAttempt.bindingDigest, generation: 1,
    status: 'canceled', canceledAtMs: Date.now() - 1000, cancellationReason: 'automatic',
    readAtMs: Date.now(), amountCapturable: 0, captureBeforeMs: null,
  });
  expect(await (await action(bookedRequest)).json()).toMatchObject({ outcome: 'hold_expired', reservationUnchanged: true });
  expect(liveHold.start).toHaveBeenCalledTimes(1);
  liveHold.start.mockImplementationOnce(async (input, dispatch, prior) => {
    expect(prior.savedAttempt.intentId).toBe('pi_Mocked');
    const binding = { bindingDigest: input.savedAttempt.bindingDigest, generation: 2 };
    expect(await dispatch(binding)).toEqual(binding);
    return { ...providerHold, ...binding, intentId: 'pi_Renewal', status: 'requires_action',
      readAtMs: Date.now(), captureBeforeMs: null, amountCapturable: 0 };
  });
  const renewed = await action({ ...bookedRequest, operation: 'renew' });
  expect(renewed.status).toBe(200);
  expect(await renewed.json()).toMatchObject({ outcome: 'hold_bank_verification_required', generation: 2, reservationUnchanged: true });
  const bank = { outcome: 'verify_live_hold_with_bank', revision: 2, amountCents: 5000, account: 'acct_Fictional',
    publishableKey: 'pk_live_Fictional', clientSecret: 'pi_Renewal_secret_Fictional' };
  liveHold.handoff.mockResolvedValueOnce(bank);
  expect(await (await action({ ...bookedRequest, operation: 'verify_with_bank' })).json()).toEqual(bank);
  liveHold.read.mockResolvedValue({ ...providerHold,
    bindingDigest: bookedRow.intake_context.operationalOrdinaryLiveHoldAttempt.bindingDigest, generation: 2,
    intentId: 'pi_Renewal', captureBeforeMs: Date.now() + 120_000, readAtMs: Date.now(),
  });
  expect(await (await action(bookedRequest)).json()).toMatchObject({ outcome: 'hold_active', generation: 2, reservationUnchanged: true });
  expect(liveHold.start).toHaveBeenCalledTimes(2);
  expect(write.mock.calls.slice(4).every(([patch]) => !('visit_scheduled_start' in patch))).toBe(true);
});
