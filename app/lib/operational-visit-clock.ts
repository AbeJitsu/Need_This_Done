import 'server-only';
import { protectedVisitNoticePatch } from '@/lib/protected-visit-notice-intents';
import { z } from 'zod';
import { ordinaryLiveBookingHoldAllowsDeparture } from '@/lib/ordinary-live-booking-hold-gate';
import { operationalVisitAccessSettings, operationalVisitMode } from '@/lib/operational-visit-access';
import { matchingTestMeteredConsent, readTestMeteredOffer, savedTestVisitMeter } from '@/lib/visit-billing-consent';
import { readVisitMeter, visitMeterActions } from '@/lib/visit-meter';
import { readTimeSuggestion } from '@/lib/visit-time-suggestion';
import { workflowSchema } from '@/lib/visit-workflow';

import { operationalTestCheckoutLoopbackOrigin } from '@/lib/operational-test-card-browser-settings';
import { visitRequestTestEnabled } from '@/lib/visit-request-test-mode';

const localClockPins = z.object({
  ownerId: z.uuid().transform(value => value.toLowerCase()),
  visitId: z.uuid().transform(value => value.toLowerCase()),
  userId: z.uuid().transform(value => value.toLowerCase()),
});

export function localOperationalClockNoticeSettings() {
  const env = process.env;
  if (!visitRequestTestEnabled() || env.VERCEL_ENV === 'production'
    || env.CALMER_OPERATIONAL_VISIT_CLOCK_ENABLED !== 'true'
    || env.CALMER_OPERATIONAL_VISIT_LIFECYCLE_SIMULATION_ENABLED !== 'true'
    || env.CALMER_OPERATIONAL_VISIT_CLOCK_NOTICE_SIMULATION_ENABLED !== 'true'
    || env.OFFLINE_ASSEMBLY_PROOF !== 'true' || env.SKIP_EMAILS !== 'true'
    || env.TRANSACTIONAL_RESEND_PROVIDER !== 'fake' || env.STRIPE_INVOICE_PROVIDER !== 'disabled') return null;

  const origin = operationalTestCheckoutLoopbackOrigin(env.NEXT_PUBLIC_SITE_URL);
  if (!origin || (env.NEXT_PUBLIC_SITE_URL !== origin && env.NEXT_PUBLIC_SITE_URL !== origin + '/')) return null;
  const pins = localClockPins.safeParse({
    ownerId: env.CALMER_REQUEST_PILOT_OWNER_ID,
    visitId: env.CALMER_LOCAL_TEST_CARD_EVIDENCE_VISIT_ID,
    userId: env.CALMER_LOCAL_TEST_CARD_EVIDENCE_USER_ID,
  });
  return pins.success && pins.data.userId !== pins.data.ownerId ? { origin, ...pins.data } : null;
}

export function localOperationalTravelCancellationSettings() {
  return process.env.CALMER_OPERATIONAL_TRAVEL_CANCELLATION_REHEARSAL_ENABLED === 'true'
    && process.env.CALMER_OPERATIONAL_VISIT_RECEIPT_ENABLED === 'true' ? localOperationalClockNoticeSettings() : null;
}

export function operationalGuestArrivalRehearsalEnabled() {
  return process.env.CALMER_OPERATIONAL_VISIT_ARRIVAL_SIMULATION_ENABLED === 'true'
    && process.env.CALMER_OPERATIONAL_VISIT_ARRIVAL_STATUS_ENABLED === 'true';
}

export function localOperationalGuestArrivalSettings() {
  return operationalGuestArrivalRehearsalEnabled() ? localOperationalClockNoticeSettings() : null;
}

export function matchesLocalOperationalGuestArrivalRequest(request: Request, origin: string) {
  const url = new URL(request.url);
  const configured = new URL(origin);
  const fetchSite = request.headers.get('sec-fetch-site');
  // NextRequest normalizes literal loopback IPs to localhost. Preserve the
  // browser's exact configured Origin header, protocol and port regardless.
  const normalizedLoopback = url.hostname === 'localhost'
    && (configured.hostname === '127.0.0.1' || configured.hostname === '[::1]')
    && url.port === configured.port && url.protocol === configured.protocol;
  return request.method === 'POST' && (url.origin === origin || normalizedLoopback) && !url.search
    && request.headers.get('origin') === origin && [null, 'same-origin'].includes(fetchSite);
}

export function operationalOwnerClockSettings(env = process.env) {
  return env.CALMER_OPERATIONAL_VISIT_CLOCK_ENABLED === 'true' && env.STRIPE_INVOICE_PROVIDER === 'disabled'
    ? operationalVisitAccessSettings(env) : null;
}

export const operationalClockInput = z.object({
  revision: z.number().int().nonnegative(),
  step: z.enum(visitMeterActions),
  confirmCheckout: z.literal(true).optional(),
}).strict().refine(input => (input.step === 'checkout') === (input.confirmCheckout === true));

const operationalClockSchema = savedTestVisitMeter.extend({
  version: z.literal(1),
  bookingId: z.uuid(),
  approvalRevision: z.number().int().positive(),
}).strict();

export const operationalClockFields = 'id,user_id,updated_at,intake_context,visit_scheduled_start,visit_scheduled_end,visit_change_request';

