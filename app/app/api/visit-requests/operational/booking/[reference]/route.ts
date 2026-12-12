import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { after, NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyAdmin, verifyAuth } from '@/lib/api-auth';
import { withTimeout, TIMEOUT_LIMITS } from '@/lib/api-timeout';
import { operationalVisitMode, verifiedOperationalVisitEmail } from '@/lib/operational-visit-access';
import { advanceOrdinaryLiveBookedHoldRenewal, ordinaryLiveBookedHoldRenewalEnabled } from '@/lib/ordinary-live-booking-hold-renewal';
import { receiptRow, type ReceiptRow } from '@/lib/operational-visit-receipt';
import { workflowSchema } from '@/lib/visit-workflow';
import { operationalBookingAgreement, operationalBookingInput, operationalVisitBookingSettings, planOperationalProposal, readOperationalBookingContext,
  readOperationalProposal, sameOperationalBookingRoute } from '@/lib/operational-visit-booking';
import { bookingCardSetupRequired, createFictionalPreBookingWitness, hasOfflinePreBookingCard, localPreBookingCardSettings, offlinePreBookingCardAllowed } from '@/lib/operational-booking-card-gate';
import {
  associateOperationalBookedStripeTestCard, hostedStripeTestPreBookingCardSettings, localStripeTestPreBookingCardSettings, operationalBookedStripeTestCardKey, readOperationalPreBookingStripeTest, readSavedOperationalPreBookingStripeTest,
  stagedOperationalPreBookingStripeTest, startOperationalPreBookingStripeTest, verifiedOperationalPreBookingStripeTest,
} from '@/lib/operational-pre-booking-stripe-test';
import { ordinaryStripeTestCardSetupAvailable, ordinaryStripeTestCardSetupSettings, startOrdinaryStripeTestCardSetup,
  verifyOrdinaryStripeTestCardSetup, ordinaryStripeTestCardProofForHold } from '@/lib/ordinary-stripe-test-card-setup';
import { ordinaryLiveCardSetupEnabled, ordinaryLiveCardReadyForReservation, ordinaryLiveCardProofForReservation,
  ordinaryLiveCardQuoteStatus, stageOrdinaryLiveCardSetup, stageVerifiedOrdinaryLiveCardSetup } from '@/lib/ordinary-stripe-live-card-adapter';
import { bindOrdinaryBookedLiveCard, ordinaryBookedLiveCardKey } from '@/lib/ordinary-booked-live-card';
import { hasUnresolvedOrdinaryLiveBookingHold, ordinaryLiveBookingHoldAttemptKey, ordinaryLiveBookingHoldConsentKey,
  ordinaryLiveBookingHoldDispatchKey, ordinaryLivePendingHoldReleaseKey, readOrdinaryLiveBookingHoldForReservation } from '@/lib/ordinary-live-booking-hold-gate';
import { ordinaryLiveBookingHoldAvailable, ordinaryLiveBookingHoldReleaseEnabled, readOrdinaryLiveBookingHoldIssuer, readOrdinaryStripeLiveBookingHold,
  recoverOrdinaryStripeLiveBookingHold, startOrdinaryStripeLiveBookingHold } from '@/lib/ordinary-stripe-live-booking-hold';
import { planOrdinaryPendingHoldDeclineContext, releaseOrdinaryPendingBookingHoldForDecline } from '@/lib/ordinary-live-pending-hold-release';
import { ordinaryLiveSetupKey } from '@/lib/ordinary-stripe-live-card-record';
import { checkRateLimit } from '@/lib/rate-limit';
import { operationalTestCheckoutLoopbackOrigin } from '@/lib/operational-test-card-browser-settings';
import { localOperationalBookingNoticeSettings, simulateSavedOperationalBookingNotice } from '@/lib/operational-clock-notice-simulation';
import { protectedVisitNoticeAtRevision, protectedVisitNoticePatch } from '@/lib/protected-visit-notice-intents';
import { readBoundedVisitJson } from '@/lib/read-small-visit-json';
import { getSupabaseAdmin } from '@/lib/supabase';
import { matchesVisitRequestPilotOrigin } from '@/lib/visit-request-pilot';
import { buildVisitWindow, MIN_VISIT_RESERVATION_MINUTES } from '@/lib/visit-scheduling';
import { verifiedVisitTrackingEmail } from '@/lib/visit-tracking';
import { ordinaryVisitPaymentApprovalSettings } from '@/lib/ordinary-visit-payment-approval';
import { customerApprovedCheckoutMode, savedVisitTotalReviewTerms, visitTotalReviewTermsKey, visitTotalReviewTermsVersion } from '@/lib/visit-payment-review';
import { createOrdinaryBookingHoldConsent, planOrdinaryVisitBookingHold, readExactOrdinaryBookingHoldClaim,
  readOrdinaryBookingHoldConsent, ordinaryBookingHoldConsentKey as holdConsentKey,
  ordinaryBookingHoldAttemptKey as holdAttemptKey } from '@/lib/ordinary-visit-booking-hold';
import { ordinaryStripeTestBookingHoldEnabled, readOrdinaryStripeTestBookingHold, recoverOrdinaryStripeTestBookingHold,
  readOrdinaryStripeTestBookingHoldIssuerHandoff, startOrdinaryStripeTestBookingHold } from '@/lib/ordinary-stripe-test-booking-hold';
import { visitBookingHoldPolicy } from '@/lib/visit-pricing';
import { checkVisitReservation } from '@/lib/visit-reservation-check';
import { localBookingHoldCheckoutRehearsalSettings, planFictionalBookingHold } from '@/lib/operational-booking-hold-checkout-rehearsal';

export const dynamic = 'force-dynamic';
const respond = (body: object, status = 200) => NextResponse.json(body, { status, headers: {
  'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow',
} });
const unavailable = () => respond({ error: 'Visit booking unavailable.' }, 404);
const conflict = () => respond({ error: 'This visit or its availability changed. Refresh before continuing.' }, 409);
const cardSetupUnavailable = () => respond({
  error: 'Secure card setup is unavailable. This time was not reserved.',
  code: 'card_setup_unavailable',
}, 428);
const ordinaryCardSetupUnavailable = (protectedTest: boolean) =>
  bookingCardSetupRequired() && !protectedTest && !offlinePreBookingCardAllowed();
const ordinaryVerifiedCardReservationEnabled = (origin: string) =>
  process.env.CALMER_ORDINARY_VERIFIED_CARD_RESERVATION_ENABLED === 'true' && ordinaryLiveCardSetupEnabled(origin);
function ordinaryTotalReviewReservationEnabled(origin: string) {
  return process.env.CALMER_ORDINARY_TOTAL_REVIEW_RESERVATION_ENABLED === 'true'
    && process.env.CALMER_OPERATIONAL_VISIT_RECEIPT_ENABLED === 'true'
    && ordinaryVisitPaymentApprovalSettings()?.origin === origin
    && ordinaryVerifiedCardReservationEnabled(origin);
}
const ordinaryLiveHoldReservationEnabled = () => process.env.CALMER_ORDINARY_STRIPE_LIVE_BOOKING_HOLD_RESERVATION_ENABLED === 'true';
const liveHoldRequired = () => respond({ error: 'The booking card hold could not be verified. This time was not reserved.',
  code: 'booking_hold_unverified' }, 428);
const failed = () => respond({ error: 'Could not verify visit booking.' }, 503);
type Params = { params: Promise<{ reference: string }> };

const ordinaryAcceptanceKey = 'operationalOrdinaryTestAcceptance';
const ordinaryAcceptanceRecord = z.object({
  suggestionId: z.uuid(), revision: z.number().int().positive(), acceptedAt: z.iso.datetime(),
  termsVersion: z.string(), mode: z.literal('test_no_reservation'),
}).strict();

function hasOrdinaryTestAcceptance(context: Record<string, unknown>, suggestionId: string, revision: number, termsVersion: string) {
  const record = ordinaryAcceptanceRecord.safeParse(context[ordinaryAcceptanceKey]);
  return record.success && record.data.suggestionId === suggestionId && record.data.revision === revision
    && record.data.termsVersion === termsVersion;
}

const ordinarySetupKey = 'operationalOrdinaryStripeTestSetup';
const ordinarySetupRecord = z.object({
  visitId: z.uuid(), userId: z.uuid(), suggestionId: z.uuid(),
  revision: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  state: z.enum(['started', 'verified']),
  replacedExpiredSession: z.literal(true).optional(),
  sessionId: z.string().regex(/^cs_test_[A-Za-z0-9]+$/).max(255),
}).strict();

type Binding = Pick<z.infer<typeof ordinarySetupRecord>, 'visitId' | 'userId' | 'suggestionId' | 'revision'>;
function savedOrdinarySetup(binding: Binding, stored: unknown) {
  const result = ordinarySetupRecord.safeParse(stored);
  return result.success && result.data.visitId === binding.visitId && result.data.userId === binding.userId
    && result.data.suggestionId === binding.suggestionId && result.data.revision === binding.revision ? result.data : null;
}

async function readScopedBooking(reference: string, customerId?: string) {
  const db = getSupabaseAdmin();
  const query = db.from('projects')
    .select('id,email,user_id,updated_at,intake_context,visit_scheduled_start,visit_scheduled_end,visit_change_request')
    .eq('id', reference).eq('service', 'visit-request').eq('status', 'submitted')
    .eq('intake_context->>requestMode', operationalVisitMode);
  if (customerId) query.eq('user_id', customerId);
  const { data: row, error } = await withTimeout(Promise.resolve(query.maybeSingle()), TIMEOUT_LIMITS.DATABASE, 'Read operational booking');
  if (error) throw new Error('Operational booking read failed');
  if (row?.id !== reference || (customerId && row.user_id !== customerId) || !row.user_id || !z.uuid().safeParse(row.user_id).success || !row.email
    || !row.updated_at || !Number.isFinite(Date.parse(row.updated_at))) return null;
  const context = readOperationalBookingContext(row.intake_context);
  if (!context || row.visit_scheduled_start !== null || row.visit_scheduled_end !== null || row.visit_change_request !== null) return null;
  return { db, row, context };
}

