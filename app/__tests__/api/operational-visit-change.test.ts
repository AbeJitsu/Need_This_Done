import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { operationalReschedulePreferenceKey } from '@/lib/operational-visit-change';
import { visitMeteredRates } from '@/lib/visit-pricing';
import { initialVisitWorkflow } from '@/lib/visit-workflow';
import { operationalBookingAgreement, planOperationalProposal, readOperationalBookingContext } from '@/lib/operational-visit-booking';

import { ordinaryBookedLiveCardKey } from '@/lib/ordinary-booked-live-card';
import { ordinaryLiveBookingHoldAttemptKey, ordinaryLiveBookingHoldConsentKey, ordinaryLiveBookingHoldDispatchKey,
  ordinaryLiveCancelHoldReleaseKey } from '@/lib/ordinary-live-booking-hold-gate';
import { createOrdinaryBookingHoldConsent, planOrdinaryVisitBookingHold } from '@/lib/ordinary-visit-booking-hold';
import { customerApprovedCheckoutMode, visitTotalReviewTermsKey, visitTotalReviewTermsVersion } from '@/lib/visit-payment-review';

const mocks = vi.hoisted(() => ({ verifyAdmin: vi.fn(), verifyAuth: vi.fn(), from: vi.fn(), check: vi.fn(), write: vi.fn(), cas: vi.fn() }));
const holds = vi.hoisted(() => ({ enabled: vi.fn(), read: vi.fn(), cancel: vi.fn(), start: vi.fn() }));
vi.mock('@/lib/ordinary-stripe-live-booking-hold', async original => ({
  ...await original<typeof import('@/lib/ordinary-stripe-live-booking-hold')>(),
  ordinaryLiveBookingHoldReleaseEnabled: holds.enabled, readOrdinaryStripeLiveBookingHold: holds.read,
  cancelExactOrdinaryStripeLiveBookingHold: holds.cancel, startOrdinaryStripeLiveBookingHold: holds.start,
}));
const notices = vi.hoisted(() => ({ settings: vi.fn(), send: vi.fn(), after: vi.fn() }));
vi.mock('next/server', async original => ({ ...await original<typeof import('next/server')>(), after: notices.after }));
vi.mock('@/lib/operational-clock-notice-simulation', () => ({
  localOperationalChangeNoticeSettings: notices.settings, simulateSavedOperationalChangeNotice: notices.send,
}));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/api-auth', () => ({ verifyAdmin: mocks.verifyAdmin, verifyAuth: mocks.verifyAuth }));
vi.mock('@/lib/supabase', () => ({ getSupabaseAdmin: () => ({ from: mocks.from }) }));
vi.mock('@/lib/visit-reservation-check', () => ({ checkVisitReservation: mocks.check }));
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: async () => ({ allowed: true }) }));
vi.mock('@/lib/operational-visit-access', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/operational-visit-access')>(),
  operationalVisitAccessSettings: () => ({ ownerId: owner, origin }),
}));

import { GET, POST } from '@/app/api/visit-requests/operational/change/[reference]/route';

const owner = '10000000-0000-4000-8000-000000000001';
const customer = '10000000-0000-4000-8000-000000000002';
const reference = '10000000-0000-4000-8000-000000000003';
const original = '10000000-0000-4000-8000-000000000004';
const agreementId = '10000000-0000-4000-8000-000000000005';
const origin = 'https://needthisdone.com';
const url = `${origin}/api/visit-requests/operational/change/${reference}`;
const email = 'customer@example.com';
const now = '2026-01-01T00:00:00.000Z';
const params = { params: Promise.resolve({ reference }) };
const post = (body: object, requestOrigin = origin) => POST(new Request(url, { method: 'POST',
  headers: { origin: requestOrigin, 'content-type': 'application/json' }, body: JSON.stringify(body) }), params);
