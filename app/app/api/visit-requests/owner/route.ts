import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyAdmin } from '@/lib/api-auth';
import { getSupabaseAdmin } from '@/lib/supabase';
import { isSameLocalVisitOrigin, visitBillingConsentTestEnabled, visitRequestTestEnabled } from '@/lib/visit-request-test-mode';
import { advanceTestVisit, availableVisitActions, workflowSchema, visitActions } from '@/lib/visit-workflow';
import { bookingTimeIssue, buildVisitWindow, easternDayBounds, formatVisitStart, MAX_DRIVE_MINUTES, VISIT_BREAK_MINUTES } from '@/lib/visit-scheduling';
import { matchingTestVisitConsent, testVisitBillingOffer, type TestVisitConsent } from '@/lib/visit-billing-consent';
import { hasFakeVisitCardSetup, recordFakeVisitArrival, recordFakeVisitCardSetup, recordFakeVisitCheckout } from '@/lib/visit-fake-card-setup';
import { buildTestVisitReceipt } from '@/lib/visit-test-receipt';
import { issueTestTracking } from '@/lib/visit-tracking';
import { sendVisitTestNotifications, type VisitTestNotice } from '@/lib/visit-notifications';

export const dynamic = 'force-dynamic';
const response = (body: object, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
const fullDay = 'That Eastern day is full: up to two visits and eight booked hours. Choose another day.';
const overlap = 'That time overlaps another confirmed visit. Choose a different time.';
const needsSlot = (action: string) => action === 'accept_test' || action === 'reschedule_test';
const actionSchema = z.object({ reference: z.string().uuid(), revision: z.number().int().nonnegative(), action: z.enum(visitActions), date: z.string().length(10).optional(), time: z.string().length(5).optional(), driveMinutes: z.number().int().min(0).max(MAX_DRIVE_MINUTES).optional() }).strict()
  .refine(({ action, date, time, driveMinutes }) => needsSlot(action) ? Boolean(date && time) : date === undefined && time === undefined && driveMinutes === undefined);

export async function GET() {
  if (!visitRequestTestEnabled()) return response({ error: 'Test visits are unavailable.' }, 503);
  const auth = await verifyAdmin();
  if (auth.error) return auth.error;
  const rows = await getSupabaseAdmin().from('projects').select('id,name,created_at,intake_context,visit_scheduled_start,visit_scheduled_end').eq('service', 'visit-request').order('created_at', { ascending: false }).limit(100);
  if (rows.error) return response({ error: 'Could not load test visits.' }, 503);
  return response({ visits: (rows.data || []).flatMap(row => {
    const c = row.intake_context;
    const parsed = workflowSchema.safeParse(c?.workflow);
    if (c?.kind !== 'visit_request' || !parsed.success) return [];
    return [{ reference: row.id, name: row.name, goals: c.goals, estimatedLaborCents: c.estimatedLaborCents, preferredDate: c.preferredDate, preferredBlock: c.preferredBlock, serviceZip: c.serviceZip, serviceAddress: c.serviceAddress || null, scheduledStart: row.visit_scheduled_start, scheduledEnd: row.visit_scheduled_end, workflow: parsed.data, actions: availableVisitActions(parsed.data.state) }];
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
    const { reference, revision, action, date, time, driveMinutes } = parsed.data;
    const db = getSupabaseAdmin();
    const row = await db.from('projects').select('intake_context,email,user_id,visit_scheduled_start,visit_scheduled_end').eq('id', reference).eq('service', 'visit-request').maybeSingle();
    if (row.error) return response({ error: 'Could not load test visit.' }, 503);
    const context = row.data?.intake_context;
    const workflow = workflowSchema.safeParse(context?.workflow);
    if (context?.kind !== 'visit_request' || !workflow.success) return response({ error: 'Visit unavailable.' }, 404);
    if (workflow.data.revision !== revision) return response({ error: 'Refresh before trying again.' }, 409);
    const consentEnabled = visitBillingConsentTestEnabled();
    let consent: TestVisitConsent | undefined;
    if (consentEnabled && (action === 'card_ready_test' || action === 'arrive_test' || action === 'checkout_test')) {
      const offer = testVisitBillingOffer(context, row.data?.visit_scheduled_start, row.data?.visit_scheduled_end);
      consent = offer ? matchingTestVisitConsent(context.billingConsentHistory, row.data?.user_id, offer) : undefined;
      if (!consent) {
        return response({ error: 'The customer must accept the current test payment terms first.' }, 409);
      }
    }
    const arrivalClaim = context.billingArrivalClaim;
    const recordingArrival = action === 'arrive_test' && consent;
    if (arrivalClaim !== undefined && (!recordingArrival || arrivalClaim !== consent?.agreementId)) {
      return response({ error: 'A simulated arrival is awaiting verification. Refresh and retry Arrive.' }, 409);
    }
    if (!availableVisitActions(workflow.data.state).includes(action)) {
      return response({ error: 'Action is not available for this visit.' }, 409);
    }
    if (consent && action !== 'checkout_test') {
      try {
        const ready = action === 'card_ready_test'
          ? await recordFakeVisitCardSetup(reference, consent)
          : await hasFakeVisitCardSetup(reference, consent);
        if (!ready) return response({ error: 'Verified simulated card setup is required for the current agreement.' }, 409);
        if (recordingArrival) {
          if (arrivalClaim === undefined) {
            // Reserve the current agreement before recording even a fake payment.
            // Competing schedule edits also check this marker on their final write.
            const claimed = await db.from('projects').update({
              intake_context: { ...context, billingArrivalClaim: consent.agreementId },
            }).eq('id', reference).eq('service', 'visit-request')
              .eq('intake_context->workflow->>revision', String(revision))
              .is('intake_context->>billingArrivalClaim', null).select('id').maybeSingle();
            if (claimed.error) return response({ error: 'Could not reserve the test arrival.' }, 503);
            if (!claimed.data) return response({ error: 'Visit changed. Refresh before trying again.' }, 409);
          }
          if (!await recordFakeVisitArrival(reference, consent)) {
            return response({ error: 'Simulated arrival payment could not be verified. Retry Arrive.' }, 503);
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
          const settled = await recordFakeVisitCheckout(reference, consent, workflow.data.startedAt, checkoutAt);
          if (settled.outcome === 'needs-consent') {
            return response({ error: 'Timer stopped. This balance exceeds the approved amount. No final payment was recorded.' }, 409);
          }
          if (settled.outcome !== 'no-balance' && settled.outcome !== 'paid') {
            return response({ error: 'Timer stopped. The test balance could not be verified. Retry Check Out.' }, 503);
          }
          verifiedFinalCents = settled.settlement.finalCents;
        } catch {
          return response({ error: 'Timer stopped. Could not verify the test payment record. Retry Check Out.' }, 503);
        }
      }
    }
    // The server starts the timer only after the fake arrival payment is durable.
    const now = checkoutAt ? Date.parse(checkoutAt) : Date.now();
    const window = needsSlot(action) ? buildVisitWindow(date ?? '', time ?? '', context.estimatedMinutes, now) : null;
    if (needsSlot(action) && !window) return response({ error: 'Choose a valid future Eastern date and time that fits the estimated visit.' }, 400);
    const next = advanceTestVisit(workflow.data, action, new Date(now).toISOString(), auth.user.id);
    if (!next) return response({ error: 'Action is not available for this visit.' }, 409);
    const testReceipt = checkoutAt && verifiedFinalCents !== undefined
      ? buildTestVisitReceipt(next, verifiedFinalCents) : null;
    if (checkoutAt && !testReceipt) {
      return response({ error: 'Timer stopped. The recorded test balance does not match the visit.' }, 503);
    }
    let routeCheck: { neighborId: string; start: string; end: string; driveMinutes: number } | null = null;
    if (window && date) {
      const issue = bookingTimeIssue(date, window, now);
      if (issue) return response({ error: issue }, 400);
      const bounds = easternDayBounds(date);
      if (!bounds) return response({ error: 'Could not verify the Eastern service day.' }, 400);
      const neighbors = await db.from('projects').select('id,visit_scheduled_start,visit_scheduled_end')
        .eq('service', 'visit-request').neq('id', reference)
        .gte('visit_scheduled_start', bounds.start).lt('visit_scheduled_start', bounds.end).limit(2);
      if (neighbors.error) return response({ error: 'Could not verify the route. Retry before confirming.' }, 503);
      if ((neighbors.data?.length ?? 0) > 1) return response({ error: fullDay }, 409);
      const neighbor = neighbors.data?.[0];
      if (neighbor) {
        const start = Date.parse(window.start);
        const end = Date.parse(window.end);
        const previousEnd = Date.parse(neighbor.visit_scheduled_end);
        const nextStart = Date.parse(neighbor.visit_scheduled_start);
        if (start < previousEnd && end > nextStart) return response({ error: overlap }, 409);
        if (driveMinutes === undefined) return response({ error: 'Check the drive to or from the other visit and enter its minutes before confirming.' }, 409);
        const required = (driveMinutes + VISIT_BREAK_MINUTES) * 60_000;
        if (Math.max(start - previousEnd, nextStart - end) < required) {
          const alternative = start >= previousEnd ? ` Earliest start: ${formatVisitStart(new Date(previousEnd + required).toISOString())}.` : '';
          return response({ error: `Leave ${driveMinutes} minutes of driving plus a separate ${VISIT_BREAK_MINUTES}-minute break.${alternative}` }, 409);
        }
        routeCheck = { neighborId: neighbor.id, start: neighbor.visit_scheduled_start, end: neighbor.visit_scheduled_end, driveMinutes };
      }
    }
    // The arrival link is separate so a request-status link cannot gain timer access.
    const arrival = action === 'arrive_test' ? issueTestTracking(new Date(now)) : null;
    // Write appointment times and the revision in one statement; the database
    // constraint makes competing bookings atomic even across two owner tabs.
    const nextContext = { ...context };
    delete nextContext.billingArrivalClaim;
    const update = db.from('projects').update({
      intake_context: {
        ...nextContext, workflow: next,
        ...(testReceipt ? { testReceipt } : {}),
        ...(window && consentEnabled ? { billingApprovalRevision: next.revision } : {}),
        ...(arrival ? { arrivalTracking: arrival.record } : {}),
      },
      ...(window ? { visit_scheduled_start: window.start, visit_scheduled_end: window.end, visit_route_check: routeCheck } : {}),
      ...(action === 'cancel_test' ? { visit_scheduled_start: null, visit_scheduled_end: null, visit_route_check: null } : {}),
    }).eq('id', reference).eq('service', 'visit-request').eq('intake_context->workflow->>revision', String(revision));
    const matchingClaim = recordingArrival
      ? update.eq('intake_context->>billingArrivalClaim', recordingArrival.agreementId)
      : update.is('intake_context->>billingArrivalClaim', null);
    const updated = await (checkoutAt
      ? matchingClaim.eq('intake_context->workflow->>endedAt', checkoutAt)
      : matchingClaim).select('id').maybeSingle();
    if (updated.error?.code === '23P01') return response({ error: overlap }, 409);
    if (updated.error?.code === 'P0001' && updated.error.message === 'visit_daily_capacity_exceeded') {
      return response({ error: fullDay }, 409);
    }
    if (updated.error?.code === 'P0001' && ['visit_route_check_stale', 'visit_travel_gap_too_short'].includes(updated.error.message)) {
      return response({ error: 'The other visit or travel gap changed. Recheck drive time before confirming.' }, 409);
    }
    if (updated.error) return response({ error: 'Could not save test visit.' }, 503);
    if (!updated.data) return response({ error: 'Visit changed. Refresh before trying again.' }, 409);
    const notifyStates: readonly VisitTestNotice[] = ['accepted', 'canceled', 'card_ready', 'completed', 'declined'];
    const notice: VisitTestNotice | null = testReceipt ? 'receipt' : arrival ? 'arrived' : action === 'reschedule_test' ? 'rescheduled' : next.state !== workflow.data.state && notifyStates.includes(next.state as VisitTestNotice)
      ? next.state as VisitTestNotice : null;
    const notificationTest = notice && typeof row.data?.email === 'string'
      ? await sendVisitTestNotifications({ reference, email: row.data.email, event: notice, revision: next.revision, trackingPath: arrival ? '/visit#' + reference + '.' + arrival.token : undefined })
      : 'disabled';
    return response({ state: next.state, revision: next.revision, testMode: true, notificationTest });
  } catch { return response({ error: 'Invalid or unavailable test action.' }, 400); }
}