function scopedBookingSettings() {
  if (process.env.CALMER_ORDINARY_STRIPE_TEST_CARD_SETUP_ENABLED === 'true') {
    const ordinary = ordinaryStripeTestCardSetupSettings();
    return { local: null, stripe: null, ordinary, settings: ordinary };
  }
  // Explicit hosted preview mode cannot silently fall back to another
  // booking flow if a pin, provider profile, or origin is missing.
  if (process.env.CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_ENABLED === 'true') {
    const hosted = hostedStripeTestPreBookingCardSettings();
    return { local: null, ordinary: null, stripe: hosted ? { ...hosted, lane: 'hosted-preview' as const } : null, settings: hosted };
  }
  const local = localPreBookingCardSettings();
  const pin = localStripeTestPreBookingCardSettings();
  const origin = operationalTestCheckoutLoopbackOrigin(process.env.NEXT_PUBLIC_SITE_URL);
  const stripe = pin && origin ? { ...pin, origin, lane: 'local' as const } : null;
  return { local, stripe, ordinary: null, settings: local ?? stripe ?? operationalVisitBookingSettings() };
}

async function saveScopedStripeCard(
  saved: NonNullable<Awaited<ReturnType<typeof readScopedBooking>>>, next: Record<string, unknown>,
) {
  const { db, row } = saved;
  const updated = await withTimeout(Promise.resolve(db.from('projects')
    .update({ intake_context: next, updated_at: new Date().toISOString() })
    .eq('id', row.id).eq('service', 'visit-request').eq('status', 'submitted')
    .eq('user_id', row.user_id).eq('email', row.email).eq('updated_at', row.updated_at)
    .eq('intake_context', JSON.stringify(row.intake_context)).eq('intake_context->>requestMode', operationalVisitMode)
    .is('visit_scheduled_start', null).is('visit_scheduled_end', null).is('visit_change_request', null)
    .select('id,user_id,email,intake_context').maybeSingle()), TIMEOUT_LIMITS.DATABASE, 'Save protected Stripe card setup');
  if (updated.error) return 'failed';
  const written = updated.data;
  return written && written.id === row.id && written.user_id === row.user_id && written.email === row.email
    && isDeepStrictEqual(written.intake_context, next) ? 'saved' : 'conflict';
}

type ScopedBooking = NonNullable<Awaited<ReturnType<typeof readScopedBooking>>>;
type BookingProposal = NonNullable<ReturnType<typeof readOperationalProposal>>;
type ScopeSettings = { origin: string; ownerId: string };
const holdDispatchKey = 'operationalOrdinaryStripeTestHoldDispatch';
const holdPreviousKey = 'operationalOrdinaryStripeTestHoldPrevious';
const testHoldRequired = () => process.env.CALMER_ORDINARY_STRIPE_TEST_BOOKING_HOLD_ENABLED === 'true';
function currentHoldBooking(row: ScopedBooking['row'], proposal: BookingProposal, card: unknown) {
  return { visitId: row.id, userId: row.user_id, proposalId: proposal.suggestion.id,
    quoteRevision: proposal.offer.approvalRevision, startsAtMs: Date.parse(proposal.offer.startsAt), card };
}
async function handleBookedHold(reference: string, customerId: string, email: string, settings: ScopeSettings,
  action: 'check' | 'renew' | 'verify_with_bank', revision: number) {
  const quota = await checkRateLimit('ordinary-booked-hold:' + customerId,
    { maxAttempts: 8, windowSeconds: 60 }, 'check confirmed booking hold', { denyWhenUnavailable: true });
  if (quota.unavailable) return failed();
  if (!quota.allowed) return respond({ error: 'Try again shortly.' }, 429);
  const db = getSupabaseAdmin();
  const readCurrent = async () => {
    const loaded = await withTimeout(Promise.resolve(db.from('projects')
      .select('id,email,user_id,updated_at,intake_context,visit_scheduled_start,visit_scheduled_end,visit_change_request')
      .eq('id', reference).eq('service', 'visit-request').eq('status', 'submitted')
      .eq('user_id', customerId).eq('email', email)
      .eq('intake_context->>requestMode', operationalVisitMode).maybeSingle()), TIMEOUT_LIMITS.DATABASE, 'Read confirmed booking hold');
    if (loaded.error) throw new Error('Confirmed booking unavailable');
    const parsed = receiptRow.safeParse(loaded.data);
    const row = parsed.success && parsed.data;
    if (!row || row.id !== reference || row.user_id !== customerId || row.email !== email
      || row.intake_context.operationalHostedCardTestFixture === true || row.intake_context.operationalOrdinaryCardTestEligible === true
      || row.intake_context.operationalBookingPaymentMode !== customerApprovedCheckoutMode) return null;
    const state = workflowSchema.safeParse(row.intake_context.workflow);
    return state.success && state.data.revision === revision && state.data.state === 'accepted' ? row : null;
  };
  const expected = await readCurrent();
  if (!expected) return unavailable();
  const compareAndSave = async (row: ReceiptRow, next: ReceiptRow['intake_context']) => {
    if (!ordinaryLiveBookedHoldRenewalEnabled(settings.origin)) return false;
    const saved = await withTimeout(Promise.resolve(db.from('projects')
      .update({ intake_context: next, updated_at: new Date().toISOString() }).eq('id', row.id)
      .eq('user_id', customerId).eq('email', email).eq('service', 'visit-request').eq('status', 'submitted')
      .eq('intake_context->>requestMode', operationalVisitMode).eq('intake_context', JSON.stringify(row.intake_context))
      .eq('updated_at', row.updated_at).eq('visit_scheduled_start', row.visit_scheduled_start)
      .eq('visit_scheduled_end', row.visit_scheduled_end).is('visit_change_request', null)
      .select('id,intake_context').maybeSingle()), TIMEOUT_LIMITS.DATABASE, 'Record confirmed booking hold adjustment');
    return !saved.error && saved.data?.id === row.id && isDeepStrictEqual(saved.data.intake_context, next);
  };
  const result = await advanceOrdinaryLiveBookedHoldRenewal(expected, { ...settings, customerId }, action, { readCurrent, compareAndSave });
  return result.outcome === 'renewal_unavailable' ? unavailable()
    : result.outcome === 'renewal_record_changed' ? conflict() : respond(result);
}

type LiveHoldAction = 'authorize_ordinary_live_booking_hold' | 'read_ordinary_live_booking_hold' |
  'verify_ordinary_live_booking_hold_with_bank';

const ordinaryHoldFlowEnabled = (origin: string) => bookingCardSetupRequired() && ordinaryLiveHoldReservationEnabled()
  && ordinaryTotalReviewReservationEnabled(origin) && ordinaryLiveBookingHoldAvailable(origin);

