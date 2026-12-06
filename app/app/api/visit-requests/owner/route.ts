import { isMeteredVisitRecord } from '@/lib/visit-pricing';
import { requestOnlyRehearsalMode } from '@/lib/visit-request';
import { randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyAdmin } from '@/lib/api-auth';
import { getSupabaseAdmin } from '@/lib/supabase';
import { isSameLocalVisitOrigin, visitBillingConsentTestEnabled, visitMeteredConsentTestEnabled, visitChangeRequestTestEnabled, visitRequestOnlyRehearsalEnabled, visitRequestTestEnabled } from '@/lib/visit-request-test-mode';
import { advanceTestVisit, availableVisitActions, workflowSchema, visitActions, type VisitState } from '@/lib/visit-workflow';
import { buildVisitWindow, MIN_VISIT_RESERVATION_MINUTES, MAX_DRIVE_MINUTES } from '@/lib/visit-scheduling';
import { checkVisitReservation, visitDayFull, visitWindowOverlap } from '@/lib/visit-reservation-check';
import { matchingTestMeteredConsent, matchingTestVisitConsent, prepareTestMeteredOffer, readTestMeteredOffer, savedTestVisitMeter, testMeteredQuoteMinutes, testVisitBillingOffer, type TestVisitConsent } from '@/lib/visit-billing-consent';
import { hasFakeVisitCardSetup, recordFakeVisitArrival, recordFakeVisitCardSetup, recordFakeVisitCheckout } from '@/lib/visit-fake-card-setup';
import { buildTestMeteredCheckout, buildTestVisitReceipt, readTestMeteredCheckout } from '@/lib/visit-test-receipt';
import { isVisitSandboxOrigin, matchVisitSandboxConsent, readVisitSandboxFixture } from '@/lib/visit-sandbox-scope';
import { settleRecordedVisitSandboxArrival, settleRecordedVisitSandboxCheckout, verifyRecordedVisitSandboxSetup } from '@/lib/visit-stripe-sandbox';
import { buildSuggestedVisitEstimate, proposedTravelMinutes, readTimeSuggestion } from '@/lib/visit-time-suggestion';
import { readPendingVisitChange } from '@/lib/visit-change-request';
import { issueTestTracking, issueTestVisitClaim } from '@/lib/visit-tracking';
import { visitClaimPrefix } from '@/lib/visit-link';
import { readVisitMeter, visitMeterActions } from '@/lib/visit-meter';
import { readVisitRating } from '@/lib/visit-feedback';
import { sendVisitTestNotifications, visitTestCanSimulateEmail, type VisitTestNotice } from '@/lib/visit-notifications';

