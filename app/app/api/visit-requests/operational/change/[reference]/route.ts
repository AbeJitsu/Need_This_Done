import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { after, NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyAdmin, verifyAuth } from '@/lib/api-auth';
import { TIMEOUT_LIMITS, withTimeout } from '@/lib/api-timeout';
import { hasUnresolvedOrdinaryLiveBookingHold } from '@/lib/ordinary-live-booking-hold-gate';
import { ordinaryLiveBookingHoldReleaseEnabled } from '@/lib/ordinary-stripe-live-booking-hold';
import { readOrdinaryCancellationHoldRelease, releaseOrdinaryUnusedBookingHoldForCancellation } from '@/lib/ordinary-live-booking-hold-release';
import { customerApprovedCheckoutMode } from '@/lib/visit-payment-review';
import { hasUnresolvedOrdinaryPaidReschedule, ordinaryPaidRescheduleAcceptance, planOrdinaryPaidRescheduleReservation } from '@/lib/ordinary-paid-reschedule';
import { advanceOrdinaryPaidRescheduleSwap, ordinaryPaidRescheduleSwapEnabled } from '@/lib/ordinary-paid-reschedule-saga';
import { receiptRow } from '@/lib/operational-visit-receipt';
import { operationalTravelCancellationInput, operationalTravelCancellationSettings,
  planOperationalTravelCancellation, readOperationalTravelCancellationQuote } from '@/lib/operational-travel-cancellation';
import { checkRateLimit } from '@/lib/rate-limit';
import { ordinaryBookingHoldAttemptKey } from '@/lib/ordinary-visit-booking-hold';
import { operationalVisitMode, verifiedOperationalVisitEmail } from '@/lib/operational-visit-access';
import { operationalBookingAgreement, planOperationalProposal, sameOperationalBookingRoute } from '@/lib/operational-visit-booking';
import { operationalChangeFields, operationalChangeInput, operationalChangeRow, operationalReplacementDraft,
  operationalReschedulePreferenceKey, operationalVisitChangeSettings, readOperationalChange, readOperationalReplacement,
  readOperationalReschedulePreference, validOperationalReschedulePreference } from '@/lib/operational-visit-change';
import { testMeteredConsentHistory } from '@/lib/visit-billing-consent';
import { localOperationalChangeNoticeSettings, simulateSavedOperationalChangeNotice } from '@/lib/operational-clock-notice-simulation';
import { verifiedVisitTrackingEmail } from '@/lib/visit-tracking';
import { protectedVisitNoticeAtRevision, protectedVisitNoticePatch } from '@/lib/protected-visit-notice-intents';
import { readBoundedVisitJson } from '@/lib/read-small-visit-json';
import { getSupabaseAdmin } from '@/lib/supabase';
import { matchesVisitRequestPilotOrigin } from '@/lib/visit-request-pilot';
import { checkVisitReservation } from '@/lib/visit-reservation-check';

export const dynamic = 'force-dynamic';
const respond = (body: object, status = 200) => NextResponse.json(body, { status, headers: {
  'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow',
} });
const unavailable = () => respond({ error: 'Appointment change unavailable.' }, 404);
const conflict = () => respond({ error: 'The appointment or availability changed. Refresh before trying again.' }, 409);
// Separately gated from requesting a plain cancellation. Until a complete
// paid replacement transaction is available, this never frees the old slot.
const mayOfferPaidReschedule = (origin: string) =>
  process.env.CALMER_ORDINARY_PAID_RESCHEDULE_ENABLED === 'true' && ordinaryPaidRescheduleSwapEnabled(origin);
const paidReplacementInput = ordinaryPaidRescheduleAcceptance.extend({
  operation: z.enum(['continue', 'check', 'verify_with_bank', 'reserve']),
}).strict();
const failed = () => respond({ error: 'Could not verify the appointment change. Refresh before trying again.' }, 503);
type Params = { params: Promise<{ reference: string }> };