async function submitLiveHold(saved: ScopedBooking, proposal: BookingProposal, settings: ScopeSettings, action: LiveHoldAction) {
  const { context, row } = saved;
  const revision = context.workflow.revision;
  const view = (outcome: string) => respond({ outcome, revision, amountCents: visitBookingHoldPolicy.amountCents, reserved: false });
  const findExact = async (expected: Record<string, unknown>) => {
    const current = await readScopedBooking(row.id, row.user_id);
    const nextProposal = current && readOperationalProposal(current.context, Date.now());
    return ordinaryHoldFlowEnabled(settings.origin) && current && nextProposal
      && current.row.email === row.email && isDeepStrictEqual(current.context, expected)
      && isDeepStrictEqual(nextProposal, proposal) ? current : null;
  };
  const binding = { visitId: row.id, userId: row.user_id, suggestionId: proposal.suggestion.id,
    revision: proposal.offer.approvalRevision };
  const card = await ordinaryLiveCardProofForReservation(binding, context);
  if (!card || !await findExact(context)) return liveHoldRequired();
  const currentBooking = currentHoldBooking(row, proposal, card);
  const makeInput = (current: Record<string, unknown>) => ({ ...settings, currentBooking,
    savedConsent: current[ordinaryLiveBookingHoldConsentKey], savedAttempt: current[ordinaryLiveBookingHoldAttemptKey],
    savedDispatch: current[ordinaryLiveBookingHoldDispatchKey],
  });
  let operation = makeInput(context);
  let local = saved;
  const hasMarker = [ordinaryLiveBookingHoldConsentKey, ordinaryLiveBookingHoldAttemptKey, ordinaryLiveBookingHoldDispatchKey]
    .some(key => Object.prototype.hasOwnProperty.call(context, key));
  if ([holdConsentKey, holdAttemptKey, holdDispatchKey, holdPreviousKey].some(key => Object.prototype.hasOwnProperty.call(context, key))) return conflict();
  if (!hasMarker) {
    if (action !== 'authorize_ordinary_live_booking_hold') return liveHoldRequired();
    const now = Date.now();
    const check = await withTimeout(checkVisitReservation(saved.db, { reference: row.id, date: proposal.suggestion.date,
      window: proposal.suggestion, now, driveMinutes: proposal.suggestion.driveMinutes }), TIMEOUT_LIMITS.DATABASE,
    'Check slot before authorizing booking hold');
    if (!check.ok) return check.status === 503 ? failed() : conflict();
    if (!sameOperationalBookingRoute(proposal.routeCheck, check.routeCheck)) return conflict();
    const current = await findExact(context);
    if (!current || !isDeepStrictEqual(current.row, saved.row)) return conflict();
    const consent = createOrdinaryBookingHoldConsent(currentBooking, Date.now());
    const claim = planOrdinaryVisitBookingHold({ currentBooking, savedConsent: consent,
      savedAttempt: undefined, providerHold: undefined, now: Date.now(), bookingState: 'pending' });
    if (!consent || claim.outcome !== 'claim_authorization') return conflict();
    const next = { ...context, [ordinaryLiveBookingHoldConsentKey]: consent, [ordinaryLiveBookingHoldAttemptKey]: claim.next };
    const stored = await saveScopedStripeCard(current, next);
    if (stored !== 'saved') return stored === 'failed' ? failed() : conflict();
    const readback = await findExact(next);
    if (!readback) return conflict();
    local = readback;
    operation = makeInput(local.context);
  }
  const claim = readExactOrdinaryBookingHoldClaim(currentBooking, operation.savedConsent, operation.savedAttempt, Date.now());
  if (!claim) return conflict();
  const dispatch = { bindingDigest: claim.digest, generation: claim.attempt.generation };
  const launched = isDeepStrictEqual(operation.savedDispatch, dispatch);
  if ((operation.savedDispatch !== undefined && !launched) || (claim.attempt.intentId && !launched)) return conflict();
  if (action === 'verify_ordinary_live_booking_hold_with_bank') {
    const handoff = launched && await readOrdinaryLiveBookingHoldIssuer(operation, revision);
    return handoff && await findExact(local.context) ? respond(handoff) : liveHoldRequired();
  }
  let expected = local.context;
  let found;
  if (claim.attempt.intentId) found = await readOrdinaryStripeLiveBookingHold(operation);
  else if (launched) found = await recoverOrdinaryStripeLiveBookingHold(operation);
  else if (action === 'authorize_ordinary_live_booking_hold') {
    found = await startOrdinaryStripeLiveBookingHold(operation, async posted => {
      if (!isDeepStrictEqual(posted, dispatch)) return null;
      const current = await findExact(expected);
      if (!current || !isDeepStrictEqual(current.row, local.row)) return null;
      const next = { ...current.context, [ordinaryLiveBookingHoldDispatchKey]: dispatch };
      if (await saveScopedStripeCard(current, next) !== 'saved' || !await findExact(next)) return null;
      expected = next;
      return dispatch;
    });
  } else return view('live_hold_awaiting_authorization');
  const current = await findExact(expected);
  if (!current) return conflict();
  if (!found) return view('live_hold_needs_review');
  const linked = { ...claim.attempt, intentId: found.intentId,
    captureBeforeMs: claim.attempt.captureBeforeMs ?? (found.status === 'requires_capture' ? found.captureBeforeMs : null) };
  const result = planOrdinaryVisitBookingHold({ ...operation, savedAttempt: linked,
    providerHold: found, now: Date.now(), bookingState: 'pending' });
  if (result.outcome !== 'held' && result.outcome !== 'bank_verification_required') {
    return view(result.outcome === 'claim_authorization' ? 'live_hold_expired' : 'live_hold_needs_review');
  }
  if (!isDeepStrictEqual(linked, claim.attempt)) {
    const next = { ...expected, [ordinaryLiveBookingHoldAttemptKey]: linked };
    if (await saveScopedStripeCard(current, next) !== 'saved' || !await findExact(next)) return conflict();
  }
  if (result.outcome === 'held' && result.captureBeforeMs <= Date.now()) return liveHoldRequired();
  return view(result.outcome === 'held' ? 'live_hold_verified' : 'live_hold_bank_verification_required');
}

function scopedTestHold(saved: ScopedBooking, proposal: BookingProposal, settings: ScopeSettings) {
  const consent = readOrdinaryBookingHoldConsent(saved.context[holdConsentKey]);
  if (!consent || consent.booking.card.mode !== 'test') return null;
  const currentBooking = currentHoldBooking(saved.row, proposal, consent.booking.card);
  const savedAttempt = saved.context[holdAttemptKey];
  const claim = readExactOrdinaryBookingHoldClaim(currentBooking, consent, savedAttempt, Date.now());
  if (!claim) return null;
  const dispatch = { bindingDigest: claim.digest, generation: claim.attempt.generation };
  const alreadyDispatched = Object.prototype.hasOwnProperty.call(saved.context, holdDispatchKey);
  if ((alreadyDispatched && !isDeepStrictEqual(saved.context[holdDispatchKey], dispatch))
    || (claim.attempt.intentId && !alreadyDispatched)) return null;
  return { claim, dispatch, alreadyDispatched, input: { ...settings, currentBooking, savedConsent: consent, savedAttempt } };
}
function holdView(status: string, revision: number, expiredGeneration?: number) {
  return respond({ outcome: status, revision, amountCents: visitBookingHoldPolicy.amountCents,
    reserved: false, charge: 'disabled', ...(expiredGeneration ? { expiredGeneration } : {}) });
}
const holdUnavailable = () => respond({ error: 'The test hold is not verified. No time was reserved.', code: 'test_hold_unverified' }, 428);

async function readExactTestHold(saved: ScopedBooking, proposal: BookingProposal, settings: ScopeSettings) {
  const hold = scopedTestHold(saved, proposal, settings);
  if (!hold?.claim.attempt.intentId) return null;
  const evidence = await readOrdinaryStripeTestBookingHold(hold.input);
  const state = planOrdinaryVisitBookingHold({ ...hold.input, providerHold: evidence, now: Date.now(), bookingState: 'pending' });
  return state.outcome === 'held' ? { ...state, attempt: { ...hold.claim.attempt, captureBeforeMs: state.captureBeforeMs },
    expiryRecorded: hold.claim.attempt.captureBeforeMs === state.captureBeforeMs }
    : state.outcome === 'claim_authorization' ? { ...state, verifiedAtMs: evidence?.readAtMs } : state;
}

async function saveTestHoldConsent(saved: ScopedBooking, proposal: BookingProposal, settings: ScopeSettings, binding: Binding, sessionId: string) {
  const previous = scopedTestHold(saved, proposal, settings);
  if (previous) return holdView('test_hold_consent_saved', saved.context.workflow.revision);
  // Never discard an older claim automatically just because a quote changed.
  if ([holdConsentKey, holdAttemptKey, holdDispatchKey, holdPreviousKey].some(key => Object.prototype.hasOwnProperty.call(saved.context, key))) return conflict();
  const card = await ordinaryStripeTestCardProofForHold(binding, sessionId);
  if (!card || !ordinaryStripeTestBookingHoldEnabled(settings.origin)) return holdUnavailable();
  const current = await readScopedBooking(saved.row.id, saved.row.user_id);
  const now = Date.now();
  if (!current || !isDeepStrictEqual(current.row, saved.row) || !readOperationalProposal(current.context, now)) return conflict();
  const currentBooking = currentHoldBooking(saved.row, proposal, card);
  const consent = createOrdinaryBookingHoldConsent(currentBooking, now);
  const plan = planOrdinaryVisitBookingHold({ currentBooking, savedConsent: consent, savedAttempt: undefined,
    providerHold: undefined, now, bookingState: 'pending' });
  if (!consent || plan.outcome !== 'claim_authorization') return conflict();
  const { suggestion, routeCheck } = proposal;
  const check = await withTimeout(checkVisitReservation(saved.db, { reference: saved.row.id, date: suggestion.date,
    window: suggestion, now, driveMinutes: suggestion.driveMinutes }), TIMEOUT_LIMITS.DATABASE, 'Check slot before test hold consent');
  if (!check.ok) return check.status === 503 ? failed() : conflict();
  if (!sameOperationalBookingRoute(routeCheck, check.routeCheck) || !ordinaryStripeTestBookingHoldEnabled(settings.origin)) return conflict();
  const stored = await saveScopedStripeCard(current, { ...current.context, [holdConsentKey]: consent, [holdAttemptKey]: plan.next });
  return stored === 'saved' ? holdView('test_hold_consent_saved', saved.context.workflow.revision)
    : stored === 'failed' ? failed() : conflict();
}