const get = () => GET(new Request(url), params);
const proposalInput = { action: 'propose' as const, revision: 0, date: '2026-01-08', time: '12:30',
  quotedTravelMinutes: 15, caps: { travel: 20, work: 75 } };
const base = { kind: 'visit_request', requestMode: 'operational_visit_v1', goals: 'Tidy the kitchen.',
  estimatedMinutes: 50, workflow: initialVisitWorkflow(now) };

function fixture() {
  const offer = planOperationalProposal(readOperationalBookingContext(base)!, proposalInput, original, owner, Date.parse(now))!;
  return { id: reference, user_id: customer, email, updated_at: now,
    visit_scheduled_start: offer.suggestion.start, visit_scheduled_end: offer.suggestion.end,
    visit_change_request: null as unknown, intake_context: { ...base,
      workflow: { ...offer.workflow, state: 'accepted' as const, revision: 2 },
      timeSuggestion: { ...offer.suggestion, reply: 'works' }, customerBookedSuggestionId: original,
      billingApprovalRevision: offer.offer.approvalRevision, meteredBillingOffer: offer.offer,
      meteredBillingConsentHistory: [operationalBookingAgreement(offer.offer, agreementId, customer, Date.parse(now))],
      operationalBookingPaymentMode: 'no_charge', unrelated: { preserve: true },
    } };
}

let row: ReturnType<typeof fixture>;
let conflict = false;
beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(new Date(now));
  for (const [key, value] of Object.entries({ CALMER_OPERATIONAL_VISIT_CHANGE_ENABLED: 'true', SKIP_EMAILS: 'true',
    TRANSACTIONAL_RESEND_PROVIDER: 'disabled', STRIPE_INVOICE_PROVIDER: 'disabled' })) vi.stubEnv(key, value);
  row = fixture();
  conflict = false;
  mocks.verifyAdmin.mockResolvedValue({ user: { id: owner } });
  mocks.verifyAuth.mockResolvedValue({ user: { id: customer, email, email_confirmed_at: now } });
  mocks.check.mockResolvedValue({ ok: true, routeCheck: null });
  mocks.from.mockImplementation(() => {
    let patch: Partial<typeof row> | undefined;
    const query = { select: () => query, eq: (key: string, value: unknown) => { if (patch) mocks.cas(key, value); return query; },
      gt: () => query, is: () => query, update: (value: Partial<typeof row>) => { patch = value; mocks.write(value); return query; },
      maybeSingle: async () => {
        if (patch && conflict) return { data: null };
        if (patch) row = { ...row, ...patch };
        return { data: row };
      } };
    return query;
  });
});
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

const requestChange = (kind: string) => post({ action: 'request', revision: 2, kind });
const suggest = (changeId: string) => post({ ...proposalInput, action: 'suggest', revision: 3, date: '2026-01-09', changeId });
const replace = (changeId: string, suggestionId: string) => post({ action: 'replace', revision: 4, changeId,
  suggestionId, termsVersion: visitMeteredRates.version, acceptNoChargeTerms: true });
const pending = () => row.visit_change_request as { id: string };