async function handlePaidReplacement(reference: string, config: { ownerId: string; origin: string },
  input: z.infer<typeof paidReplacementInput>) {
  if (!mayOfferPaidReschedule(config.origin)) return unavailable();
  const auth = await verifyAuth();
  if (auth.error || auth.user.id === config.ownerId) return unavailable();
  const email = verifiedOperationalVisitEmail(auth.user);
  if (!email) return unavailable();
  const quota = await checkRateLimit('ordinary-paid-reschedule:' + auth.user.id, { maxAttempts: 8, windowSeconds: 60 },
    'paid appointment change', { denyWhenUnavailable: true });
  if (quota.unavailable) return failed();
  if (!quota.allowed) return respond({ error: 'Try again shortly.' }, 429);
  const owned = async () => {
    if (!mayOfferPaidReschedule(config.origin)) return null;
    const entry = await read(reference, auth.user.id);
    return entry?.row.email === email && entry.row.intake_context.operationalBookingPaymentMode === customerApprovedCheckoutMode ? entry : null;
  };
  const original = await owned();
  if (!original) return unavailable();
  const { db } = original;
  const principal = { ...config, customerId: auth.user.id };
  const { operation, ...exact } = input;
  const readCurrent = async () => (await owned())?.row ?? null;
  const persist = async (current: typeof original.row, patch: Record<string, unknown>) => {
    if (!mayOfferPaidReschedule(config.origin)) return null;
    let update = db.from('projects').update({ ...patch, updated_at: new Date().toISOString() })
      .eq('id', reference).eq('service', 'visit-request').eq('status', 'submitted').eq('user_id', auth.user.id)
      .eq('email', email).eq('intake_context->>requestMode', operationalVisitMode).eq('updated_at', current.updated_at)
      .eq('intake_context', JSON.stringify(current.intake_context))
      .eq('visit_scheduled_start', current.visit_scheduled_start).eq('visit_scheduled_end', current.visit_scheduled_end)
      .gt('visit_scheduled_start', new Date().toISOString());
    update = current.visit_change_request === null ? update.is('visit_change_request', null)
      : update.eq('visit_change_request', JSON.stringify(current.visit_change_request));
    const result = await withTimeout(Promise.resolve(update.select(operationalChangeFields).maybeSingle()),
      TIMEOUT_LIMITS.DATABASE, 'Save paid appointment change against original reservation');
    if (result.error) return null;
    return result.data;
  };
  const compareAndSave = async (current: typeof original.row, next: typeof original.row.intake_context) => {
    const saved = await persist(current, { intake_context: next });
    return Boolean(saved?.id === current.id && saved.user_id === current.user_id && saved.email === email
      && saved.visit_scheduled_start === current.visit_scheduled_start && saved.visit_scheduled_end === current.visit_scheduled_end
      && isDeepStrictEqual(saved.visit_change_request, current.visit_change_request) && isDeepStrictEqual(saved.intake_context, next));
  };
  const current = readOperationalChange(original.row, Date.now());
  const replacement = current && readOperationalReplacement(current, Date.now());
  if (!current || !replacement || current.workflow.revision !== exact.revision || current.pending?.id !== exact.changeId
    || current.pending.kind !== 'reschedule' || replacement.suggestion.id !== exact.suggestionId) return conflict();
  const checkSlot = () => withTimeout(checkVisitReservation(db, { reference, date: replacement.suggestion.date,
    window: replacement.suggestion, now: Date.now(), driveMinutes: replacement.suggestion.driveMinutes }),
  TIMEOUT_LIMITS.DATABASE, 'Check the exact proposed replacement before moving the reservation');
  // Never start a hold swap for a known-invalid destination slot.
  if (operation === 'continue') {
    const available = await checkSlot();
    if (!available.ok || !sameOperationalBookingRoute(replacement.routeCheck, available.routeCheck)) return conflict();
  }
  const result = await advanceOrdinaryPaidRescheduleSwap(original.row, principal, exact,
    operation === 'reserve' ? 'check' : operation, { readCurrent, compareAndSave });
  if (result.outcome === 'swap_unavailable') return unavailable();
  if (result.outcome === 'swap_record_changed') return conflict();
  if (result.outcome === 'verify_live_hold_with_bank') return respond(result);
  if (result.outcome !== 'ready_to_reserve') {
    return respond({ outcome: result.outcome, revision: input.revision, reservationUnchanged: true });
  }
  if (operation !== 'reserve') return respond({ outcome: result.outcome, revision: input.revision, reservationUnchanged: true });
  const available = await checkSlot();
  const latest = await readCurrent();
  if (!available.ok || !latest || !isDeepStrictEqual(latest, result.row)) return conflict();
  const plan = planOrdinaryPaidRescheduleReservation(latest, principal, exact, Date.now(),
    result.providerHold, available.routeCheck, randomUUID());
  if (!plan) return conflict();
  const saved = await persist(latest, plan);
  if (!saved || saved.id !== reference || saved.user_id !== auth.user.id || saved.email !== email
    || saved.visit_scheduled_start === null || saved.visit_scheduled_end === null
    || Date.parse(saved.visit_scheduled_start) !== Date.parse(plan.visit_scheduled_start)
    || Date.parse(saved.visit_scheduled_end) !== Date.parse(plan.visit_scheduled_end)
    || saved.visit_change_request !== null || !isDeepStrictEqual(saved.intake_context, plan.intake_context)) return conflict();
  return respond({ outcome: 'rescheduled', revision: input.revision + 1, charge: 'disabled' });
}