export const dynamic = 'force-dynamic';
const response = (body: object, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
const needsSlot = (action: string) => action === 'accept_test' || action === 'reschedule_test' || action === 'suggest_time_test';
const actionSchema = z.object({ reference: z.string().uuid(), revision: z.number().int().nonnegative(), action: z.enum([...visitActions, 'revoke_tracking_test', 'reissue_claim_test', 'dismiss_change_test', 'suggest_time_test', 'meter_step_test', 'record_manual_follow_up_test', 'offer_booked_terms_test']), date: z.string().length(10).optional(), time: z.string().length(5).optional(), driveMinutes: z.number().int().min(0).max(MAX_DRIVE_MINUTES).optional(), changeId: z.uuid().optional(), meteredQuote: testMeteredQuoteMinutes.optional(), meterStep: z.enum(visitMeterActions).optional(), quotedTravelMinutes: proposedTravelMinutes.optional(), bookedTermsCaps: testMeteredQuoteMinutes.shape.capMinutes.optional() }).strict()
  .refine(({ action, quotedTravelMinutes }) => quotedTravelMinutes === undefined || action === 'suggest_time_test')
  .refine(({ action, changeId }) => action === 'dismiss_change_test' ? changeId !== undefined : changeId === undefined)
  .refine(({ action, date, time, driveMinutes }) => needsSlot(action) ? Boolean(date && time) : date === undefined && time === undefined && driveMinutes === undefined)
  .refine(({ action, meteredQuote }) => !meteredQuote || action === 'accept_test' || action === 'reschedule_test')
  .refine(({ action, bookedTermsCaps }) => (action === 'offer_booked_terms_test') === (bookedTermsCaps !== undefined))
  .refine(({ action, meterStep }) => (action === 'meter_step_test') === (meterStep !== undefined));

const followUpStamp = (value: unknown) => {
  const parsed = z.iso.datetime().safeParse(value);
  return parsed.success ? parsed.data : null;
};

function expiredTestInvitation(row: { email: string | null; user_id: string | null; visit_claim_digest: string | null; visit_claim_expires_at: string | null }) {
  return row.user_id === null && Boolean(row.visit_claim_digest && row.visit_claim_expires_at
    && Date.parse(row.visit_claim_expires_at) <= Date.now()) && visitTestCanSimulateEmail(row.email ?? '');
}

function bookedTermsSource(context: Record<string, unknown>, state: VisitState, row: {
  visit_scheduled_start: string | null; visit_scheduled_end: string | null; visit_change_request: unknown;
}, now: number) {
  const suggestion = readTimeSuggestion(context.timeSuggestion);
  if (state !== 'accepted' || !suggestion?.priceEstimate || suggestion.reply !== 'works'
    || context.customerBookedSuggestionId !== suggestion.id || context.billingArrivalClaim !== undefined
    || context.billingApprovalRevision !== undefined || context.meteredBillingOffer !== undefined
    || context.meteredBillingConsentHistory !== undefined || context.meteredVisitClock !== undefined
    || row.visit_change_request !== null || !row.visit_scheduled_start || !row.visit_scheduled_end
    || Date.parse(row.visit_scheduled_start) !== Date.parse(suggestion.start)
    || Date.parse(row.visit_scheduled_end) !== Date.parse(suggestion.end) || Date.parse(suggestion.start) <= now) return null;
  return { ...suggestion, priceEstimate: suggestion.priceEstimate };
}

export async function GET() {
  if (!visitRequestTestEnabled()) return response({ error: 'Test visits are unavailable.' }, 503);
  const auth = await verifyAdmin();
  if (auth.error) return auth.error;
  const fixtureId = process.env.VISIT_STRIPE_SANDBOX_VISIT_ID;
  const requestOnly = visitRequestOnlyRehearsalEnabled();
  const query = getSupabaseAdmin().from('projects').select('id,name,email,created_at,intake_context,visit_scheduled_start,visit_scheduled_end,user_id,visit_claim_digest,visit_claim_expires_at,visit_change_request').eq('service', 'visit-request');
  const scoped = requestOnly ? query.eq('intake_context->>requestMode', requestOnlyRehearsalMode) : query;
  const rows = await scoped.order('created_at', { ascending: false }).limit(100);
  if (rows.error) return response({ error: 'Could not load test visits.' }, 503);
  return response({ visits: (rows.data || []).flatMap<Record<string, unknown>>(row => {
    const c = row.intake_context;
    const parsed = workflowSchema.safeParse(c?.workflow);
    if (c?.kind !== 'visit_request' || !parsed.success) return [];
    if (c.requestMode === requestOnlyRehearsalMode) return [{
      reference: row.id, name: row.name, goals: c.goals, estimatedLaborCents: c.estimatedLaborCents,
      preferredDate: c.preferredDate, preferredBlock: c.preferredBlock, serviceZip: c.serviceZip,
      serviceAddress: null, scheduledStart: null, scheduledEnd: null, workflow: parsed.data, actions: [],
      requestOnly: true, replyEmail: row.email, estimatedMinutes: c.estimatedMinutes,
      manualFollowUpAt: followUpStamp(c.manualFollowUpAt),
      canRecordManualFollowUp: requestOnly && row.email?.endsWith('.invalid') === true,
    }];
    const metered = isMeteredVisitRecord(c);
    const sandboxPayment = fixtureId === row.id || typeof c.billingSandboxAgreement === 'string';
    const canQuoteMetered = visitMeteredConsentTestEnabled() && row.email?.endsWith('.invalid') === true && !sandboxPayment;
    const meteredOffer = canQuoteMetered ? readTestMeteredOffer(c, row.visit_scheduled_start, row.visit_scheduled_end) : null;
    const assent = parsed.data.state === 'accepted' && row.user_id && meteredOffer
      ? matchingTestMeteredConsent(c.meteredBillingConsentHistory, row.user_id, meteredOffer) : undefined;
    const history = savedTestVisitMeter.safeParse(c.meteredVisitClock);
    const nowMs = Date.now();
    const meter = assent && c.meteredVisitClock === undefined ? readVisitMeter([], nowMs)
      : assent && history.success && history.data.agreementId === assent.agreementId
        ? readVisitMeter(history.data.events, nowMs) : null;
    const verifiedCheckout = assent ? readTestMeteredCheckout(c.meteredCheckoutPreview, assent, meter) : null;
    const checkoutSummary = verifiedCheckout ? {
      outcome: verifiedCheckout.outcome, travelMinutes: verifiedCheckout.travelMinutes, onSiteMinutes: verifiedCheckout.onSiteMinutes,
      travelCents: verifiedCheckout.travelCents, onSiteCents: verifiedCheckout.onSiteCents, totalCents: verifiedCheckout.totalCents,
    } : null;
    const bookedByCustomer = typeof c.customerBookedSuggestionId === 'string';
    const bookedTermsEstimate = canQuoteMetered && row.user_id ? bookedTermsSource(c, parsed.data.state, row, nowMs)?.priceEstimate : undefined;
    const actions = availableVisitActions(parsed.data.state)
      .filter(action => !bookedByCustomer || action === 'cancel_test')
      .filter(action => !metered
      || (!['card_ready_test', 'arrive_test', 'checkout_test'].includes(action)
        && (!['accept_test', 'reschedule_test'].includes(action) || canQuoteMetered)
        && (c.meteredVisitClock === undefined || !['reschedule_test', 'cancel_test'].includes(action))));
    return [{ reference: row.id, name: row.name, goals: c.goals, estimatedLaborCents: metered || bookedByCustomer ? null : c.estimatedLaborCents,
      bookedByCustomer, bookedTermsEstimate, checkoutSummary, metered, canQuoteMetered, meteredOffer, meter: meter ? { ...meter, sampledAtMs: nowMs } : null, preferredDate: c.preferredDate, preferredBlock: c.preferredBlock, serviceZip: c.serviceZip, serviceAddress: c.serviceAddress || null, scheduledStart: row.visit_scheduled_start, scheduledEnd: row.visit_scheduled_end, workflow: parsed.data, feedback: visitBillingConsentTestEnabled() && (metered ? meter?.stage === 'checked_out' && verifiedCheckout : parsed.data.state === 'completed') ? readVisitRating(c.visitFeedback) : null, canRevokeTracking: typeof row.email === 'string' && row.email.endsWith('.invalid') && (c.tracking != null || c.arrivalTracking != null) && c.billingArrivalClaim === undefined, canReissueClaim: expiredTestInvitation(row), canSuggestTime: visitChangeRequestTestEnabled() && parsed.data.state === 'under_review' && row.email?.endsWith('.invalid'), suggestedTime: visitChangeRequestTestEnabled() && parsed.data.state === 'under_review' ? readTimeSuggestion(c.timeSuggestion) : null, pendingChange: visitChangeRequestTestEnabled() ? readPendingVisitChange(row.visit_change_request) : null, sandboxPayment, actions }];
  }) });
}
export async function POST(request: NextRequest) {
  if (!visitRequestTestEnabled()) return response({ error: 'Test visits are unavailable.' }, 503);
  const auth = await verifyAdmin();
  if (auth.error) return auth.error;
  try {
    if (!isSameLocalVisitOrigin(request)) return response({ error: 'Invalid request origin.' }, 403);
    const raw = await request.text();
    if (raw.length > 1024) return response({ error: 'Invalid request.' }, 400);
    const parsed = actionSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return response({ error: 'Invalid request.' }, 400);
    const { reference, revision, action, date, time, driveMinutes, changeId, meteredQuote, meterStep, quotedTravelMinutes, bookedTermsCaps } = parsed.data;
    const db = getSupabaseAdmin();
    const row = await db.from('projects').select('intake_context,email,user_id,visit_scheduled_start,visit_scheduled_end,visit_claim_digest,visit_claim_expires_at,visit_change_request').eq('id', reference).eq('service', 'visit-request').maybeSingle();
    if (row.error) return response({ error: 'Could not load test visit.' }, 503);
    const context = row.data?.intake_context;
    const workflow = workflowSchema.safeParse(context?.workflow);
    if (context?.kind !== 'visit_request' || !workflow.success) return response({ error: 'Visit unavailable.' }, 404);
    if (action === 'record_manual_follow_up_test') {
      if (!visitRequestOnlyRehearsalEnabled() || context.requestMode !== requestOnlyRehearsalMode
        || row.data?.email?.endsWith('.invalid') !== true || workflow.data.state !== 'received') {
        return response({ error: 'Manual follow-up is unavailable for this request.' }, 409);
      }
      if (workflow.data.revision !== revision) return response({ error: 'Refresh before trying again.' }, 409);
      const recorded = followUpStamp(context.manualFollowUpAt);
      if (recorded) return response({ manualFollowUpAt: recorded, testMode: true });
      // Note the owner's action without changing the visit state, sending a
      // message or reserving a time. A repeat must not overwrite the timestamp.
      const at = new Date().toISOString();
      const saved = await db.from('projects').update({ intake_context: { ...context, manualFollowUpAt: at } })
        .eq('id', reference).eq('service', 'visit-request')
        .eq('intake_context->>requestMode', requestOnlyRehearsalMode)
        .eq('intake_context->workflow->>revision', String(revision))
        .is('intake_context->>manualFollowUpAt', null).select('id').maybeSingle();
      if (saved.error) return response({ error: 'Could not record the follow-up.' }, 503);
      if (!saved.data) return response({ error: 'That request changed. Refresh to see the recorded follow-up.' }, 409);
      return response({ manualFollowUpAt: at, testMode: true });
    }
    if (context.requestMode === requestOnlyRehearsalMode) return response({ error: 'Request-only rehearsal records cannot be booked or sent.' }, 409);
    if (workflow.data.revision !== revision) return response({ error: 'Refresh before trying again.' }, 409);
    if (action === 'offer_booked_terms_test') {
      if (!bookedTermsCaps) return response({ error: 'Test limits are required.' }, 400);
      if (!visitMeteredConsentTestEnabled() || !row.data || !row.data.email?.endsWith('.invalid') || !row.data.user_id
        || reference === process.env.VISIT_STRIPE_SANDBOX_VISIT_ID || context.billingSandboxAgreement !== undefined) {
        return response({ error: 'Test terms are unavailable.' }, 404);
      }
      const suggestion = bookedTermsSource(context, workflow.data.state, row.data, Date.now());
      if (!suggestion) return response({ error: 'This booked visit is not ready for new test terms. Refresh to check.' }, 409);
      const { travelMinutes: travel, workMinutes: work, travelCents, workCents } = suggestion.priceEstimate;
      const estimate = buildSuggestedVisitEstimate(travel, work);
      if (!estimate || estimate.travelCents !== travelCents || estimate.workCents !== workCents) {
        return response({ error: 'The saved estimate changed. No test terms were saved.' }, 409);
      }
      const next = { ...workflow.data, revision: revision + 1 };
      const offer = prepareTestMeteredOffer({ estimateMinutes: { travel, work }, capMinutes: bookedTermsCaps }, {
        revision: next.revision, scope: context.goals, start: suggestion.start, end: suggestion.end,
      });
      if (!offer) return response({ error: 'Each test limit must cover the matching estimate.' }, 400);
      // Create terms, not assent. Leave the schedule unchanged and never call a provider.
      const saved = await db.from('projects').update({ intake_context: {
        ...context, workflow: next, billingApprovalRevision: next.revision, meteredBillingOffer: offer,
      } }).eq('id', reference).eq('service', 'visit-request').eq('user_id', row.data.user_id).eq('email', row.data.email)
        .eq('visit_scheduled_start', row.data.visit_scheduled_start).eq('visit_scheduled_end', row.data.visit_scheduled_end)
        .eq('intake_context->>customerBookedSuggestionId', suggestion.id)
        .eq('intake_context->workflow->>revision', String(revision))
        .is('visit_change_request', null).is('intake_context->>billingArrivalClaim', null).select('id').maybeSingle();
      if (saved.error) return response({ error: 'Could not save the test terms.' }, 503);
      if (!saved.data) return response({ error: 'The visit changed. Refresh before trying again.' }, 409);
      return response({ offered: true, revision: next.revision, testMode: true });
    }
    if (action === 'meter_step_test') {
      if (!visitMeteredConsentTestEnabled() || !row.data?.email?.endsWith('.invalid') || !meterStep
        || reference === process.env.VISIT_STRIPE_SANDBOX_VISIT_ID || context.billingSandboxAgreement !== undefined) {
        return response({ error: 'The test meter is unavailable.' }, 404);
      }
      const offer = readTestMeteredOffer(context, row.data.visit_scheduled_start, row.data.visit_scheduled_end);
      const userId = row.data.user_id;
      const agreement = workflow.data.state === 'accepted' && userId && offer
        ? matchingTestMeteredConsent(context.meteredBillingConsentHistory, userId, offer) : undefined;
      if (!agreement || !userId) return response({ error: 'The customer must agree to the current test quote first.' }, 409);
      const previous = savedTestVisitMeter.safeParse(context.meteredVisitClock);
      if (context.meteredVisitClock !== undefined && (!previous.success || previous.data.agreementId !== agreement.agreementId)) {
        return response({ error: 'The saved meter could not be verified.' }, 409);
      }
      const prior = previous.success ? previous.data.events : [];
      const atMs = Date.now();
      const candidate = savedTestVisitMeter.safeParse({
        agreementId: agreement.agreementId, events: [...prior, { action: meterStep, atMs, actorId: auth.user.id }],
      });
      if (!candidate.success) return response({ error: 'The test meter event could not be recorded.' }, 409);
      const meter = readVisitMeter(candidate.data.events, atMs);
      if (!meter) return response({ error: 'This meter action is not available.' }, 409);
      const terminal = meterStep === 'checkout' || meterStep === 'no_answer';
      const meteredCheckoutPreview = terminal ? buildTestMeteredCheckout(agreement, meter) : null;
      if (terminal && !meteredCheckoutPreview) {
        return response({ error: 'The test checkout total could not be verified.' }, 409);
      }
      const arrival = meterStep === 'arrive' && visitTestCanSimulateEmail(row.data.email)
        ? issueTestTracking(new Date(atMs)) : null;
      // Save only the digest in the same winning write as the arrival. A retry
      // cannot issue a second link or invoke a provider on a stale revision.
      const saved = await db.from('projects').update({ intake_context: {
        ...context, meteredVisitClock: candidate.data, workflow: { ...workflow.data, revision: revision + 1 },
        ...(arrival ? { arrivalTracking: arrival.record } : {}),
        ...(meteredCheckoutPreview ? { meteredCheckoutPreview } : {}),
      } }).eq('id', reference).eq('service', 'visit-request').eq('user_id', userId)
        .eq('intake_context->workflow->>revision', String(revision)).select('id').maybeSingle();
      if (saved.error) return response({ error: 'Could not save the test meter.' }, 503);
      if (!saved.data) return response({ error: 'The visit changed. Refresh before trying again.' }, 409);
      const notificationTest = arrival ? await sendVisitTestNotifications({
        reference, email: row.data.email, event: 'metered_arrived',
        trackingPath: '/visit#' + reference + '.' + arrival.token,
      }) : meterStep === 'depart' ? await sendVisitTestNotifications({
        reference, email: row.data.email, event: 'metered_departed',
      }) : 'disabled';
      return response({ revision: revision + 1, meter, testMode: true, notificationTest });
    }
    if (context.meteredVisitClock !== undefined && (action === 'reschedule_test' || action === 'cancel_test')) {
      return response({ error: 'A visit with recorded time can no longer be rescheduled or canceled.' }, 409);
    }
    if (action === 'dismiss_change_test') {
      if (!visitChangeRequestTestEnabled() || !row.data?.email?.endsWith('.invalid')) return response({ error: 'Test changes are unavailable.' }, 404);
      const pending = readPendingVisitChange(row.data.visit_change_request);
      if (!pending || pending.id !== changeId) return response({ error: 'The pending request changed. Refresh before trying again.' }, 409);
      const cleared = await db.from('projects').update({ visit_change_request: null })
        .eq('id', reference).eq('service', 'visit-request').eq('intake_context->workflow->>revision', String(revision))
        .eq('visit_change_request->>id', pending.id).select('id').maybeSingle();
      if (cleared.error) return response({ error: 'Could not clear the test change request.' }, 503);
      if (!cleared.data) return response({ error: 'The pending request changed. Refresh before trying again.' }, 409);
      return response({ changeDismissed: true, testMode: true });
    }
    if (action === 'reissue_claim_test') {
      const visit = row.data;
      if (!visit?.email || !visitTestCanSimulateEmail(visit.email)) return response({ error: 'Test invitations are unavailable.' }, 404);
      const previousDigest = visit.visit_claim_digest;
      const previousExpiry = visit.visit_claim_expires_at;
      if (!previousDigest || !previousExpiry || !expiredTestInvitation(visit)) {
        return response({ error: 'Only an expired invitation for an unlinked visit can be replaced.' }, 409);
      }
      const invite = issueTestVisitClaim();
      // Only swap the separate invitation columns; never rewrite the visit or its timer.
      const replaced = await db.from('projects').update({
        visit_claim_digest: invite.digest, visit_claim_expires_at: invite.expiresAt,
      }).eq('id', reference).eq('service', 'visit-request').eq('email', visit.email).is('user_id', null)
        .eq('visit_claim_digest', previousDigest).eq('visit_claim_expires_at', previousExpiry)
        .lt('visit_claim_expires_at', new Date().toISOString())
        .eq('intake_context->workflow->>revision', String(revision)).select('id').maybeSingle();
      if (replaced.error) return response({ error: 'Could not replace the test invitation.' }, 503);
      if (!replaced.data) return response({ error: 'Visit changed. Refresh before trying again.' }, 409);
      const notice = await sendVisitTestNotifications({
        reference, email: visit.email, event: 'account_invite_reissued', issuanceId: randomUUID(),
        claimPath: visitClaimPrefix + reference + '.' + invite.token,
      });
      if (notice !== 'simulated') {
        // Invalidate only our undelivered replacement, never a concurrent claim or later invitation.
        await db.from('projects').update({ visit_claim_expires_at: previousExpiry })
          .eq('id', reference).eq('service', 'visit-request').is('user_id', null).eq('visit_claim_digest', invite.digest);
        return response({ error: 'The test invitation could not be delivered. Refresh before trying again.' }, 503);
      }
      return response({ invitationReissued: true, notificationTest: notice, testMode: true });
    }
    if (action === 'revoke_tracking_test') {
      if (!row.data?.email?.endsWith('.invalid')) return response({ error: 'Visit unavailable.' }, 404);
      if (context.billingArrivalClaim !== undefined) return response({ error: 'Finish checking arrival before revoking links.' }, 409);
      if (context.tracking == null && context.arrivalTracking == null) {
        return response({ error: 'There are no tracking links to revoke.' }, 409);
      }
      const nextContext = { ...context, workflow: { ...workflow.data, revision: revision + 1 },
        trackingRevokedAt: new Date().toISOString() };
      delete nextContext.tracking;
      delete nextContext.arrivalTracking;
      // The revision closes races with scheduling and checkout. Do not remove
      // account-claim credentials, consent, receipt or the actual visit.
      const pending = db.from('projects').update({ intake_context: nextContext })
        .eq('id', reference).eq('service', 'visit-request')
        .eq('intake_context->workflow->>revision', String(revision))
        .is('intake_context->>billingArrivalClaim', null);
      // Checkout can freeze its timestamp before it advances the revision.
      const revoked = await (workflow.data.endedAt
        ? pending.eq('intake_context->workflow->>endedAt', workflow.data.endedAt)
        : pending.is('intake_context->workflow->>endedAt', null)).select('id').maybeSingle();
      if (revoked.error) return response({ error: 'Could not revoke the tracking links.' }, 503);
      if (!revoked.data) return response({ error: 'Visit changed. Refresh before trying again.' }, 409);
      return response({ state: workflow.data.state, revision: revision + 1, testMode: true, trackingRevoked: true });
    }
    const suggesting = action === 'suggest_time_test';
    if (suggesting && (!visitChangeRequestTestEnabled() || workflow.data.state !== 'under_review'
      || !row.data?.email?.endsWith('.invalid') || row.data.visit_scheduled_start !== null)) {
      return response({ error: 'A time can only be suggested for an unconfirmed test request.' }, 409);
    }
    const previousSuggestion = readTimeSuggestion(context.timeSuggestion);
    const consentEnabled = visitBillingConsentTestEnabled();
    const isPayment = action === 'card_ready_test' || action === 'arrive_test' || action === 'checkout_test';
    if (typeof context.customerBookedSuggestionId === 'string' && (isPayment || action === 'reschedule_test')) {
      return response({ error: 'This customer booking has no payment agreement. Legacy billing and owner rescheduling are unavailable.' }, 409);
    }
    if (isPayment && isMeteredVisitRecord(context)) {
      return response({ error: 'Legacy billing is unavailable for metered test visits.' }, 409);
    }
    const fixture = readVisitSandboxFixture();
    const pinned = fixture?.visitId === reference ? fixture : null;
    const sandboxMarker = context.billingSandboxAgreement;
    const sandboxLane = isPayment && (reference === process.env.VISIT_STRIPE_SANDBOX_VISIT_ID || sandboxMarker !== undefined);
    const expectedState: VisitState = action === 'card_ready_test' ? 'accepted' : action === 'arrive_test' ? 'card_ready' : 'in_progress';
    let consent: TestVisitConsent | undefined;

    async function readSandboxConsent(claim?: { arrival?: string; endedAt?: string }) {
      if (!pinned || !isVisitSandboxOrigin(request) || process.env.VISIT_STRIPE_SANDBOX_SETTLEMENT_MODE !== 'approved-test') return null;
      const current = await db.from('projects').select('id,intake_context,email,user_id,visit_scheduled_start,visit_scheduled_end')
        .eq('id', reference).eq('service', 'visit-request').maybeSingle();
      if (current.error || !current.data?.user_id) return null;
      const c = current.data.intake_context;
      if ((action !== 'card_ready_test' && c?.billingSandboxAgreement !== pinned.agreementId)
        || (claim?.arrival && c?.billingArrivalClaim !== claim.arrival)
        || (claim?.endedAt && c?.workflow?.endedAt !== claim.endedAt)) return null;
      const owner = await db.auth.admin.getUserById(current.data.user_id);
      if (owner.error || !owner.data.user || owner.data.user.id !== current.data.user_id) return null;
      const matched = matchVisitSandboxConsent(pinned, owner.data.user, current.data, expectedState);
      return matched?.revision === revision ? matched.consent : null;
    }

    function sandboxAgreement(current: TestVisitConsent) {
      return {
        visitId: reference, agreementId: current.agreementId, customerId: pinned?.customerId,
        termsVersion: current.termsVersion, consentedAt: current.consentedAt,
        authorization: current.authorization, maximumLaborCents: current.maximumLaborCents,
      };
    }
    async function sandboxClaimStillCurrent(current: TestVisitConsent, claim: { arrival?: string; endedAt?: string }) {
      const latest = await readSandboxConsent(claim);
      return latest?.agreementId === current.agreementId && latest.consentedAt === current.consentedAt
        && latest.maximumLaborCents === current.maximumLaborCents;
    }

    if (sandboxLane) {
      if ((action === 'arrive_test' && process.env.VISIT_STRIPE_SANDBOX_ARRIVAL_EXECUTION !== 'approved-test')
        || (action === 'checkout_test' && process.env.VISIT_STRIPE_SANDBOX_CHECKOUT_EXECUTION !== 'approved-test')) {
        return response({ error: 'This sandbox payment action is disabled.' }, 409);
      }
      const current = await readSandboxConsent();
      if (!current) return response({ error: 'Sandbox billing is unavailable for the current test agreement.' }, 409);
      consent = current;
    } else if (consentEnabled && isPayment) {
      const offer = testVisitBillingOffer(context, row.data?.visit_scheduled_start, row.data?.visit_scheduled_end);
      consent = offer ? matchingTestVisitConsent(context.billingConsentHistory, row.data?.user_id, offer) : undefined;
      if (!consent) {
        return response({ error: 'The customer must accept the current test payment terms first.' }, 409);
      }
    }
    const arrivalClaim = context.billingArrivalClaim;
    const recordingArrival = action === 'arrive_test' && consent;
    if (arrivalClaim !== undefined && (!recordingArrival || arrivalClaim !== consent?.agreementId)) {
      return response({ error: 'A test arrival is awaiting verification. Refresh and retry Arrive.' }, 409);
    }
    if (!suggesting && !availableVisitActions(workflow.data.state).includes(action)) {
      return response({ error: 'Action is not available for this visit.' }, 409);
    }
    if (consent && action !== 'checkout_test') {
      try {
        const ready = sandboxLane
          ? (action !== 'card_ready_test' || await verifyRecordedVisitSandboxSetup(sandboxAgreement(consent)))
          : action === 'card_ready_test' ? await recordFakeVisitCardSetup(reference, consent)
            : await hasFakeVisitCardSetup(reference, consent);
        if (!ready) return response({ error: 'Verified test card setup is required for the current agreement.' }, 409);
        if (recordingArrival) {
          if (arrivalClaim === undefined) {
            // Reserve the current agreement before doing any payment work.
            // Competing schedule edits also check this marker on their final write.
            const claimed = await db.from('projects').update({
              intake_context: { ...context, billingArrivalClaim: consent.agreementId },
            }).eq('id', reference).eq('service', 'visit-request')
              .eq('intake_context->workflow->>revision', String(revision))
              .is('intake_context->>billingArrivalClaim', null).select('id').maybeSingle();
            if (claimed.error) return response({ error: 'Could not reserve the test arrival.' }, 503);
            if (!claimed.data) return response({ error: 'Visit changed. Refresh before trying again.' }, 409);
          }
          const arrivalConsent = consent;
          const paid = sandboxLane
            ? await settleRecordedVisitSandboxArrival(sandboxAgreement(arrivalConsent),
              () => sandboxClaimStillCurrent(arrivalConsent, { arrival: arrivalConsent.agreementId })) === 'succeeded'
            : await recordFakeVisitArrival(reference, arrivalConsent);
          if (!paid) {
            return response({ error: 'Test arrival payment is not verified. The timer did not start. Retry Arrive to check the existing attempt.' }, 503);
          }
        }
      } catch {
        return response({ error: 'Could not access the test payment record. Refresh before retrying.' }, 503);
      }
    }
    let checkoutAt: string | undefined;
    let verifiedFinalCents: number | undefined;
    if (action === 'checkout_test') {
      if (!consent && workflow.data.endedAt) {
        return response({ error: 'Checkout verification is unavailable. The test timer is already stopped.' }, 503);
      }
      if (consent) {
        if (!workflow.data.startedAt) return response({ error: 'The test visit has not started.' }, 409);
        checkoutAt = workflow.data.endedAt ?? new Date().toISOString();
        if (!workflow.data.endedAt) {
          // Freeze the duration once, before any settlement attempt. A retry
          // uses the same server timestamp even after a payment-check failure.
          const freeze = await db.from('projects').update({
            intake_context: { ...context, workflow: { ...workflow.data, endedAt: checkoutAt } },
          }).eq('id', reference).eq('service', 'visit-request')
            .eq('intake_context->workflow->>revision', String(revision))
            .is('intake_context->workflow->>endedAt', null).select('id').maybeSingle();
          if (freeze.error) return response({ error: 'Could not stop the test timer. Refresh before retrying.' }, 503);
          if (!freeze.data) return response({ error: 'Visit changed. Refresh before trying again.' }, 409);
        }
        try {
          const checkoutConsent = consent;
          const frozenAt = checkoutAt;
          const settled = sandboxLane
            ? await settleRecordedVisitSandboxCheckout({
              agreement: sandboxAgreement(checkoutConsent), startedAt: workflow.data.startedAt, endedAt: frozenAt,
            }, () => sandboxClaimStillCurrent(checkoutConsent, { endedAt: frozenAt }))
            : await recordFakeVisitCheckout(reference, checkoutConsent, workflow.data.startedAt, frozenAt);
          if (settled.outcome === 'needs-consent') {
            return response({ error: 'Timer stopped. This balance exceeds the approved amount. No final payment was recorded.' }, 409);
          }
          if (settled.outcome !== 'no-balance' && settled.outcome !== 'paid' && settled.outcome !== 'succeeded') {
            return response({ error: 'Timer stopped. The test balance could not be verified. Retry Check Out.' }, 503);
          }
          verifiedFinalCents = settled.settlement.finalCents;
        } catch {
          return response({ error: 'Timer stopped. Could not verify the test payment record. Retry Check Out.' }, 503);
        }
      }
    }
    if (sandboxLane && consent && action === 'card_ready_test'
      && !await sandboxClaimStillCurrent(consent, {})) {
      return response({ error: 'The test agreement changed. Refresh before trying again.' }, 409);
    }
    // Start the timer only after the matching test payment is durable.
    const now = checkoutAt ? Date.parse(checkoutAt) : Date.now();
    const meteredVisit = isMeteredVisitRecord(context);
    if (meteredQuote && (!visitMeteredConsentTestEnabled() || !row.data?.email?.endsWith('.invalid')
      || reference === process.env.VISIT_STRIPE_SANDBOX_VISIT_ID || context.billingSandboxAgreement !== undefined)) {
      return response({ error: 'Metered offers are unavailable.' }, 404);
    }
    if ((action === 'accept_test' && meteredVisit && !meteredQuote) || (action === 'reschedule_test' && meteredVisit !== Boolean(meteredQuote))) {
      return response({ error: 'Keep this visit’s pricing model and provide a metered quote when confirming or changing the time.' }, 409);
    }
    // The existing scheduling constraint reserves at least an hour; a shorter
    // metered quote keeps its own lower work cap and never bills the reservation.
    const reservedMinutes = meteredQuote ? Math.max(MIN_VISIT_RESERVATION_MINUTES, meteredQuote.capMinutes.work)
      : meteredVisit ? Math.max(MIN_VISIT_RESERVATION_MINUTES, context.estimatedMinutes) : context.estimatedMinutes;
    const window = needsSlot(action)
      ? buildVisitWindow(date ?? '', time ?? '', reservedMinutes, now)
      : null;
    if (needsSlot(action) && !window) return response({ error: 'Choose a valid future Eastern date and time that fits the estimated visit.' }, 400);
    if (action === 'accept_test' && previousSuggestion?.priceEstimate) {
      return response({ error: 'Only the customer can book this priced suggestion.' }, 409);
    }
    if (action === 'accept_test' && previousSuggestion
      && (previousSuggestion.reply !== 'works' || previousSuggestion.start !== window?.start)) {
      return response({ error: 'Wait for the customer to agree to the suggested time, or suggest a new time.' }, 409);
    }
    const next = action === 'suggest_time_test' ? { ...workflow.data, revision: revision + 1 }
      : advanceTestVisit(workflow.data, action, new Date(now).toISOString(), auth.user.id);
    if (!next) return response({ error: 'Action is not available for this visit.' }, 409);
    const meteredBillingOffer = meteredQuote && window && prepareTestMeteredOffer(meteredQuote, {
      revision: next.revision, scope: context.goals, start: window.start, end: window.end,
    });
    if (meteredQuote && !meteredBillingOffer) {
      return response({ error: 'Check the travel and work estimates and limits.' }, 400);
    }
    const testReceipt = checkoutAt && verifiedFinalCents !== undefined
      ? buildTestVisitReceipt(next, verifiedFinalCents) : null;
    if (checkoutAt && !testReceipt) {
      return response({ error: 'Timer stopped. The recorded test balance does not match the visit.' }, 503);
    }
    let routeCheck = null;
    if (window && date) {
      const checked = await checkVisitReservation(db, { reference, date, window, now, driveMinutes, suggesting });
      if (!checked.ok) return response({ error: checked.error }, checked.status);
      routeCheck = checked.routeCheck;
    }
    if (suggesting && window && date && time) {
      const priceEstimate = quotedTravelMinutes === undefined ? null
        : buildSuggestedVisitEstimate(quotedTravelMinutes, context.estimatedMinutes);
      if (quotedTravelMinutes !== undefined && !priceEstimate) return response({ error: 'Check the travel and work estimates.' }, 400);
      const saved = await db.from('projects').update({
        intake_context: { ...context, workflow: next, timeSuggestion: {
          id: randomUUID(), date, time, start: window.start, end: window.end,
          ...(driveMinutes === undefined ? {} : { driveMinutes }),
          ...(priceEstimate ? { priceEstimate } : {}),
        } },
      }).eq('id', reference).eq('service', 'visit-request').is('visit_scheduled_start', null)
        .eq('intake_context->workflow->>revision', String(revision)).select('id').maybeSingle();
      if (saved.error) return response({ error: 'Could not save the suggested time.' }, 503);
      if (!saved.data) return response({ error: 'Visit changed. Refresh before trying again.' }, 409);
      // Only the linked customer can act on the private portal notice. An
      // unlinked guest still has the separate status link and claim flow.
      const notificationTest = row.data?.user_id && typeof row.data.email === 'string'
        ? await sendVisitTestNotifications({ reference, email: row.data.email, event: 'time_suggested', revision: next.revision })
        : 'disabled';
      return response({ suggested: true, revision: next.revision, testMode: true, notificationTest });
    }
    // The arrival link is separate so a request-status link cannot gain timer access.
    const arrival = action === 'arrive_test' ? issueTestTracking(new Date(now)) : null;
    // Write appointment times and the revision in one statement; the database
    // constraint makes competing bookings atomic even across two owner tabs.
    const nextContext = { ...context };
    delete nextContext.billingArrivalClaim;
    if (action === 'accept_test' || action === 'decline') delete nextContext.timeSuggestion;
    if (action === 'reschedule_test' || action === 'cancel_test') {
      delete nextContext.billingSandboxAgreement;
      delete nextContext.customerBookedSuggestionId;
    }
    const update = db.from('projects').update({
      intake_context: {
        ...nextContext, workflow: next,
        ...(testReceipt ? { testReceipt } : {}),
        ...(sandboxLane && action === 'card_ready_test' && consent ? { billingSandboxAgreement: consent.agreementId } : {}),
        ...(window && consentEnabled ? { billingApprovalRevision: next.revision } : {}),
        ...(meteredBillingOffer ? { meteredBillingOffer } : {}),
        ...(arrival ? { arrivalTracking: arrival.record } : {}),
      },
      ...(action === 'reschedule_test' || action === 'cancel_test' || action === 'arrive_test' ? { visit_change_request: null } : {}),
      ...(window ? { visit_scheduled_start: window.start, visit_scheduled_end: window.end, visit_route_check: routeCheck } : {}),
      ...(action === 'cancel_test' ? { visit_scheduled_start: null, visit_scheduled_end: null, visit_route_check: null } : {}),
    }).eq('id', reference).eq('service', 'visit-request').eq('intake_context->workflow->>revision', String(revision));
    const matchingClaim = recordingArrival
      ? update.eq('intake_context->>billingArrivalClaim', recordingArrival.agreementId)
      : update.is('intake_context->>billingArrivalClaim', null);
    const updated = await (checkoutAt
      ? matchingClaim.eq('intake_context->workflow->>endedAt', checkoutAt)
      : matchingClaim).select('id').maybeSingle();
    if (updated.error?.code === '23P01') return response({ error: visitWindowOverlap }, 409);
    if (updated.error?.code === 'P0001' && updated.error.message === 'visit_daily_capacity_exceeded') {
      return response({ error: visitDayFull }, 409);
    }
    if (updated.error?.code === 'P0001' && ['visit_route_check_stale', 'visit_travel_gap_too_short'].includes(updated.error.message)) {
      return response({ error: 'The other visit or travel gap changed. Recheck drive time before confirming.' }, 409);
    }
    if (updated.error) return response({ error: 'Could not save test visit.' }, 503);
    if (!updated.data) return response({ error: 'Visit changed. Refresh before trying again.' }, 409);
    const notifyStates: readonly VisitTestNotice[] = ['accepted', 'canceled', 'card_ready', 'completed', 'declined'];
    const notice: VisitTestNotice | null = meteredBillingOffer ? row.data?.user_id ? 'metered_quote_ready' : null
      : testReceipt ? 'receipt' : arrival ? 'arrived' : action === 'reschedule_test' ? 'rescheduled' : next.state !== workflow.data.state && notifyStates.includes(next.state as VisitTestNotice)
      ? next.state as VisitTestNotice : null;
    const notificationTest = !sandboxLane && notice && typeof row.data?.email === 'string'
      ? await sendVisitTestNotifications({ reference, email: row.data.email, event: notice, revision: next.revision, trackingPath: arrival ? '/visit#' + reference + '.' + arrival.token : undefined })
      : 'disabled';
    return response({ state: next.state, revision: next.revision, testMode: true, notificationTest });
  } catch { return response({ error: 'Invalid or unavailable test action.' }, 400); }
}