async function submitTestHold(saved: ScopedBooking, proposal: BookingProposal, settings: ScopeSettings,
  action: 'start_ordinary_stripe_test_booking_hold' | 'read_ordinary_stripe_test_booking_hold'
    | 'start_ordinary_stripe_test_hold_bank_verification' | 'renew_ordinary_stripe_test_booking_hold', expiredGeneration?: number) {
  const hold = scopedTestHold(saved, proposal, settings);
  const revision = saved.context.workflow.revision;
  if (!hold) return holdUnavailable();
  const refreshed = async (expected: ScopedBooking) => {
    const current = await readScopedBooking(saved.row.id, saved.row.user_id);
    return ordinaryStripeTestBookingHoldEnabled(settings.origin) && current && isDeepStrictEqual(current.row, expected.row)
      && readOperationalProposal(current.context, Date.now()) ? current : null;
  };
  if (action === 'start_ordinary_stripe_test_hold_bank_verification') {
    if (!hold.alreadyDispatched || !hold.claim.attempt.intentId) return holdUnavailable();
    const handoff = await readOrdinaryStripeTestBookingHoldIssuerHandoff(hold.input, revision);
    if (!await refreshed(saved)) return conflict();
    return handoff ? respond(handoff) : holdUnavailable();
  }
  const renewing = action === 'renew_ordinary_stripe_test_booking_hold';
  if (renewing && (!hold.alreadyDispatched || !hold.claim.attempt.intentId
    || hold.claim.attempt.generation !== expiredGeneration)) return conflict();
  if (action === 'read_ordinary_stripe_test_booking_hold' && hold.alreadyDispatched && !hold.claim.attempt.intentId) {
    const evidence = await recoverOrdinaryStripeTestBookingHold(hold.input);
    const current = await refreshed(saved);
    if (!current) return conflict();
    if (!evidence) return holdView('test_hold_needs_review', revision);
    const linked = { ...hold.claim.attempt, intentId: evidence.intentId,
      captureBeforeMs: evidence.status === 'requires_capture' ? evidence.captureBeforeMs : null };
    const reviewed = planOrdinaryVisitBookingHold({ ...hold.input, savedAttempt: linked, providerHold: evidence,
      now: Date.now(), bookingState: 'pending' });
    if (reviewed.outcome !== 'held' && reviewed.outcome !== 'bank_verification_required') {
      return holdView('test_hold_needs_review', revision);
    }
    const stored = await saveScopedStripeCard(current, { ...current.context, [holdAttemptKey]: linked });
    if (stored !== 'saved') return stored === 'failed' ? failed() : conflict();
    if (!ordinaryStripeTestBookingHoldEnabled(settings.origin) ||
      (reviewed.outcome === 'held' && reviewed.captureBeforeMs <= Date.now())) return holdUnavailable();
    return holdView(reviewed.outcome === 'held' ? 'test_hold_verified' : 'test_hold_bank_verification_required', revision);
  }
  if (!renewing && (hold.alreadyDispatched || action === 'read_ordinary_stripe_test_booking_hold')) {
    const checked = await readExactTestHold(saved, proposal, settings);
    const current = await refreshed(saved);
    if (!current) return conflict();
    if (checked?.outcome === 'claim_authorization') {
      return holdView('test_hold_expired', revision, hold.claim.attempt.generation);
    }
    if (checked?.outcome === 'held') {
      if (checked.captureBeforeMs <= Date.now()) return holdUnavailable();
      // A successful bank challenge may establish the first actual expiry.
      // Pin it to the existing intent/generation; never replace divergent proof.
      if (!checked.expiryRecorded) {
        const stored = await saveScopedStripeCard(current, { ...current.context, [holdAttemptKey]: checked.attempt });
        if (stored !== 'saved') return stored === 'failed' ? failed() : conflict();
        if (checked.captureBeforeMs <= Date.now() || !ordinaryStripeTestBookingHoldEnabled(settings.origin)) return holdUnavailable();
      }
    }
    const status = checked?.outcome === 'held' ? 'test_hold_verified'
      : checked?.outcome === 'bank_verification_required' ? 'test_hold_bank_verification_required' : 'test_hold_needs_review';
    return holdView(status, revision);
  }
  const now = Date.now();
  const { suggestion, routeCheck } = proposal;
  const availability = await withTimeout(checkVisitReservation(saved.db, { reference: saved.row.id, date: suggestion.date,
    window: suggestion, now, driveMinutes: suggestion.driveMinutes }), TIMEOUT_LIMITS.DATABASE, 'Recheck slot before test hold');
  if (!availability.ok) return availability.status === 503 ? failed() : conflict();
  if (!sameOperationalBookingRoute(routeCheck, availability.routeCheck)) return conflict();
  const replacement = renewing ? await readExactTestHold(saved, proposal, settings) : null;
  if (renewing && (replacement?.outcome !== 'claim_authorization' || !replacement.verifiedAtMs)) return holdUnavailable();
  const renewal = replacement?.outcome === 'claim_authorization' ? replacement : null;
  const submission = renewal?.next ?? hold.claim.attempt;
  const input = { ...hold.input, savedAttempt: submission };
  let markerRow: ScopedBooking | null = null;
  const evidence = await startOrdinaryStripeTestBookingHold(input, async () => {
    const current = await refreshed(saved);
    if (!current || markerRow || (renewal && (!renewal.verifiedAtMs || Date.now() - renewal.verifiedAtMs >= 60_000))) return false;
    // One compare-and-swap retires the expired generation and claims dispatch
    // for its successor. Retrying a stale generation can never send again.
    const next = { ...current.context,
      [holdDispatchKey]: { bindingDigest: submission.bindingDigest, generation: submission.generation },
      ...(renewal ? { [holdAttemptKey]: submission,
        [holdPreviousKey]: { ...hold.claim.attempt, expiryVerifiedAtMs: renewal.verifiedAtMs } } : {}) };
    if (await saveScopedStripeCard(current, next) !== 'saved') return false;
    const written = await readScopedBooking(saved.row.id, saved.row.user_id);
    if (!written || written.row.email !== saved.row.email || !isDeepStrictEqual(written.context, next)
      || !ordinaryStripeTestBookingHoldEnabled(settings.origin) || !readOperationalProposal(written.context, Date.now())) return false;
    markerRow = written;
    return true;
  });
  // Any uncertain result is read/reconciled, never sent again.
  if (!evidence || !markerRow) return holdView('test_hold_needs_review', revision);
  const exact = await refreshed(markerRow);
  if (!exact) return conflict();
  const linked = { ...submission, intentId: evidence.intentId,
    captureBeforeMs: evidence.status === 'requires_capture' ? evidence.captureBeforeMs : null };
  const reviewed = planOrdinaryVisitBookingHold({ ...input, savedAttempt: linked,
    providerHold: evidence, now: Date.now(), bookingState: 'pending' });
  const stored = await saveScopedStripeCard(exact, { ...exact.context, [holdAttemptKey]: linked });
  if (stored !== 'saved') return stored === 'failed' ? failed() : conflict();
  return holdView(reviewed.outcome === 'held' ? 'test_hold_verified'
    : reviewed.outcome === 'bank_verification_required' ? 'test_hold_bank_verification_required' : 'test_hold_needs_review', revision);
}

function bookingNoticePin(settings: { origin: string; ownerId: string }, reference: string) {
  const pin = localOperationalBookingNoticeSettings();
  return pin?.visitId === reference && pin.origin === settings.origin && pin.ownerId === settings.ownerId ? pin : null;
}

function fictionalHoldBookingAllowed(local: ReturnType<typeof localPreBookingCardSettings>, saved: ScopedBooking) {
  const pin = localBookingHoldCheckoutRehearsalSettings();
  return Boolean(local && pin && isDeepStrictEqual(local, pin)
    && saved.row.id === pin.visitId && saved.row.user_id === pin.userId && saved.row.email.endsWith('.invalid')
    && saved.context.operationalBookingHoldCheckoutFixture === true);
}

function authenticatedBookingEmail(user: Parameters<typeof verifiedOperationalVisitEmail>[0], local: boolean) {
  const testEmail = local ? verifiedVisitTrackingEmail(user) : null;
  return testEmail?.endsWith('.invalid') ? testEmail : verifiedOperationalVisitEmail(user);
}

export async function GET(request: Request, { params }: Params) {
  const { local, stripe, ordinary, settings } = scopedBookingSettings();
  const exact = local ?? stripe;
  if (!settings) return unavailable();
  try {
    const url = new URL(request.url);
    if (url.origin !== settings.origin || url.search || ![null, 'same-origin', 'none'].includes(request.headers.get('sec-fetch-site'))) return unavailable();
    if (ordinary && request.headers.has('origin') && request.headers.get('origin') !== settings.origin) return unavailable();
    const reference = z.uuid().safeParse((await params).reference);
    if (!reference.success || (exact && reference.data !== exact.visitId)) return unavailable();
    const auth = await verifyAuth();
    if (auth.error || auth.user.id === settings.ownerId || (exact && auth.user.id !== exact.userId)) return unavailable();
    const pin = !stripe && !ordinary ? bookingNoticePin(settings, reference.data) : null;
    const email = authenticatedBookingEmail(auth.user, pin?.userId === auth.user.id);
    if (!email) return unavailable();
    const saved = await readScopedBooking(reference.data, auth.user.id);
    if (!saved || email !== saved.row.email
      || (saved.context.operationalHostedCardTestFixture === true) !== (stripe?.lane === 'hosted-preview')
      || (saved.context.operationalOrdinaryCardTestEligible === true) !== Boolean(ordinary)) return unavailable();
    const proposal = readOperationalProposal(saved.context, Date.now());
    if (!proposal) return unavailable();
    const { offer, suggestion } = proposal;
    const binding = { visitId: reference.data, userId: auth.user.id,
      suggestionId: suggestion.id, revision: offer.approvalRevision };
    const stripeCard = stripe ? readSavedOperationalPreBookingStripeTest(binding, saved.context.operationalPreBookingStripeCard, stripe.lane) : null;
    const ordinaryAvailable = ordinary && await ordinaryStripeTestCardSetupAvailable(binding);
    const ordinaryCard = ordinaryAvailable ? savedOrdinarySetup(binding, saved.context[ordinarySetupKey]) : null;
    const liveStatus = !exact && !ordinary && ordinaryLiveCardSetupEnabled(settings.origin)
      ? await ordinaryLiveCardQuoteStatus(binding, saved.context) : null;
    const visibleHold = ordinaryAvailable && ordinaryStripeTestBookingHoldEnabled(settings.origin);
    const savedHold = visibleHold ? scopedTestHold(saved, proposal, settings) : null;
    const verified = ordinary ? ordinaryCard?.state === 'verified' : stripe ? stripeCard?.state === 'verified'
      : hasOfflinePreBookingCard(binding, saved.context.operationalPreBookingCard);
    return respond({ suggestionId: suggestion.id, revision: offer.approvalRevision, start: offer.startsAt, end: offer.endsAt,
      estimateMinutes: offer.estimateMinutes, capMinutes: offer.capMinutes, rates: offer.rates, scope: offer.scope, charge: 'disabled',
      ...(ordinary || bookingCardSetupRequired() ? { cardSetup: liveStatus === 'verified' ? 'verified' : verified ? 'test_verified' : 'required' } : {}),
      ...(liveStatus ? { ordinaryLiveCardSetup: true,
        ...(liveStatus === 'started' ? { ordinaryLiveCardStarted: true } : {}),
        ...(ordinaryVerifiedCardReservationEnabled(settings.origin) ? { ordinaryLiveReservation: true } : {}),
        ...(ordinaryTotalReviewReservationEnabled(settings.origin) ? { reviewTermsVersion: visitTotalReviewTermsVersion } : {}),
        ...(ordinaryHoldFlowEnabled(settings.origin) ? { ordinaryLiveBookingHold: {
          amountCents: visitBookingHoldPolicy.amountCents, version: visitBookingHoldPolicy.version,
          attemptRecorded: hasUnresolvedOrdinaryLiveBookingHold(saved.context),
        } } : {}) }
      : ordinaryAvailable ? { ordinaryStripeTestCardSetup: true,
        ...(visibleHold ? { ordinaryStripeTestBookingHold: {
          amountCents: visitBookingHoldPolicy.amountCents, version: visitBookingHoldPolicy.version,
          consentSaved: Boolean(savedHold), attemptRecorded: savedHold?.alreadyDispatched === true,
        } } : {}),
        ...(ordinaryCard?.state === 'started' ? { ordinaryStripeTestCardStarted: true } : {}),
        ...(ordinaryCard?.state === 'verified' && hasOrdinaryTestAcceptance(saved.context, suggestion.id, offer.approvalRevision, offer.rates.version)
          ? { ordinaryStripeTestAccepted: true } : {}) }
        : (ordinary || ordinaryCardSetupUnavailable(Boolean(exact))) ? { cardSetupUnavailable: true } : {}),
      ...(local ? { simulateCardSetup: true } : {}),
      ...(fictionalHoldBookingAllowed(local, saved) ? { fictionalBookingHold: {
        amountCents: visitBookingHoldPolicy.amountCents, version: visitBookingHoldPolicy.version,
      } } : {}),
      ...(stripe ? { stripeTestCardSetup: true,
        ...(stripeCard?.state === 'started' ? { stripeTestCardStarted: true } : {}) } : {}) });
  } catch { return failed(); }
}