async function readTravel(reference: string, customerId: string, verifiedEmail: string) {
  const db = getSupabaseAdmin();
  const loaded = await withTimeout(Promise.resolve(db.from('projects').select(operationalChangeFields)
    .eq('id', reference).eq('service', 'visit-request').eq('status', 'submitted')
    .eq('user_id', customerId).eq('email', verifiedEmail).eq('intake_context->>requestMode', operationalVisitMode)
    .is('visit_change_request', null).maybeSingle()), TIMEOUT_LIMITS.DATABASE, 'Read exact travel cancellation');
  if (loaded.error) throw new Error('Travel cancellation unavailable');
  const parsed = receiptRow.safeParse(loaded.data);
  return parsed.success && parsed.data.id === reference && parsed.data.user_id === customerId && parsed.data.email === verifiedEmail
    ? { db, row: parsed.data } : null;
}

async function postTravelCancellation(reference: string, config: { ownerId: string; origin: string },
  input: z.infer<typeof operationalTravelCancellationInput>) {
  if (!isDeepStrictEqual(config, operationalTravelCancellationSettings())) return unavailable();
  const auth = await verifyAuth();
  if (auth.error || auth.user.id === config.ownerId) return unavailable();
  const email = verifiedOperationalVisitEmail(auth.user);
  if (!email) return unavailable();
  const minute = await checkRateLimit('ordinary-travel-cancel:' + auth.user.id, { maxAttempts: 6, windowSeconds: 60 },
    'travel cancellation', { denyWhenUnavailable: true });
  if (minute.unavailable) return failed();
  if (!minute.allowed) return respond({ error: 'Try again shortly.' }, 429);
  const saved = await readTravel(reference, auth.user.id, email);
  if (!saved) return unavailable();
  const now = Date.now();
  const plan = planOperationalTravelCancellation(saved.row, { ...config, reference, customerId: auth.user.id, verifiedEmail: email }, input, now);
  if (!plan || !isDeepStrictEqual(config, operationalTravelCancellationSettings())) return conflict();
  const row = saved.row;
  const data = await withTimeout(Promise.resolve(saved.db.from('projects').update({
    intake_context: plan.next, updated_at: new Date(now).toISOString(),
    visit_scheduled_start: null, visit_scheduled_end: null, visit_route_check: null,
  }).eq('id', row.id).eq('service', 'visit-request').eq('status', 'submitted')
    .eq('user_id', row.user_id).eq('email', row.email).eq('updated_at', row.updated_at)
    .eq('intake_context->>requestMode', operationalVisitMode).eq('intake_context', JSON.stringify(row.intake_context))
    .eq('visit_scheduled_start', row.visit_scheduled_start).eq('visit_scheduled_end', row.visit_scheduled_end)
    .is('visit_change_request', null).select(operationalChangeFields).maybeSingle()),
  TIMEOUT_LIMITS.DATABASE, 'Save travel cancellation without charging');
  if (data.error) return failed();
  const written = data.data;
  return written?.id === row.id && written.user_id === row.user_id && written.email === row.email
    && written.visit_scheduled_start === null && written.visit_scheduled_end === null
    && written.visit_change_request === null && isDeepStrictEqual(written.intake_context, plan.next)
    ? respond(plan.view) : conflict();
}