export const operationalClockRow = z.object({
  id: z.uuid(),
  user_id: z.uuid(),
  updated_at: z.string().refine(value => Number.isFinite(Date.parse(value))),
  visit_scheduled_start: z.string(),
  visit_scheduled_end: z.string(),
  visit_change_request: z.null(),
  intake_context: z.record(z.string(), z.unknown()),
});

export function planOperationalVisitClock(
  row: z.infer<typeof operationalClockRow>,
  input: z.infer<typeof operationalClockInput>,
  ownerId: string,
  now: number,
  options: { stageNotice?: boolean } = {},
) {
  const context = row.intake_context;
  const workflow = workflowSchema.safeParse(context.workflow);
  if (context.kind !== 'visit_request' || context.requestMode !== operationalVisitMode
    || !workflow.success || workflow.data.revision !== input.revision
    || workflow.data.revision >= Number.MAX_SAFE_INTEGER
    || !Number.isSafeInteger(now) || !Number.isFinite(new Date(now).getTime())
    || workflow.data.simulatedArrivalCents !== undefined || workflow.data.simulatedFinalCents !== undefined
    || context.meteredVisitClock !== undefined || context.meteredCheckoutPreview !== undefined
    || context.billingSandboxAgreement !== undefined || context.billingArrivalClaim !== undefined) return null;

  // Bind each event to the linked customer, accepted slot, current approval
  // and matching saved consent. The prior clock can never be silently reset.
  const offer = readTestMeteredOffer(context, row.visit_scheduled_start, row.visit_scheduled_end);
  const booking = readTimeSuggestion(context.timeSuggestion);
  const agreement = offer && matchingTestMeteredConsent(context.meteredBillingConsentHistory, row.user_id, offer);
  if (!agreement || !booking || booking.reply !== 'works' || context.customerBookedSuggestionId !== booking.id
    || booking.start !== agreement.startsAt || booking.end !== agreement.endsAt
    || Date.parse(agreement.endsAt) <= Date.parse(agreement.startsAt)
    || now < Date.parse(agreement.consentedAt)) return null;

  const prior = operationalClockSchema.safeParse(context.operationalVisitClock);
  if (context.operationalVisitClock === undefined) {
    if (input.step !== 'depart' || !['accepted', 'card_ready'].includes(workflow.data.state)
      || workflow.data.startedAt !== undefined || workflow.data.endedAt !== undefined
      || now >= Date.parse(agreement.endsAt) || !ordinaryLiveBookingHoldAllowsDeparture(row, agreement, now)) return null;
  } else if (!prior.success || workflow.data.state !== 'in_progress' || workflow.data.endedAt !== undefined
    || prior.data.bookingId !== booking.id || prior.data.agreementId !== agreement.agreementId
    || prior.data.approvalRevision !== agreement.approvalRevision
    || Date.parse(workflow.data.startedAt ?? '') !== prior.data.events[0]?.atMs
    || prior.data.events.some(event => event.atMs < Date.parse(agreement.consentedAt) || event.actorId !== ownerId)) return null;

  const clock = operationalClockSchema.safeParse({
    version: 1, bookingId: booking.id, agreementId: agreement.agreementId, approvalRevision: agreement.approvalRevision,
    events: [...(prior.success ? prior.data.events : []), { action: input.step, atMs: now, actorId: ownerId }],
  });
  const meter = clock.success && readVisitMeter(clock.data.events, now);
  if (!clock.success || !meter) return null;

  const terminal = meter.stage === 'checked_out' || meter.stage === 'no_answer';
  const at = new Date(now).toISOString();
  const state = terminal ? 'completed' : 'in_progress';
  const revision = workflow.data.revision + 1;
  const rawWorkflow = context.workflow as Record<string, unknown> & { events: unknown[] };
  const next = {
    ...context,
    workflow: {
      ...rawWorkflow, state, revision,
      // Workflow milestones and clock events have distinct roles. Use no
      // rehearsal action labels. Stage only a provider-free notice intent.
      events: state === workflow.data.state ? rawWorkflow.events : [...rawWorkflow.events, { state, at, actor: 'owner_clock' }],
      ...(input.step === 'depart' ? { startedAt: at } : {}),
      ...(terminal && meter.endedAtMs !== null ? { endedAt: new Date(meter.endedAtMs).toISOString() } : {}),
    },
    operationalVisitClock: clock.data,
    ...(options.stageNotice === false ? {} : protectedVisitNoticePatch(context, input.step, revision)),
  };
  return { next, stage: meter.stage, paused: meter.paused, revision };
}

// Operator-only page gets only display state and usable actions, never the
// agreement, underlying event/identity records or contact information.
export function projectOperationalOwnerClock(row: z.infer<typeof operationalClockRow>, ownerId: string, now: number) {
  const workflow = workflowSchema.safeParse(row.intake_context.workflow);
  if (!workflow.success) return null;
  const revision = workflow.data.revision;
  const actions = visitMeterActions.filter(step => planOperationalVisitClock(row,
    { revision, step, ...(step === 'checkout' ? { confirmCheckout: true as const } : {}) }, ownerId, now));
  if (!actions.length) return null;
  const prior = operationalClockSchema.safeParse(row.intake_context.operationalVisitClock);
  const meter = readVisitMeter(prior.success ? prior.data.events : [], now);
  if (!meter) return null;
  return { revision, actions, stage: meter.stage, paused: meter.paused, elapsedSeconds: meter.elapsedSeconds };
}