function paidHold() {
  const { meteredBillingOffer: offer, meteredBillingConsentHistory: [agreement] } = row.intake_context;
  if (!agreement) throw Error('invalid checkout agreement');
  const card = { mode: 'live', stripeAccountId: 'acct_Example', stripeCustomerId: 'cus_Example', paymentMethodId: 'pm_Example' };
  const terms = { version: visitTotalReviewTermsVersion, visitId: reference, userId: customer, bookingId: original,
    agreementId, approvalRevision: offer.approvalRevision, rateVersion: offer.rates.version, acceptedAt: agreement.consentedAt };
  const currentBooking = { visitId: reference, userId: customer, proposalId: original, quoteRevision: offer.approvalRevision,
    startsAtMs: Date.parse(row.visit_scheduled_start), card };
  const consent = createOrdinaryBookingHoldConsent(currentBooking, Date.now() - 60_000);
  const plan = planOrdinaryVisitBookingHold({ currentBooking, savedConsent: consent, savedAttempt: undefined,
    providerHold: undefined, now: Date.now() - 30_000, bookingState: 'pending' });
  if (!consent || plan.outcome !== 'claim_authorization') throw Error('invalid live hold fixture');
  const intentId = 'pi_Example';
  const captureBeforeMs = Date.now() + 600_000;
  const dispatch = { bindingDigest: plan.next.bindingDigest, generation: 1 };
  Object.assign(row.intake_context, {
    operationalBookingPaymentMode: customerApprovedCheckoutMode, operationalBookingOffer: null,
    [visitTotalReviewTermsKey]: terms, [ordinaryBookedLiveCardKey]: { kind: 'ordinary_booked_live_card_v1', terms, card },
    [ordinaryLiveBookingHoldConsentKey]: consent,
    [ordinaryLiveBookingHoldAttemptKey]: { ...plan.next, intentId, captureBeforeMs },
    [ordinaryLiveBookingHoldDispatchKey]: dispatch,
  });
  holds.enabled.mockReturnValue(true);
  return {
    ...dispatch, card, intentId, readAtMs: Date.now(), captureMethod: 'manual', amountCents: 5000, currency: 'usd',
    status: 'requires_capture', captureBeforeMs, amountCapturable: 5000, amountReceived: 0,
    canceledAtMs: null, cancellationReason: null,
  };
}