async function read(reference: string, customerId?: string) {
  const db = getSupabaseAdmin();
  const query = db.from('projects').select(operationalChangeFields)
    .eq('id', reference).eq('service', 'visit-request').eq('status', 'submitted')
    .eq('intake_context->>requestMode', operationalVisitMode);
  if (customerId) query.eq('user_id', customerId);
  const loaded = await withTimeout(Promise.resolve(query.maybeSingle()), TIMEOUT_LIMITS.DATABASE, 'Read ordinary appointment change');
  if (loaded.error) throw new Error('Could not read appointment.');
  const row = operationalChangeRow.safeParse(loaded.data);
  if (!row.success || row.data.id !== reference || (customerId && row.data.user_id !== customerId)) return null;
  return { db, row: row.data };
}

function changeEmail(user: Parameters<typeof verifiedOperationalVisitEmail>[0], local: boolean) {
  const email = local ? verifiedVisitTrackingEmail(user) : verifiedOperationalVisitEmail(user);
  return local && !email?.endsWith('.invalid') ? null : email;
}

export async function GET(request: Request, { params }: Params) {
  const local = localOperationalChangeNoticeSettings();
  const config = local ?? operationalVisitChangeSettings();
  if (!config) return unavailable();
  try {
    const url = new URL(request.url);
    if (url.origin !== config.origin || url.search || ![null, 'same-origin', 'none'].includes(request.headers.get('sec-fetch-site'))) return unavailable();
    const reference = z.uuid().safeParse((await params).reference);
    if (!reference.success || (local && reference.data !== local.visitId)) return unavailable();
    const auth = await verifyAuth();
    if (auth.error || auth.user.id === config.ownerId || (local && local.userId !== auth.user.id)) return unavailable();
    const email = changeEmail(auth.user, Boolean(local));
    if (!email) return unavailable();
    if (!local && isDeepStrictEqual(config, operationalTravelCancellationSettings())) {
      const traveling = await readTravel(reference.data, auth.user.id, email);
      const quote = traveling && readOperationalTravelCancellationQuote(traveling.row, {
        ...config, reference: reference.data, customerId: auth.user.id, verifiedEmail: email,
      }, Date.now());
      if (quote) return respond({ outcome: 'travel_cancellation_quote', ...quote.quote, charge: 'not_collected' });
    }
    const loaded = await read(reference.data, auth.user.id);
    if (!loaded || loaded.row.email !== email) return unavailable();
    const now = Date.now();
    const saved = readOperationalChange(loaded.row, now);
    if (!saved || (local && (loaded.row.intake_context.operationalHostedCardTestFixture === true
      || loaded.row.intake_context.operationalOrdinaryCardTestEligible === true))) return unavailable();
    const paidAppointment = saved.context.operationalBookingPaymentMode === customerApprovedCheckoutMode;
    const cancelOnly = paidAppointment && !mayOfferPaidReschedule(config.origin);
    if (paidAppointment && (local || !ordinaryLiveBookingHoldReleaseEnabled(config.origin)
      || !hasUnresolvedOrdinaryLiveBookingHold(saved.context) || (cancelOnly && saved.pending?.kind === 'reschedule'))) return unavailable();
    const replacement = cancelOnly ? null : readOperationalReplacement(saved, now);
    const preferred = readOperationalReschedulePreference(saved);
    return respond({ ...(cancelOnly ? { cancelOnly: true } : paidAppointment ? { paidReplacement: true,
      ...(hasUnresolvedOrdinaryPaidReschedule(saved.context) ? { swapInProgress: true } : {}) } : {}), revision: saved.workflow.revision, startsAt: saved.current.start, endsAt: saved.current.end,
      pending: saved.pending && { id: saved.pending.id, kind: saved.pending.kind, ...(preferred ? { preferred } : {}) },
      replacement: replacement && { id: replacement.suggestion.id, startsAt: replacement.offer.startsAt,
        endsAt: replacement.offer.endsAt, rates: replacement.offer.rates, estimateMinutes: replacement.offer.estimateMinutes,
        capMinutes: replacement.offer.capMinutes }, charge: 'disabled' });
  } catch { return failed(); }
}