export async function POST(request: Request, { params }: Params) {
  const { local, stripe, ordinary, settings } = scopedBookingSettings();
  const exact = local ?? stripe;
  if (!settings || !matchesVisitRequestPilotOrigin(request, settings.origin)) return unavailable();
  if (request.headers.get('content-type')?.split(';')[0]?.trim() !== 'application/json') return respond({ error: 'JSON is required.' }, 415);
  try {
    const reference = z.uuid().safeParse((await params).reference);
    if (!reference.success || (exact && reference.data !== exact.visitId)) return unavailable();
    const json = await readBoundedVisitJson(request, 1024);
    if (!json.ok) return respond({ error: json.error }, json.status);
    const parsed = operationalBookingInput.safeParse(json.data);
    if (!parsed.success) return respond({ error: 'Invalid booking action.' }, 400);
    const input = parsed.data;
    if (input.action === 'ordinary_booked_hold' &&
      (exact || ordinary || /[?#]/.test(request.url) || !ordinaryLiveBookedHoldRenewalEnabled(settings.origin))) return unavailable();
    const totalReview = input.action === 'accept_visit_total_review';
    const accepting = totalReview || input.action === 'accept';
    if (totalReview && (exact || ordinary || /[?#]/.test(request.url)
      || !bookingCardSetupRequired() || !ordinaryTotalReviewReservationEnabled(settings.origin))) return unavailable();
    if ((input.action === 'start_stripe_test_card_setup' || input.action === 'verify_stripe_test_card_setup') && !stripe) return unavailable();
    if (input.action === 'simulate_card_setup' && !local) return unavailable();
    if ((input.action === 'start_ordinary_stripe_test_card_setup' || input.action === 'verify_ordinary_stripe_test_card_setup'
      || input.action === 'check_ordinary_stripe_test_availability' || input.action === 'accept_ordinary_stripe_test_quote')
      && (!ordinary || /[?#]/.test(request.url))) return unavailable();
    const testHoldAction = input.action === 'authorize_ordinary_stripe_test_booking_hold'
      || input.action === 'start_ordinary_stripe_test_booking_hold' || input.action === 'read_ordinary_stripe_test_booking_hold'
      || input.action === 'start_ordinary_stripe_test_hold_bank_verification'
      || input.action === 'renew_ordinary_stripe_test_booking_hold';
    if ((testHoldAction || (ordinary && testHoldRequired() && input.action === 'accept_ordinary_stripe_test_quote'))
      && (!ordinary || /[?#]/.test(request.url) || !ordinaryStripeTestBookingHoldEnabled(settings.origin))) return unavailable();
    const liveHold = input.action === 'authorize_ordinary_live_booking_hold' || input.action === 'read_ordinary_live_booking_hold'
      || input.action === 'verify_ordinary_live_booking_hold_with_bank';
    if (liveHold && (exact || ordinary || /[?#]/.test(request.url) || !ordinaryHoldFlowEnabled(settings.origin))) return unavailable();
    const liveCard = input.action === 'start_ordinary_live_card_setup' || input.action === 'verify_ordinary_live_card_setup';
    if (liveCard && (local || stripe || ordinary || /[?#]/.test(request.url)
      || !ordinaryLiveCardSetupEnabled(settings.origin))) return unavailable();
    const isOwner = input.action === 'propose';
    const auth = isOwner ? await verifyAdmin() : await verifyAuth();
    if (auth.error || (isOwner ? auth.user.id !== settings.ownerId : auth.user.id === settings.ownerId)
      || (exact && !isOwner && auth.user.id !== exact.userId)) return unavailable();
    const pin = !liveCard && !stripe && !ordinary ? bookingNoticePin(settings, reference.data) : null;
    const customerEmail = isOwner ? null : authenticatedBookingEmail(auth.user, pin?.userId === auth.user.id);
    if (!isOwner && !customerEmail) return unavailable();
    if (input.action === 'ordinary_booked_hold') {
      return customerEmail ? await handleBookedHold(reference.data, auth.user.id, customerEmail, settings, input.operation, input.revision) : unavailable();
    }
    const saved = await readScopedBooking(reference.data, isOwner ? undefined : auth.user.id);
    if (!saved || (!isOwner && customerEmail !== saved.row.email) || saved.row.user_id === settings.ownerId
      || (exact && saved.row.user_id !== exact.userId)
      || (saved.context.operationalHostedCardTestFixture === true) !== (stripe?.lane === 'hosted-preview')
      || (saved.context.operationalOrdinaryCardTestEligible === true) !== Boolean(ordinary)) return unavailable();
    const { db } = saved;
    let { row, context } = saved;
    const holdNeedsReview = () => respond({
      error: 'The earlier card hold must be reconciled before changing this request.',
      code: 'booking_hold_needs_review',
    }, 409);
    if ((Object.prototype.hasOwnProperty.call(context, ordinaryLivePendingHoldReleaseKey) && input.action !== 'decline')
      || (hasUnresolvedOrdinaryLiveBookingHold(context) && (input.action === 'propose'
        || input.action === 'start_ordinary_live_card_setup'))) return holdNeedsReview();
    if (input.action === 'decline' && hasUnresolvedOrdinaryLiveBookingHold(context)) {
      if (exact || ordinary || !customerEmail || /[?#]/.test(request.url) || !ordinaryLiveBookingHoldReleaseEnabled(settings.origin)) {
        return holdNeedsReview();
      }
      const quota = await checkRateLimit('pending-hold-release:' + auth.user.id, { maxAttempts: 6, windowSeconds: 60 },
        'pending booking change', { denyWhenUnavailable: true });
      if (quota.unavailable) return failed();
      if (!quota.allowed) return respond({ error: 'Try again shortly.' }, 429);
      const customer = { ...settings, customerId: auth.user.id };
      const fresh = async () => {
        const current = await readScopedBooking(row.id, auth.user.id);
        return current?.row.email === customerEmail ? current : null;
      };
      const release = await releaseOrdinaryPendingBookingHoldForDecline(row, customer, input, {
        readCurrent: async () => (await fresh())?.row ?? null,
        async compareAndSave(expected, next) {
          const latest = await fresh();
          return Boolean(latest && isDeepStrictEqual(latest.row, expected) && (await saveScopedStripeCard(latest, next)) === 'saved');
        },
      });
      if (release.outcome !== 'released_without_charge') return holdNeedsReview();
      const latest = await fresh();
      const archived = latest && isDeepStrictEqual(latest.row, release.row)
        && planOrdinaryPendingHoldDeclineContext(latest.row, customer, input, Date.now());
      const parsedContext = archived && readOperationalBookingContext(archived);
      if (!latest || !parsedContext) return holdNeedsReview();
      row = latest.row;
      context = parsedContext;
    }
    const fictionalHold = input.action === 'accept' && fictionalHoldBookingAllowed(local, saved);
    if (input.action === 'accept' && input.fictionalHoldConsent && !fictionalHold) return unavailable();
    if (accepting && (context.operationalBookingHoldCheckoutFixture === true || fictionalHold)
      && (!fictionalHold || input.action !== 'accept' || !input.fictionalHoldConsent || /[?#]/.test(request.url))) {
      return respond({ error: 'Accept the fictional booking hold before reserving this test time.',
        code: 'fictional_booking_hold_consent_required' }, 428);
    }
    if (context.workflow.revision !== input.revision) return conflict();
    if (liveHold) {
      const proposal = readOperationalProposal(context, Date.now());
      if (!proposal || input.suggestionId !== proposal.suggestion.id) return conflict();
      const quota = await checkRateLimit('ordinary-live-booking-hold:' + auth.user.id,
        { maxAttempts: 8, windowSeconds: 60 }, 'private booking hold', { denyWhenUnavailable: true });
      if (quota.unavailable) return failed();
      if (!quota.allowed) return respond({ error: 'Try again shortly.' }, 429);
      return await submitLiveHold(saved, proposal, settings, input.action);
    }
    const now = Date.now();
    if (input.action === 'start_ordinary_live_card_setup' || input.action === 'verify_ordinary_live_card_setup') {
      const proposal = readOperationalProposal(context, now);
      if (!proposal || input.suggestionId !== proposal.suggestion.id) return conflict();
      const binding = { visitId: reference.data, userId: auth.user.id,
        suggestionId: proposal.suggestion.id, revision: proposal.offer.approvalRevision };
      const quota = await checkRateLimit('ordinary-live-card-setup:' + auth.user.id,
        { maxAttempts: 8, windowSeconds: 60 }, 'ordinary card setup', { denyWhenUnavailable: true });
      if (quota.unavailable) return failed();
      if (!quota.allowed) return respond({ error: 'Too many card setup attempts. Try again shortly.' }, 429);
      const started = input.action === 'start_ordinary_live_card_setup' ? await stageOrdinaryLiveCardSetup(binding, context) : null;
      const next = input.action === 'start_ordinary_live_card_setup' ? started?.nextContext
        : await stageVerifiedOrdinaryLiveCardSetup(binding, context);
      if (!next) return respond({ error: 'Secure card setup could not be verified. No booking was made.',
        code: 'card_setup_unverified' }, 409);
      if (!ordinaryLiveCardSetupEnabled(settings.origin) || !readOperationalProposal(context, Date.now())) return conflict();
      const stored = await saveScopedStripeCard(saved, next);
      if (stored !== 'saved') return stored === 'failed' ? failed() : conflict();
      return started
        ? respond({ outcome: 'card_setup_started', checkoutUrl: started.checkoutUrl, charge: 'disabled' })
        : respond({ outcome: 'card_setup_verified', cardSetup: { status: 'verified' }, charge: 'disabled' });
    }
    if (input.action === 'simulate_card_setup') {
      if (!local) return unavailable();
      const proposal = readOperationalProposal(context, now);
      if (!proposal || input.suggestionId !== proposal.suggestion.id) return conflict();
      const binding = { visitId: reference.data, userId: auth.user.id,
        suggestionId: proposal.suggestion.id, revision: proposal.offer.approvalRevision };
      const witness = createFictionalPreBookingWitness(binding, local.origin);
      if (!witness) return unavailable();
      const result = { cardSetup: 'test_verified', revision: input.revision, charge: 'disabled' };
      if (isDeepStrictEqual(context.operationalPreBookingCard, witness)) return respond(result);
      if (context.operationalPreBookingCard !== undefined) return conflict();
      const next = { ...context, operationalPreBookingCard: witness };
      const updated = await withTimeout(Promise.resolve(db.from('projects')
        .update({ intake_context: next, updated_at: new Date(now).toISOString() })
        .eq('id', reference.data).eq('service', 'visit-request').eq('status', 'submitted')
        .eq('user_id', auth.user.id).eq('email', row.email).eq('updated_at', row.updated_at)
        .eq('intake_context', JSON.stringify(row.intake_context)).eq('intake_context->>requestMode', operationalVisitMode)
        .is('visit_scheduled_start', null).is('visit_scheduled_end', null).is('visit_change_request', null)
        .select('id,intake_context').maybeSingle()), TIMEOUT_LIMITS.DATABASE, 'Save fictional pre-booking verification');
      if (updated.error) return failed();
      return updated.data?.id === reference.data && isDeepStrictEqual(updated.data.intake_context, next)
        ? respond(result) : conflict();
    }
    if (input.action === 'start_stripe_test_card_setup' || input.action === 'verify_stripe_test_card_setup') {
      if (!stripe) return unavailable();
      const proposal = readOperationalProposal(context, now);
      if (!proposal || input.suggestionId !== proposal.suggestion.id) return conflict();
      const binding = { visitId: reference.data, userId: auth.user.id,
        suggestionId: proposal.suggestion.id, revision: proposal.offer.approvalRevision };
      const previous = readSavedOperationalPreBookingStripeTest(binding, context.operationalPreBookingStripeCard, stripe.lane);
      if (!previous && context.operationalPreBookingStripeCard !== undefined) return conflict();

      if (input.action === 'start_stripe_test_card_setup') {
        if (previous?.state === 'verified') return conflict();
        const started = await startOperationalPreBookingStripeTest(binding, previous?.sessionId, stripe.lane);
        if (started.outcome !== 'started') return respond({
          error: 'Test card setup could not be opened. Refresh and check its status.',
          code: 'card_setup_unverified',
        }, 409);
        if (!readOperationalProposal(context, Date.now())) return conflict();
        if (!previous) {
          const proof = stagedOperationalPreBookingStripeTest(binding, started.sessionId, stripe.lane);
          if (!proof) return failed();
          const stored = await saveScopedStripeCard(saved, { ...context, operationalPreBookingStripeCard: proof });
          if (stored !== 'saved') return stored === 'failed' ? failed() : conflict();
        } else {
          // Recheck the same authoritative row before returning a reopened
          // session: the quote may have changed during the provider read.
          const fresh = await readScopedBooking(reference.data, auth.user.id);
          if (!fresh || fresh.row.email !== row.email || !isDeepStrictEqual(fresh.row, row)) return conflict();
        }
        return respond({ outcome: 'card_setup_started', checkoutUrl: started.checkoutUrl });
      }

      if (!previous) return respond({ error: 'Start test card setup first.', code: 'card_setup_not_started' }, 409);
      const confirmed = { outcome: 'card_setup_verified', cardSetup: { status: 'test_verified' } };
      if (previous.state === 'verified') return respond(confirmed);
      const evidence = await readOperationalPreBookingStripeTest(binding, previous.sessionId, stripe.lane);
      if (evidence.outcome === 'pending') return respond({
        error: 'Finish test card setup in Stripe, then check again.', code: 'card_setup_pending',
      }, 409);
      const proof = verifiedOperationalPreBookingStripeTest(binding, previous.sessionId, evidence, stripe.lane);
      if (!proof) return respond({ error: 'Test card setup could not be verified.', code: 'card_setup_unverified' }, 409);
      if (!readOperationalProposal(context, Date.now())) return conflict();
      const stored = await saveScopedStripeCard(saved, { ...context, operationalPreBookingStripeCard: proof });
      if (stored !== 'saved') return stored === 'failed' ? failed() : conflict();
      return respond(confirmed);
    }
    if (input.action === 'start_ordinary_stripe_test_card_setup' || input.action === 'verify_ordinary_stripe_test_card_setup'
      || input.action === 'check_ordinary_stripe_test_availability' || input.action === 'accept_ordinary_stripe_test_quote'
      || input.action === 'authorize_ordinary_stripe_test_booking_hold' || input.action === 'start_ordinary_stripe_test_booking_hold'
      || input.action === 'read_ordinary_stripe_test_booking_hold'
      || input.action === 'start_ordinary_stripe_test_hold_bank_verification'
      || input.action === 'renew_ordinary_stripe_test_booking_hold') {
      if (!ordinary) return unavailable();
      const proposal = readOperationalProposal(context, now);
      if (!proposal || input.suggestionId !== proposal.suggestion.id) return conflict();
      const binding = { visitId: reference.data, userId: auth.user.id,
        suggestionId: proposal.suggestion.id, revision: proposal.offer.approvalRevision };
      const previous = savedOrdinarySetup(binding, context[ordinarySetupKey]);
      if (!previous && context[ordinarySetupKey] !== undefined) return conflict();
      const quota = await checkRateLimit('ordinary-stripe-test-setup:' + binding.userId, { maxAttempts: 8, windowSeconds: 60 },
        'ordinary Stripe test setup', { denyWhenUnavailable: true });
      if (quota.unavailable) return failed();
      if (!quota.allowed) return respond({ error: 'Try again shortly.' }, 429);
      if (input.action === 'authorize_ordinary_stripe_test_booking_hold' || input.action === 'start_ordinary_stripe_test_booking_hold'
        || input.action === 'read_ordinary_stripe_test_booking_hold'
        || input.action === 'start_ordinary_stripe_test_hold_bank_verification'
        || input.action === 'renew_ordinary_stripe_test_booking_hold') {
        if (previous?.state !== 'verified') return holdUnavailable();
        return input.action === 'authorize_ordinary_stripe_test_booking_hold'
          ? await saveTestHoldConsent(saved, proposal, ordinary, binding, previous.sessionId)
          : await submitTestHold(saved, proposal, ordinary, input.action,
            input.action === 'renew_ordinary_stripe_test_booking_hold' ? input.expiredGeneration : undefined);
      }
      if (input.action === 'check_ordinary_stripe_test_availability' || input.action === 'accept_ordinary_stripe_test_quote') {
        const accepting = input.action === 'accept_ordinary_stripe_test_quote';
        const testResult = { outcome: accepting ? 'test_quote_accepted' : 'test_availability_checked',
          revision: input.revision, reserved: false, charge: 'disabled' };
        if (accepting && input.termsVersion !== proposal.offer.rates.version) return conflict();
        const needsHold = accepting && testHoldRequired();
        let confirmedHold: Extract<Awaited<ReturnType<typeof readExactTestHold>>, { outcome: 'held' }> | undefined;
        if (needsHold) {
          const currentHold = await readExactTestHold(saved, proposal, ordinary);
          if (currentHold?.outcome !== 'held' || !ordinaryStripeTestBookingHoldEnabled(ordinary.origin)) return holdUnavailable();
          confirmedHold = currentHold;
          const fresh = await readScopedBooking(reference.data, auth.user.id);
          if (!fresh || !isDeepStrictEqual(fresh.row, row) || !readOperationalProposal(fresh.context, Date.now())) return conflict();
        }
        if (accepting && context[ordinaryAcceptanceKey] !== undefined) {
          return previous?.state === 'verified'
            && hasOrdinaryTestAcceptance(context, binding.suggestionId, binding.revision, input.termsVersion)
            ? respond(testResult) : conflict();
        }
        const invalidCard = () => respond({
          error: 'Test card setup could not be verified. This time was not reserved.', code: 'card_setup_unverified',
        }, 428);
        if (previous?.state !== 'verified' || !await verifyOrdinaryStripeTestCardSetup(binding, previous.sessionId)) return invalidCard();
        const checkedAt = Date.now();
        const current = readOperationalProposal(context, checkedAt);
        if (!current || !isDeepStrictEqual(ordinaryStripeTestCardSetupSettings(), ordinary)) return conflict();
        const { suggestion, routeCheck } = current;
        const check = await withTimeout(checkVisitReservation(db, { reference: reference.data,
          date: suggestion.date, window: suggestion, now: checkedAt, driveMinutes: suggestion.driveMinutes }),
        TIMEOUT_LIMITS.DATABASE, 'Check availability after ordinary test card setup');
        if (!check.ok) return check.status === 503 ? failed() : conflict();
        if (!sameOperationalBookingRoute(routeCheck, check.routeCheck)) return conflict();
        const fresh = await readScopedBooking(reference.data, auth.user.id);
        if (!fresh || !isDeepStrictEqual(fresh.row, row) || !readOperationalProposal(fresh.context, Date.now())
          || !isDeepStrictEqual(ordinaryStripeTestCardSetupSettings(), ordinary)) return conflict();
        if (accepting) {
          if (needsHold !== testHoldRequired()
            || (needsHold && (!confirmedHold || confirmedHold.captureBeforeMs <= Date.now()
              || !ordinaryStripeTestBookingHoldEnabled(ordinary.origin)))) return holdUnavailable();
          // Record only the rehearsal decision. Do not change workflow, reserve
          // time, authorize payment, or stage any customer notice.
          const witness = ordinaryAcceptanceRecord.parse({
            suggestionId: binding.suggestionId, revision: binding.revision, acceptedAt: new Date().toISOString(),
            termsVersion: input.termsVersion, mode: 'test_no_reservation',
          });
          const stored = await saveScopedStripeCard(fresh, { ...fresh.context, [ordinaryAcceptanceKey]: witness,
            ...(confirmedHold && !confirmedHold.expiryRecorded ? { [holdAttemptKey]: confirmedHold.attempt } : {}) });
          if (stored !== 'saved') return stored === 'failed' ? failed() : conflict();
        }
        return respond(testResult);
      }
      if (input.action === 'start_ordinary_stripe_test_card_setup') {
        if (previous?.state === 'verified') return conflict();
        const mayReplace = previous?.state === 'started' && !previous.replacedExpiredSession;
        const started = await startOrdinaryStripeTestCardSetup(binding, previous?.sessionId, mayReplace);
        if (!started) return respond({ error: 'Test card setup could not be opened.', code: 'card_setup_unverified' }, 409);
        const replacement = Boolean(mayReplace && started.replacedSessionId === previous?.sessionId
          && started.sessionId !== previous?.sessionId);
        if ((started.replacedSessionId !== undefined && !replacement)
          || (previous && previous.sessionId !== started.sessionId && !replacement)) return conflict();
        const next = ordinarySetupRecord.safeParse({ ...binding, state: 'started', sessionId: started.sessionId,
          ...(replacement || previous?.replacedExpiredSession ? { replacedExpiredSession: true } : {}) });
        if (!next.success || !readOperationalProposal(context, Date.now())
          || !isDeepStrictEqual(ordinaryStripeTestCardSetupSettings(), ordinary)) return conflict();
        if (!previous || replacement) {
          const stored = await saveScopedStripeCard(saved, { ...context, [ordinarySetupKey]: next.data });
          if (stored !== 'saved') return stored === 'failed' ? failed() : conflict();
        } else {
          const fresh = await readScopedBooking(reference.data, auth.user.id);
          if (!fresh || !isDeepStrictEqual(fresh.row, row)) return conflict();
        }
        return respond({ outcome: 'card_setup_started', checkoutUrl: started.checkoutUrl });
      }
      if (!previous) return respond({ error: 'Start test card setup first.', code: 'card_setup_not_started' }, 409);
      if (!await verifyOrdinaryStripeTestCardSetup(binding, previous.sessionId)) return respond({
        error: 'Finish test card setup in Stripe, then check again.', code: 'card_setup_pending',
      }, 409);
      if (!readOperationalProposal(context, Date.now()) || !isDeepStrictEqual(ordinaryStripeTestCardSetupSettings(), ordinary)) return conflict();
      if (previous.state === 'started') {
        const stored = await saveScopedStripeCard(saved, { ...context, [ordinarySetupKey]: { ...previous, state: 'verified' } });
        if (stored !== 'saved') return stored === 'failed' ? failed() : conflict();
      } else {
        const fresh = await readScopedBooking(reference.data, auth.user.id);
        if (!fresh || !isDeepStrictEqual(fresh.row, row)) return conflict();
      }
      return respond({ outcome: 'card_setup_verified', cardSetup: { status: 'test_verified' } });
    }
    let patch: Record<string, unknown>;
    let result: Record<string, unknown>;
    if (input.action === 'propose') {
      // An attempt without a provider ID may still have reached Stripe.
      // Leave both the quote and its evidence intact until that hold is reconciled.
      if (Object.prototype.hasOwnProperty.call(context, holdAttemptKey)) return respond({
        error: 'The earlier card hold must be reconciled before replacing this quote.',
        code: 'booking_hold_needs_review',
      }, 409);
      const proposal = planOperationalProposal(context, input, randomUUID(), auth.user.id, now);
      if (!proposal) return respond({ error: 'Choose a valid time and minutes within the quote limits.' }, 400);
      const { suggestion, offer, workflow } = proposal;
      const check = await withTimeout(checkVisitReservation(db, { reference: reference.data,
        date: suggestion.date, window: suggestion, now, driveMinutes: suggestion.driveMinutes, suggesting: true }),
      TIMEOUT_LIMITS.DATABASE, 'Check operational proposal slot');
      if (!check.ok) return check.status === 503 ? failed() : conflict();
      const { operationalBookingAlternate: _previousAlternate, operationalPreBookingCard: _oldCard, operationalPreBookingStripeCard: _oldStripe,
          [operationalBookedStripeTestCardKey]: _oldBookedStripe, [ordinarySetupKey]: _oldOrdinaryCard, [ordinaryAcceptanceKey]: _oldOrdinaryAcceptance, [ordinaryLiveSetupKey]: _oldLiveCard,
          [ordinaryBookedLiveCardKey]: _oldLiveAssociation, [visitTotalReviewTermsKey]: _oldReviewTerms,
          [holdConsentKey]: _oldHoldConsent, [ordinaryLiveBookingHoldConsentKey]: _oldLiveHoldConsent, ...prior } = context;
      patch = { intake_context: { ...prior, workflow, timeSuggestion: suggestion, operationalBookingOffer: {
        offer, routeCheck: check.routeCheck }, ...protectedVisitNoticePatch(context, 'quote_ready', workflow.revision) } };
      result = { proposed: true, revision: workflow.revision, suggestionId: suggestion.id };
    } else {
      const proposal = readOperationalProposal(context, now);
      if (!proposal || input.suggestionId !== proposal.suggestion.id) return conflict();
      const { suggestion, offer } = proposal;
      const workflow = { ...context.workflow, revision: input.revision + 1 };
      if (accepting) {
        const liveReservation = !exact && !ordinary && bookingCardSetupRequired()
          && ordinaryVerifiedCardReservationEnabled(settings.origin);
        if ((totalReview && !liveReservation)
          || (liveReservation && ordinaryTotalReviewReservationEnabled(settings.origin) !== totalReview)) return conflict();
        if (ordinary || (!liveReservation && ordinaryCardSetupUnavailable(Boolean(exact)))) return cardSetupUnavailable();
        const liveHoldRequiredForSlot = hasUnresolvedOrdinaryLiveBookingHold(context)
          || (liveReservation && ordinaryLiveHoldReservationEnabled());
        if (liveHoldRequiredForSlot && (!liveReservation || !totalReview || !ordinaryLiveHoldReservationEnabled()
          || /[?#]/.test(request.url))) return liveHoldRequired();
        const binding = { visitId: reference.data, userId: auth.user.id,
          suggestionId: suggestion.id, revision: offer.approvalRevision };
        const stripeCard = stripe ? readSavedOperationalPreBookingStripeTest(binding, context.operationalPreBookingStripeCard, stripe.lane) : null;
        const verified = stripe ? stripeCard?.state === 'verified' : hasOfflinePreBookingCard(binding, context.operationalPreBookingCard);
        const cardRequired = () => respond({ error: 'Card setup is required before you can book.', code: 'card_setup_required' }, 428);
        let liveCardProof: Awaited<ReturnType<typeof ordinaryLiveCardProofForReservation>> = null;
        if (liveReservation) {
          if (context[ordinaryLiveSetupKey] === undefined) return cardRequired();
          const quota = await checkRateLimit('ordinary-live-card-reservation:' + auth.user.id,
            { maxAttempts: 5, windowSeconds: 60 }, 'check card before reservation', { denyWhenUnavailable: true });
          if (quota.unavailable) return failed();
          if (!quota.allowed) return respond({ error: 'Too many booking attempts. Try again shortly.' }, 429);
          if (totalReview) {
            liveCardProof = await ordinaryLiveCardProofForReservation(binding, context);
            if (!liveCardProof) return cardRequired();
          } else if (!await ordinaryLiveCardReadyForReservation(binding, context)) return cardRequired();
          if (!ordinaryVerifiedCardReservationEnabled(settings.origin) || !readOperationalProposal(context, Date.now())) return conflict();
        } else if (bookingCardSetupRequired() && !verified) return cardRequired();
        if (stripe?.lane === 'hosted-preview') {
          if (stripeCard?.state !== 'verified') return cardRequired();
          // A saved success is not enough: a card could have been detached
          // since setup. Read provider evidence again before checking or
          // reserving the slot. No payment or authorization is created.
          const current = await readOperationalPreBookingStripeTest(binding, stripeCard.sessionId, stripe.lane);
          if (!verifiedOperationalPreBookingStripeTest(binding, stripeCard.sessionId, current, stripe.lane)) return cardRequired();
          if (!readOperationalProposal(context, Date.now())) return conflict();
        }
        const holdScope = liveHoldRequiredForSlot && liveCardProof ? {
          visitId: reference.data, userId: auth.user.id, proposalId: suggestion.id, quoteRevision: offer.approvalRevision,
          startsAtMs: Date.parse(suggestion.start), context, freshLiveCard: liveCardProof,
        } : null;
        const held = holdScope ? await readOrdinaryStripeLiveBookingHold({
          origin: settings.origin, ownerId: settings.ownerId,
          currentBooking: { visitId: holdScope.visitId, userId: holdScope.userId, proposalId: holdScope.proposalId,
            quoteRevision: holdScope.quoteRevision, startsAtMs: holdScope.startsAtMs, card: holdScope.freshLiveCard },
          savedAttempt: context[ordinaryLiveBookingHoldAttemptKey], savedConsent: context[ordinaryLiveBookingHoldConsentKey],
          savedDispatch: context[ordinaryLiveBookingHoldDispatchKey],
        }) : null;
        const exactHoldStillActive = () => Boolean(holdScope && ordinaryLiveHoldReservationEnabled()
          && readOrdinaryLiveBookingHoldForReservation({ ...holdScope, providerHold: held, now: Date.now() }));
        if (liveHoldRequiredForSlot && !exactHoldStillActive()) return liveHoldRequired();
        const acceptedAt = liveReservation || stripe?.lane === 'hosted-preview' ? Date.now() : now;
        const check = await withTimeout(checkVisitReservation(db, { reference: reference.data,
          date: suggestion.date, window: suggestion, now: acceptedAt, driveMinutes: suggestion.driveMinutes }),
        TIMEOUT_LIMITS.DATABASE, 'Recheck operational booking slot');
        if (!check.ok) return check.status === 503 ? failed() : conflict();
        if (!sameOperationalBookingRoute(proposal.routeCheck, check.routeCheck)
          || (liveReservation && (!ordinaryVerifiedCardReservationEnabled(settings.origin)
            || ordinaryTotalReviewReservationEnabled(settings.origin) !== totalReview))) return conflict();
        // Check again after the asynchronous slot lookup; the CAS below keeps
        // the held quote/card/expiry bound to the same single reservation.
        if ((liveReservation && ordinaryLiveHoldReservationEnabled() !== liveHoldRequiredForSlot)
          || (liveHoldRequiredForSlot && !exactHoldStillActive())) return liveHoldRequired();
        const agreement = operationalBookingAgreement(offer, randomUUID(), auth.user.id, acceptedAt);
        if (!agreement) return failed();
        const fictionalHoldProof = fictionalHold && fictionalHoldBookingAllowed(local, saved)
          ? planFictionalBookingHold({ visitId: reference.data, userId: auth.user.id, proposalId: suggestion.id,
            quoteRevision: offer.approvalRevision, startsAtMs: Date.parse(suggestion.start) }, Date.parse(suggestion.end), acceptedAt) : null;
        if (fictionalHold && (!fictionalHoldProof || !verified || Object.prototype.hasOwnProperty.call(context, holdConsentKey)
          || Object.prototype.hasOwnProperty.call(context, holdAttemptKey))) return conflict();
        const bookedStripe = stripe ? associateOperationalBookedStripeTestCard({
          visitId: reference.data, userId: auth.user.id, bookingId: suggestion.id, agreementId: agreement.agreementId,
          approvalRevision: agreement.approvalRevision, rateVersion: agreement.rates.version,
        }, context.operationalPreBookingStripeCard, stripe.lane) : null;
        if (stripe && !bookedStripe) return conflict();
        const reviewTerms = totalReview ? savedVisitTotalReviewTerms.parse({
          version: visitTotalReviewTermsVersion, visitId: reference.data, userId: auth.user.id, bookingId: suggestion.id,
          agreementId: agreement.agreementId, approvalRevision: agreement.approvalRevision,
          rateVersion: agreement.rates.version, acceptedAt: agreement.consentedAt,
        }) : null;
        const bookedLiveCard = reviewTerms ? bindOrdinaryBookedLiveCard(reviewTerms, liveCardProof) : null;
        if (reviewTerms && !bookedLiveCard) return cardRequired();
        workflow.state = 'accepted';
        workflow.events = [...workflow.events, { state: 'accepted', at: new Date(acceptedAt).toISOString(), actor: auth.user.id }];
        const { operationalPreBookingCard: _usedCard, operationalPreBookingStripeCard: _usedStripe,
            [operationalBookedStripeTestCardKey]: _oldBookedStripe, [ordinarySetupKey]: _oldOrdinaryCard, [ordinaryAcceptanceKey]: _oldOrdinaryAcceptance, [ordinaryLiveSetupKey]: _oldLiveCard,
          [ordinaryBookedLiveCardKey]: _oldLiveAssociation, [visitTotalReviewTermsKey]: _oldReviewTerms, ...prior } = context;
        patch = { intake_context: { ...prior, workflow, timeSuggestion: { ...suggestion, reply: 'works' },
          operationalBookingOffer: null, customerBookedSuggestionId: suggestion.id, billingApprovalRevision: offer.approvalRevision,
          meteredBillingOffer: offer, meteredBillingConsentHistory: [agreement],
          ...(bookedStripe ? { [operationalBookedStripeTestCardKey]: bookedStripe } : {}),
          ...(fictionalHoldProof ?? {}),
          ...(reviewTerms && bookedLiveCard ? { [visitTotalReviewTermsKey]: reviewTerms, [ordinaryBookedLiveCardKey]: bookedLiveCard } : {}),
          operationalBookingPaymentMode: reviewTerms ? customerApprovedCheckoutMode : 'no_charge', ...protectedVisitNoticePatch(context, 'booked', workflow.revision) },
        visit_scheduled_start: suggestion.start, visit_scheduled_end: suggestion.end, visit_route_check: check.routeCheck };
      } else if (input.action === 'decline') {
        if (Object.prototype.hasOwnProperty.call(context, holdAttemptKey)) return respond({
          error: 'The earlier card hold must be reconciled before changing this quote.',
          code: 'booking_hold_needs_review',
        }, 409);
        const alternate = input.alternate;
        if (alternate && !buildVisitWindow(alternate.date, alternate.time, MIN_VISIT_RESERVATION_MINUTES, now)) {
          return respond({ error: 'Choose a valid future date and time (Eastern).' }, 400);
        }
        const { operationalBookingAlternate: _previousAlternate, operationalPreBookingCard: _oldCard, operationalPreBookingStripeCard: _oldStripe,
          [operationalBookedStripeTestCardKey]: _oldBookedStripe, [ordinarySetupKey]: _oldOrdinaryCard, [ordinaryAcceptanceKey]: _oldOrdinaryAcceptance, [ordinaryLiveSetupKey]: _oldLiveCard,
          [ordinaryBookedLiveCardKey]: _oldLiveAssociation, [visitTotalReviewTermsKey]: _oldReviewTerms, ...prior } = context;
        patch = { intake_context: { ...prior, workflow,
          timeSuggestion: { ...suggestion, reply: 'different' }, operationalBookingOffer: null,
          ...(alternate ? { operationalBookingAlternate: { ...alternate, suggestionId: suggestion.id, revision: workflow.revision } } : {}) } };
      } else return unavailable();
      result = { booked: accepting, revision: workflow.revision,
        ...(input.action === 'decline' && input.alternate ? { alternateRequested: true } : {}) };
    }
    const noticeEvent = input.action === 'propose' ? 'quote_ready' : accepting ? 'booked' : null;
    const localNotice = noticeEvent && pin?.userId === row.user_id && row.email.endsWith('.invalid') ? pin : null;
    const written = await withTimeout(Promise.resolve(db.from('projects').update({ ...patch, updated_at: new Date().toISOString() })
      .eq('id', reference.data).eq('service', 'visit-request').eq('status', 'submitted').eq('user_id', row.user_id)
      .eq('email', row.email).eq('updated_at', row.updated_at).eq('intake_context', JSON.stringify(row.intake_context))
      .eq('intake_context->>requestMode', operationalVisitMode)
      .is('visit_scheduled_start', null).is('visit_scheduled_end', null).is('visit_change_request', null)
      .select(localNotice || totalReview || fictionalHold ? 'id,intake_context' : 'id').maybeSingle()), TIMEOUT_LIMITS.DATABASE, 'Save operational booking');
    if (written.error?.code === '23P01' || (written.error?.code === 'P0001' && [
      'visit_daily_capacity_exceeded', 'visit_route_check_stale', 'visit_travel_gap_too_short',
    ].includes(written.error.message))) return conflict();
    if (written.error) return failed();
    const committed = written.data as { id: string; intake_context?: unknown } | null;
    if (committed?.id !== reference.data || ((totalReview || fictionalHold) && !isDeepStrictEqual(committed.intake_context, patch.intake_context))) return conflict();
    if (localNotice && noticeEvent && typeof result.revision === 'number'
      && isDeepStrictEqual(committed.intake_context, patch.intake_context)
      && protectedVisitNoticeAtRevision(committed.intake_context, result.revision)?.event === noticeEvent) {
      const revision = result.revision;
      try {
        after(async () => {
          try {
            await simulateSavedOperationalBookingNotice({
              reference: localNotice.visitId, userId: localNotice.userId, ownerId: localNotice.ownerId,
              event: noticeEvent, revision,
            });
          } catch { /* already committed; a local test notice must not change the outcome */ }
        });
      } catch { /* already committed; scheduling is optional */ }
    }
    return respond({ ...result, charge: 'disabled' });
  } catch { return failed(); }
}