describe('ordinary appointment changes', () => {
  it('is dark, requires exact origin and will not write for an unverified account', async () => {
    vi.stubEnv('CALMER_OPERATIONAL_VISIT_CHANGE_ENABLED', '');
    expect((await requestChange('cancel')).status).toBe(404);
    vi.stubEnv('CALMER_OPERATIONAL_VISIT_CHANGE_ENABLED', 'true');
    expect((await post({ action: 'request', kind: 'cancel', revision: 2 }, 'https://elsewhere.example')).status).toBe(404);
    expect(mocks.verifyAuth).not.toHaveBeenCalled();
    mocks.verifyAuth.mockResolvedValue({ user: { id: customer, email } });
    expect((await requestChange('cancel')).status).toBe(404);
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it('keeps a paid appointment reserved until exact zero-collection release proof is saved and read independently', async () => {
    const held = paidHold();
    const { visit_scheduled_start: originalStart, visit_scheduled_end: originalEnd } = row;
    expect(await (await get()).json()).toMatchObject({ cancelOnly: true, pending: null, replacement: null, startsAt: originalStart });
    expect((await requestChange('reschedule')).status).toBe(404);
    expect(mocks.write).not.toHaveBeenCalled();
    expect(mocks.check).not.toHaveBeenCalled();
    expect(holds.read).not.toHaveBeenCalled();
    expect((await requestChange('cancel')).status).toBe(200);
    const { id: changeId } = pending();
    const cancel = () => post({ action: 'cancel', revision: 3, changeId });

    holds.read.mockResolvedValue(held);
    holds.cancel.mockImplementationOnce(async (_binding, claim) => {
      expect(await claim()).toBe(true);
      expect(row.visit_scheduled_start).toBe(originalStart);
      expect(row.visit_scheduled_end).toBe(originalEnd);
      return null; // The first provider reply is lost after dispatch; not proof of release.
    });
    expect(await (await cancel()).json()).toMatchObject({ code: 'booking_hold_needs_review' });
    expect(row.intake_context).toHaveProperty(ordinaryLiveCancelHoldReleaseKey + '.verified', null);
    expect(row.visit_scheduled_start).toBe(originalStart);
    expect(row.visit_scheduled_end).toBe(originalEnd);
    expect(row.visit_change_request).toMatchObject({ id: changeId, kind: 'cancel' });
    const released = { ...held, status: 'canceled', canceledAtMs: Date.now(), cancellationReason: 'requested_by_customer',
      captureBeforeMs: null, amountCapturable: 0 };
    holds.read.mockResolvedValue({ ...released, amountReceived: 1 });
    expect(await (await cancel()).json()).toMatchObject({ code: 'booking_hold_needs_review' });
    expect(row.visit_scheduled_start).toBe(originalStart);
    expect(mocks.write).toHaveBeenCalledTimes(2); // Request and initial release dispatch only.

    holds.read.mockResolvedValue(released);
    expect(await (await cancel()).json()).toMatchObject({ outcome: 'canceled', revision: 4, charge: 'disabled' });
    expect(holds.cancel).toHaveBeenCalledOnce(); // The recovery read must not dispatch again.
    expect(mocks.write.mock.calls[2][0]).not.toHaveProperty('visit_scheduled_start');
    expect(mocks.write.mock.calls[2][0].intake_context).toHaveProperty(ordinaryLiveCancelHoldReleaseKey + '.verified',
      { canceledAtMs: Date.now(), readAtMs: Date.now() });
    expect(mocks.write.mock.calls[3][0]).toMatchObject({ visit_scheduled_start: null, visit_scheduled_end: null });
    expect(row.visit_change_request).toBeNull();
    expect(row.intake_context).toMatchObject({ workflow: { state: 'canceled' },
      protectedNoticeIntents: [{ event: 'canceled', revision: 4, delivery: 'disabled' }] });
  });

  it('only releases the original on explicit matched customer consent to the replacement, independent of email settings', async () => {
    vi.stubEnv('SKIP_EMAILS', 'false');
    vi.stubEnv('TRANSACTIONAL_RESEND_PROVIDER', 'live');
    const start = row.visit_scheduled_start;
    expect((await requestChange('reschedule')).status).toBe(200);
    const { id } = pending();
    expect((await suggest(id)).status).toBe(200);
    expect(row.visit_scheduled_start).toBe(start);
    expect(mocks.write.mock.calls[1][0]).not.toHaveProperty('visit_scheduled_start');
    const snapshot = await (await get()).json();
    expect(snapshot).toMatchObject({ startsAt: start, revision: 4, pending: { id }, charge: 'disabled' });
    expect(snapshot).not.toHaveProperty('email');
    expect((await replace(id, original)).status).toBe(409);
    expect((await replace(id, snapshot.replacement.id)).status).toBe(200);
    expect(row.visit_scheduled_start).toBe(snapshot.replacement.startsAt);
    expect(row.visit_change_request).toBeNull();
    expect(row.intake_context).toMatchObject({ customerBookedSuggestionId: snapshot.replacement.id,
      workflow: { state: 'accepted', revision: 5 }, operationalBookingPaymentMode: 'no_charge', unrelated: { preserve: true },
      protectedNoticeIntents: [{ event: 'replacement_offered', delivery: 'disabled' }, { event: 'rescheduled', delivery: 'disabled' }] });
    expect(row.intake_context.meteredBillingConsentHistory).toHaveLength(2);
    expect(mocks.cas).toHaveBeenCalledWith('visit_scheduled_start', start);
  });

  it('saves and reloads a reschedule preference without releasing or checking the current slot', async () => {
    const start = row.visit_scheduled_start;
    const end = row.visit_scheduled_end;
    const preferred = { date: '2026-01-09', time: '12:45' };
    const result = await post({ action: 'request', revision: 2, kind: 'reschedule', preferred });
    expect(result.status).toBe(200);
    expect(await result.json()).toEqual({ outcome: 'requested', revision: 3, charge: 'disabled' });
    const { id } = pending();
    expect(row.visit_change_request).toEqual({ id, kind: 'reschedule', requestedAt: now });
    expect(row.intake_context).toHaveProperty(operationalReschedulePreferenceKey, { changeId: id, ...preferred });
    expect(row.intake_context).not.toHaveProperty('protectedNoticeIntents');
    expect(row.visit_scheduled_start).toBe(start);
    expect(row.visit_scheduled_end).toBe(end);
    expect(mocks.check).not.toHaveBeenCalled();
    expect(mocks.write.mock.calls[0][0]).not.toHaveProperty('visit_scheduled_start');
    expect(await (await get()).json()).toMatchObject({ startsAt: start, pending: { id, kind: 'reschedule', preferred } });

    expect((await suggest(id)).status).toBe(200);
    expect(await (await get()).json()).toMatchObject({ pending: { preferred } });
    expect((await post({ action: 'dismiss', revision: 4, changeId: id })).status).toBe(200);
    expect(row.visit_change_request).toBeNull();
    expect(row.intake_context).not.toHaveProperty(operationalReschedulePreferenceKey);
    expect(row.visit_scheduled_start).toBe(start);
  });

  it.each([
    ['cancel with a preference', 'cancel', { date: '2026-01-09', time: '12:45' }],
    ['invalid calendar date', 'reschedule', { date: '2026-02-30', time: '12:45' }],
    ['past time', 'reschedule', { date: '2025-12-30', time: '12:45' }],
    ['unchanged original time', 'reschedule', { date: proposalInput.date, time: proposalInput.time }],
    ['unexpected fields', 'reschedule', { date: '2026-01-09', time: '12:45', approved: true }],
  ])('rejects %s without writing', async (_reason, kind, preferred) => {
    expect((await post({ action: 'request', revision: 2, kind, preferred })).status).toBe(400);
    expect(mocks.write).not.toHaveBeenCalled();
    expect(mocks.check).not.toHaveBeenCalled();
    expect(row.visit_change_request).toBeNull();
  });

  it('omits an unrelated saved preference from customer readback', async () => {
    expect((await requestChange('reschedule')).status).toBe(200);
    const { id } = pending();
    Object.assign(row.intake_context, {
      [operationalReschedulePreferenceKey]: { changeId: original, date: '2026-01-09', time: '12:45' },
    });
    expect((await (await get()).json()).pending).toEqual({ id, kind: 'reschedule' });
  });

  it('requires the pinned owner and exact pending request to release a canceled reservation', async () => {
    const start = row.visit_scheduled_start;
    expect((await requestChange('cancel')).status).toBe(200);
    const { id } = pending();
    expect(row.visit_scheduled_start).toBe(start);
    const cancel = () => post({ action: 'cancel', changeId: id, revision: 3 });
    mocks.verifyAdmin.mockResolvedValue({ user: { id: customer } });
    expect((await cancel()).status).toBe(404);
    mocks.verifyAdmin.mockResolvedValue({ user: { id: owner } });
    expect((await cancel()).status).toBe(200);
    expect(row.visit_scheduled_start).toBeNull();
    expect(row.visit_scheduled_end).toBeNull();
    expect(row.visit_change_request).toBeNull();
    expect(row.intake_context.workflow.state).toBe('canceled');
  });

  it('lets only the exact owner explicitly release a pre-departure reservation without a pending change', async () => {
    const start = row.visit_scheduled_start;
    const originalContext = structuredClone(row.intake_context);
    const input = { action: 'cancel_before_departure', revision: 2, confirmCancellation: true };
    expect((await post({ ...input, confirmCancellation: false })).status).toBe(400);
    mocks.verifyAdmin.mockResolvedValueOnce({ user: { id: customer } });
    expect((await post(input)).status).toBe(404);
    conflict = true;
    expect((await post(input)).status).toBe(409);
    expect(row.visit_scheduled_start).toBe(start);
    conflict = false;
    const response = await post(input);
    expect(await response.json()).toEqual({ outcome: 'canceled', revision: 3, charge: 'disabled' });
    expect(row.visit_scheduled_start).toBeNull();
    expect(row.visit_scheduled_end).toBeNull();
    expect(row.visit_change_request).toBeNull();
    expect(row.intake_context).toMatchObject({
      workflow: { state: 'canceled', revision: 3 },
      meteredBillingConsentHistory: originalContext.meteredBillingConsentHistory,
      protectedNoticeIntents: [{ event: 'canceled', revision: 3, delivery: 'disabled' }],
    });
    expect(JSON.parse(mocks.cas.mock.calls.find(([field]) => field === 'intake_context')?.[1])).toEqual(originalContext);
    expect((await post(input)).status).not.toBe(200);
    expect(mocks.write).toHaveBeenCalledTimes(2);
    expect(notices.after).not.toHaveBeenCalled();
  });

  it('keeps a pending request, an unresolved hold, and an underway appointment unchanged', async () => {
    const input = { action: 'cancel_before_departure', revision: 2, confirmCancellation: true };
    await requestChange('reschedule');
    expect((await post({ ...input, revision: 3 })).status).toBe(409);
    expect(mocks.write).toHaveBeenCalledOnce();

    row = fixture();
    Object.assign(row.intake_context, { operationalOrdinaryStripeTestHoldAttempt: { intentId: null } });
    expect((await (await post(input)).json()).code).toBe('booking_hold_needs_review');
    row = fixture();
    Object.assign(row.intake_context, { workflow: { ...row.intake_context.workflow, startedAt: now, state: 'in_progress' } });
    expect((await post(input)).status).toBe(409);
    expect(mocks.write).toHaveBeenCalledOnce();
    expect(notices.after).not.toHaveBeenCalled();
  });

  it('uses saved fictional decisions for replacement, reschedule and cancellation emails, not requests or failed writes', async () => {
    const fakeEmail = 'customer@example.invalid';
    notices.settings.mockReturnValue({ origin, visitId: reference, ownerId: owner, userId: customer });
    mocks.verifyAuth.mockResolvedValue({ user: { id: customer, email: fakeEmail, email_confirmed_at: now } });
    row.email = fakeEmail;
    expect((await requestChange('reschedule')).status).toBe(200);
    expect(notices.after).not.toHaveBeenCalled();
    const id = pending().id;
    expect((await suggest(id)).status).toBe(200);
    const snapshot = await (await get()).json();
    conflict = true;
    expect((await replace(id, snapshot.replacement.id)).status).toBe(409);
    expect(notices.after).toHaveBeenCalledTimes(1);
    conflict = false;
    expect((await replace(id, snapshot.replacement.id)).status).toBe(200);
    expect(notices.send).not.toHaveBeenCalled();
    await notices.after.mock.calls[0][0]();
    await notices.after.mock.calls[1][0]();
    expect(notices.send.mock.calls.map(([entry]) => [entry.event, entry.revision])).toEqual([
      ['replacement_offered', 4], ['rescheduled', 5],
    ]);
    expect((await post({ action: 'request', kind: 'cancel', revision: 5 })).status).toBe(200);
    expect(notices.after).toHaveBeenCalledTimes(2);
    const canceled = await post({ action: 'cancel', changeId: pending().id, revision: 6 });
    expect(await canceled.json()).toEqual({ outcome: 'canceled', charge: 'disabled', revision: 7 });
    notices.send.mockRejectedValueOnce(new Error('Fake transport unavailable'));
    await expect(notices.after.mock.calls[2][0]()).resolves.toBeUndefined();
    expect(notices.send).toHaveBeenLastCalledWith({ event: 'canceled', revision: 7, reference, userId: customer, ownerId: owner });
    expect(row.visit_scheduled_start).toBeNull();
  });

  it('preserves the original on a stale neighbor or lost compare-and-swap', async () => {
    const start = row.visit_scheduled_start;
    await requestChange('reschedule');
    const { id } = pending();
    await suggest(id);
    const { replacement } = await (await get()).json();
    mocks.check.mockResolvedValueOnce({ ok: true, routeCheck: { neighborId: owner, start, end: row.visit_scheduled_end, driveMinutes: 15 } });
    expect((await replace(id, replacement.id)).status).toBe(409);
    conflict = true;
    expect((await replace(id, replacement.id)).status).toBe(409);
    expect(row.visit_scheduled_start).toBe(start);
    expect(pending().id).toBe(id);
  });
});

it('changes a paid slot only after explicit consent, releasing the old hold, and exact new verification', async () => {
  const oldHold = paidHold();
  const priorSlot = row.visit_scheduled_start;
  for (const key of ['CALMER_ORDINARY_PAID_RESCHEDULE_ENABLED', 'CALMER_ORDINARY_PAID_RESCHEDULE_HOLD_SWAP_ENABLED']) vi.stubEnv(key, 'true');
  expect((await requestChange('reschedule')).status).toBe(200);
  const changeId = pending().id;
  expect((await suggest(changeId)).status).toBe(200);
  const offered = (await (await get()).json()).replacement;
  const selection = { action: 'accept_paid_replacement', revision: 4, changeId, suggestionId: offered.id,
    termsVersion: visitMeteredRates.version, reviewTermsVersion: visitTotalReviewTermsVersion, acceptTotalReviewTerms: true,
    holdConsent: { amountCents: 5000, policyVersion: 'visit_booking_hold_v1', renewAfterExpiry: true } };
  expect((await post({ ...selection, operation: 'check' })).status).toBe(404);
  expect((await replace(changeId, offered.id)).status).toBe(404);
  expect(row.visit_scheduled_start).toBe(priorSlot);
  const released = { ...oldHold, amountCapturable: 0, captureBeforeMs: null,
    status: 'canceled', cancellationReason: 'requested_by_customer', canceledAtMs: Date.now() };
  holds.read.mockResolvedValue(oldHold);
  holds.cancel.mockImplementationOnce(async (_payload, claim) => {
    expect(row.visit_scheduled_start).toBe(priorSlot);
    expect(holds.start).not.toHaveBeenCalled();
    expect(await claim()).toBe(true);
    return released;
  });
  holds.start.mockImplementationOnce(async (payload, claim) => {
    expect(row.visit_scheduled_start).toBe(priorSlot);
    const dispatch = { bindingDigest: payload.savedAttempt.bindingDigest, generation: 1 };
    expect(await claim(dispatch)).toEqual(dispatch);
    const next = { ...oldHold, ...dispatch, intentId: 'pi_Replacement', readAtMs: Date.now() };
    holds.read.mockResolvedValue(next);
    return next;
  });
  const authorized = await post({ ...selection, operation: 'continue' });
  expect(authorized.status).toBe(200);
  expect(await authorized.json()).toEqual({ outcome: 'ready_to_reserve', revision: 4, reservationUnchanged: true });
  expect(row.visit_scheduled_start).toBe(priorSlot);
  mocks.check.mockResolvedValueOnce({ ok: false, status: 409 });
  expect((await post({ ...selection, operation: 'reserve' })).status).toBe(409);
  expect(row.visit_scheduled_start).toBe(priorSlot);
  const moved = await post({ ...selection, operation: 'reserve' });
  expect(await moved.json()).toEqual({ outcome: 'rescheduled', revision: 5, charge: 'disabled' });
  expect(row.visit_scheduled_start).toBe(offered.startsAt);
  expect(row.visit_change_request).toBeNull();
  expect(row.intake_context).toMatchObject({
    customerBookedSuggestionId: offered.id, [ordinaryLiveBookingHoldAttemptKey]: { intentId: 'pi_Replacement' },
    protectedNoticeIntents: expect.arrayContaining([expect.objectContaining({ event: 'rescheduled', revision: 5, delivery: 'disabled' })]),
  });
  expect(holds.cancel).toHaveBeenCalledTimes(1);
  expect(holds.start).toHaveBeenCalledTimes(1);
});