export async function POST(request: Request, { params }: Params) {
  const local = localOperationalChangeNoticeSettings();
  const config = local ?? operationalVisitChangeSettings();
  if (!config || !matchesVisitRequestPilotOrigin(request, config.origin)) return unavailable();
  if (request.headers.get('content-type')?.split(';')[0]?.trim() !== 'application/json') return respond({ error: 'JSON is required.' }, 415);
  try {
    const reference = z.uuid().safeParse((await params).reference);
    if (!reference.success || (local && reference.data !== local.visitId)) return unavailable();
    const body = await readBoundedVisitJson(request, 1024);
    if (!body.ok) return respond({ error: body.error }, body.status);
    const travel = operationalTravelCancellationInput.safeParse(body.data);
    if (travel.success) return local || /[?#]/.test(request.url) ? unavailable() : await postTravelCancellation(reference.data, config, travel.data);
    const paid = paidReplacementInput.safeParse(body.data);
    if (paid.success) return local || /[?#]/.test(request.url) ? unavailable() : await handlePaidReplacement(reference.data, config, paid.data);
    const parsed = operationalChangeInput.safeParse(body.data);
    if (!parsed.success) return respond({ error: 'Invalid appointment change.' }, 400);
    const input = parsed.data;
    const isOwner = input.action === 'suggest' || input.action === 'cancel' || input.action === 'dismiss'
      || input.action === 'cancel_before_departure';
    const auth = isOwner ? await verifyAdmin() : await verifyAuth();
    if (auth.error || (isOwner ? auth.user.id !== config.ownerId : auth.user.id === config.ownerId)) return unavailable();
    if (local && !isOwner && auth.user.id !== local.userId) return unavailable();
    const email = isOwner ? null : changeEmail(auth.user, Boolean(local));
    if (!isOwner && !email) return unavailable();
    const loaded = await read(reference.data, isOwner ? undefined : auth.user.id);
    if (!loaded || (!isOwner && loaded.row.email !== email) || loaded.row.user_id === config.ownerId) return unavailable();
    const { db } = loaded;
    let row = loaded.row;
    if (local && (row.user_id !== local.userId || !row.email.endsWith('.invalid')
      || row.intake_context.operationalHostedCardTestFixture === true
      || row.intake_context.operationalOrdinaryCardTestEligible === true)) return unavailable();
    let now = Date.now();
    let saved = readOperationalChange(row, now);
    if (!saved || saved.workflow.revision !== input.revision) return conflict();
    const paidMode = saved.context.operationalBookingPaymentMode === customerApprovedCheckoutMode;
    if (hasUnresolvedOrdinaryPaidReschedule(saved.context)) return conflict();
    const cancellation = input.action === 'cancel' || input.action === 'cancel_before_departure';
    const canOfferPaidTime = mayOfferPaidReschedule(config.origin)
      && ((input.action === 'request' && input.kind === 'reschedule') || input.action === 'suggest'
        || input.action === 'keep_original' || input.action === 'dismiss');
    if (paidMode && (local || !ordinaryLiveBookingHoldReleaseEnabled(config.origin) || !hasUnresolvedOrdinaryLiveBookingHold(saved.context)
      || (!cancellation && !canOfferPaidTime && !(input.action === 'request' && input.kind === 'cancel')))) return unavailable();
    // The no-charge acceptance cannot move a paid reservation.
    if (paidMode && input.action === 'replace') return unavailable();
    const canHandleHold = { authenticatedOwnerId: auth.user.id, ownerId: config.ownerId, origin: config.origin };
    if (paidMode && cancellation) {
      const readCurrent = async () => {
        const next = await read(row.id, row.user_id);
        return next?.row.email === row.email ? next.row : null;
      };
      const released = await releaseOrdinaryUnusedBookingHoldForCancellation(row, canHandleHold, input, {
        readCurrent,
        async compareAndSave(current, next) {
          let query = db.from('projects').update({ intake_context: next, updated_at: new Date().toISOString() })
            .eq('id', current.id).eq('user_id', current.user_id).eq('email', current.email)
            .eq('service', 'visit-request').eq('status', 'submitted').eq('updated_at', current.updated_at)
            .eq('intake_context->>requestMode', operationalVisitMode).eq('intake_context', JSON.stringify(current.intake_context))
            .eq('visit_scheduled_start', current.visit_scheduled_start).eq('visit_scheduled_end', current.visit_scheduled_end)
            .gt('visit_scheduled_start', new Date().toISOString());
          query = current.visit_change_request === null ? query.is('visit_change_request', null)
            : query.eq('visit_change_request', JSON.stringify(current.visit_change_request));
          const written = await withTimeout(Promise.resolve(query.select('id,intake_context').maybeSingle()),
            TIMEOUT_LIMITS.DATABASE, 'Record scoped booking-hold release');
          return !written.error && written.data?.id === current.id && isDeepStrictEqual(written.data.intake_context, next);
        },
      });
      if (released.outcome !== 'released_without_charge') return respond({
        error: 'The card hold release could not be verified. The appointment is unchanged.', code: 'booking_hold_needs_review',
      }, 409);
      const refreshed = await readCurrent();
      if (!refreshed || !isDeepStrictEqual(refreshed, released.row)) return conflict();
      row = refreshed;
      now = Date.now();
      saved = readOperationalChange(row, now);
      if (!saved || saved.workflow.revision !== input.revision
        || !readOrdinaryCancellationHoldRelease(row, canHandleHold, input, now)) return conflict();
    }
    const at = new Date(now).toISOString();
    const workflow = { ...saved.workflow, revision: saved.workflow.revision + 1 };
    const context: Record<string, unknown> = { ...saved.context, workflow };
    let pending = saved.pending;
    const patch: Record<string, unknown> = {};
    let outcome: string;
    if (input.action === 'request') {
      if (pending) return conflict();
      if (input.preferred && !validOperationalReschedulePreference(input.preferred, saved.current.start, now)) {
        return respond({ error: 'Choose a different future date and time (Eastern).' }, 400);
      }
      pending = { id: randomUUID(), kind: input.kind, requestedAt: at };
      delete context[operationalReschedulePreferenceKey];
      if (input.preferred) context[operationalReschedulePreferenceKey] = { changeId: pending.id, ...input.preferred };
      outcome = 'requested';
    } else if (input.action === 'cancel' || input.action === 'cancel_before_departure') {
      if (input.action === 'cancel' ? pending?.kind !== 'cancel' || input.changeId !== pending.id : pending !== null) return conflict();
      if ((!paidMode && hasUnresolvedOrdinaryLiveBookingHold(saved.context)) || [ordinaryBookingHoldAttemptKey, 'operationalOrdinaryStripeTestHoldDispatch'].some(key =>
        Object.prototype.hasOwnProperty.call(saved.context, key))) return respond({
        error: 'Review the existing card hold before canceling this appointment.', code: 'booking_hold_needs_review',
      }, 409);
      workflow.state = 'canceled';
      workflow.events = [...workflow.events, { state: 'canceled', at, actor: auth.user.id }];
      Object.assign(context, protectedVisitNoticePatch(saved.context, 'canceled', workflow.revision));
      if (protectedVisitNoticeAtRevision(context, workflow.revision)?.event !== 'canceled') return conflict();
      context.operationalVisitReplacement = null;
      Object.assign(patch, { visit_scheduled_start: null, visit_scheduled_end: null, visit_route_check: null });
      pending = null;
      outcome = 'canceled';
    } else {
      if (!pending || input.changeId !== pending.id) return conflict();
      if (input.action === 'suggest') {
        if (pending.kind !== 'reschedule') return conflict();
        const draft = operationalReplacementDraft(saved);
        const proposal = draft && planOperationalProposal(draft, { ...input, action: 'propose' }, randomUUID(), auth.user.id, now);
        if (!proposal || proposal.suggestion.start === saved.current.start) return conflict();
        const { suggestion, offer } = proposal;
        const check = await withTimeout(checkVisitReservation(db, { reference: row.id, date: suggestion.date, window: suggestion,
          now, driveMinutes: suggestion.driveMinutes, suggesting: true }), TIMEOUT_LIMITS.DATABASE, 'Check replacement availability');
        if (!check.ok) return check.status === 503 ? failed() : conflict();
        context.operationalVisitReplacement = { changeId: pending.id, suggestion, offer, routeCheck: check.routeCheck };
        Object.assign(context, protectedVisitNoticePatch(saved.context, 'replacement_offered', workflow.revision));
        outcome = 'replacement_offered';
      } else if (input.action === 'replace') {
        const candidate = readOperationalReplacement(saved, now);
        if (!candidate || candidate.suggestion.id !== input.suggestionId) return conflict();
        const { suggestion, offer } = candidate;
        const check = await withTimeout(checkVisitReservation(db, { reference: row.id, date: suggestion.date, window: suggestion,
          now, driveMinutes: suggestion.driveMinutes }), TIMEOUT_LIMITS.DATABASE, 'Recheck replacement availability');
        if (!check.ok) return check.status === 503 ? failed() : conflict();
        if (!sameOperationalBookingRoute(candidate.routeCheck, check.routeCheck)) return conflict();
        const agreement = operationalBookingAgreement(offer, randomUUID(), auth.user.id, now);
        if (!agreement) return failed();
        const history = testMeteredConsentHistory.safeParse([...saved.context.meteredBillingConsentHistory, agreement]);
        if (!history.success) return conflict();
        workflow.events = [...workflow.events, { state: 'accepted', at, actor: auth.user.id }];
        Object.assign(context, { operationalVisitReplacement: null, customerBookedSuggestionId: suggestion.id,
          timeSuggestion: { ...suggestion, reply: 'works' }, billingApprovalRevision: offer.approvalRevision, meteredBillingOffer: offer,
          meteredBillingConsentHistory: history.data, ...protectedVisitNoticePatch(saved.context, 'rescheduled', workflow.revision) });
        Object.assign(patch, { visit_scheduled_start: suggestion.start, visit_scheduled_end: suggestion.end, visit_route_check: check.routeCheck });
        pending = null;
        outcome = 'rescheduled';
      } else {
        if (input.action === 'keep_original' && readOperationalReplacement(saved, now)?.suggestion.id !== input.suggestionId) return conflict();
        context.operationalVisitReplacement = null;
        pending = null;
        outcome = 'original_unchanged';
      }
    }
    if (!pending) delete context[operationalReschedulePreferenceKey];
    let update = db.from('projects').update({ ...patch, intake_context: context, visit_change_request: pending, updated_at: at })
      .eq('id', row.id).eq('service', 'visit-request').eq('status', 'submitted').eq('user_id', row.user_id).eq('email', row.email)
      .eq('updated_at', row.updated_at).eq('intake_context', JSON.stringify(row.intake_context))
      .eq('intake_context->>requestMode', operationalVisitMode).eq('visit_scheduled_start', row.visit_scheduled_start)
      .eq('visit_scheduled_end', row.visit_scheduled_end).gt('visit_scheduled_start', at);
    update = row.visit_change_request === null ? update.is('visit_change_request', null)
      : update.eq('visit_change_request', JSON.stringify(row.visit_change_request));
    const written = await withTimeout(Promise.resolve(update.select(operationalChangeFields).maybeSingle()),
      TIMEOUT_LIMITS.DATABASE, 'Save ordinary appointment change');
    if (written.error?.code === '23P01' || (written.error?.code === 'P0001' && [
      'visit_daily_capacity_exceeded', 'visit_route_check_stale', 'visit_travel_gap_too_short',
    ].includes(written.error.message))) return conflict();
    if (written.error) return failed();
    if (!written.data) return conflict();
    const start = patch.visit_scheduled_start === undefined ? row.visit_scheduled_start : patch.visit_scheduled_start;
    const end = patch.visit_scheduled_end === undefined ? row.visit_scheduled_end : patch.visit_scheduled_end;
    const sameTime = (server: unknown, expected: unknown) => expected === null ? server === null
      : typeof server === 'string' && typeof expected === 'string' && Date.parse(server) === Date.parse(expected);
    if (written.data.id !== row.id || written.data.user_id !== row.user_id
      || !sameTime(written.data.visit_scheduled_start, start) || !sameTime(written.data.visit_scheduled_end, end)
      || !isDeepStrictEqual(written.data.intake_context, context) || !isDeepStrictEqual(written.data.visit_change_request, pending)) return failed();
    if (local && (outcome === 'replacement_offered' || outcome === 'rescheduled' || outcome === 'canceled')
      && written.data.email === row.email
      && protectedVisitNoticeAtRevision(written.data.intake_context, workflow.revision)?.event === outcome) {
      const event = outcome;
      try {
        after(async () => {
          try {
            await simulateSavedOperationalChangeNotice({
              reference: local.visitId, userId: local.userId, ownerId: local.ownerId, event, revision: workflow.revision,
            });
          } catch { /* a failed test notification does not undo a saved change */ }
        });
      } catch { /* the appointment change has already committed */ }
    }
    return respond({ outcome, revision: workflow.revision, charge: 'disabled' });
  } catch { return failed(); }
}
