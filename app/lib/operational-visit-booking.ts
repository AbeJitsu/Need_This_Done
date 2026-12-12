import 'server-only';
import { z } from 'zod';
import { operationalVisitAccessSettings, operationalVisitMode } from '@/lib/operational-visit-access';
import { prepareTestMeteredOffer, readTestMeteredOffer, snapshotTestMeteredConsent, testMeteredQuoteMinutes } from '@/lib/visit-billing-consent';
import { visitBookingHoldPolicy, visitMeteredRates } from '@/lib/visit-pricing';
import { visitPreferredClockTime } from '@/lib/visit-request';
import { bookingTimeIssue, buildVisitWindow, MAX_DRIVE_MINUTES, MIN_VISIT_RESERVATION_MINUTES } from '@/lib/visit-scheduling';
import { buildVisitTimeSuggestion, proposedTravelMinutes, readTimeSuggestion } from '@/lib/visit-time-suggestion';
import { visitTotalReviewTermsVersion } from '@/lib/visit-payment-review';
import { workflowSchema } from '@/lib/visit-workflow';

// Quote and reservation actions stage disabled notices only; email transport has its own gate.
export function operationalVisitBookingSettings(env = process.env) {
  return env.CALMER_OPERATIONAL_VISIT_BOOKING_ENABLED === 'true'
    && env.STRIPE_INVOICE_PROVIDER === 'disabled'
    ? operationalVisitAccessSettings(env) : null;
}

/** The private preview modes take over /my-visits before the ordinary
 * receipt page. A hosted notice must never link to that shadowed page. */
export function ordinaryVisitReceiptPageSettings(env = process.env) {
  if (env.CALMER_OPERATIONAL_VISIT_RECEIPT_ENABLED !== 'true'
    || env.CALMER_ORDINARY_STRIPE_TEST_BOOKING_HOLD_RECEIPT_ENABLED === 'true'
    || env.CALMER_ORDINARY_STRIPE_TEST_CARD_SETUP_ENABLED === 'true'
    || env.CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_ENABLED === 'true') return null;
  return operationalVisitBookingSettings(env);
}

const revision = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER - 1);
const alternateTime = z.object({ date: z.iso.date(), time: visitPreferredClockTime }).strict();
export const operationalBookingInput = z.discriminatedUnion('action', [
  z.object({ action: z.literal('propose'), revision, date: z.string().length(10),
    time: z.string().length(5), quotedTravelMinutes: proposedTravelMinutes,
    driveMinutes: z.number().int().min(0).max(MAX_DRIVE_MINUTES).optional(),
    caps: testMeteredQuoteMinutes.shape.capMinutes }).strict(),
  z.object({ action: z.literal('accept'), revision, suggestionId: z.uuid(),
    termsVersion: z.literal(visitMeteredRates.version), acceptNoChargeTerms: z.literal(true),
    fictionalHoldConsent: z.object({ amountCents: z.literal(visitBookingHoldPolicy.amountCents),
      policyVersion: z.literal(visitBookingHoldPolicy.version), renewAfterExpiry: z.literal(true) }).strict().optional() }).strict(),
  z.object({ action: z.literal('accept_visit_total_review'), revision, suggestionId: z.uuid(),
    termsVersion: z.literal(visitMeteredRates.version), reviewTermsVersion: z.literal(visitTotalReviewTermsVersion),
    acceptTotalReviewTerms: z.literal(true) }).strict(),
  z.object({ action: z.literal('simulate_card_setup'), revision, suggestionId: z.uuid() }).strict(),
  z.object({ action: z.literal('start_stripe_test_card_setup'), revision, suggestionId: z.uuid() }).strict(),
  z.object({ action: z.literal('verify_stripe_test_card_setup'), revision, suggestionId: z.uuid() }).strict(),
  z.object({ action: z.literal('start_ordinary_live_card_setup'), revision, suggestionId: z.uuid() }).strict(),
  z.object({ action: z.literal('verify_ordinary_live_card_setup'), revision, suggestionId: z.uuid() }).strict(),
  z.object({ action: z.literal('authorize_ordinary_live_booking_hold'), revision, suggestionId: z.uuid(),
    holdConsent: z.object({ amountCents: z.literal(visitBookingHoldPolicy.amountCents),
      policyVersion: z.literal(visitBookingHoldPolicy.version), renewAfterExpiry: z.literal(true) }).strict() }).strict(),
  z.object({ action: z.literal('read_ordinary_live_booking_hold'), revision, suggestionId: z.uuid() }).strict(),
  z.object({ action: z.literal('verify_ordinary_live_booking_hold_with_bank'), revision, suggestionId: z.uuid() }).strict(),
  z.object({ action: z.literal('ordinary_booked_hold'), revision,
    operation: z.enum(['check', 'renew', 'verify_with_bank']) }).strict(),
  z.object({ action: z.literal('start_ordinary_stripe_test_card_setup'), revision, suggestionId: z.uuid() }).strict(),
  z.object({ action: z.literal('verify_ordinary_stripe_test_card_setup'), revision, suggestionId: z.uuid() }).strict(),
  z.object({ action: z.literal('check_ordinary_stripe_test_availability'), revision, suggestionId: z.uuid() }).strict(),
  z.object({ action: z.literal('accept_ordinary_stripe_test_quote'), revision, suggestionId: z.uuid(),
    acceptNoChargeTerms: z.literal(true), termsVersion: z.literal(visitMeteredRates.version) }).strict(),
  z.object({ action: z.literal('authorize_ordinary_stripe_test_booking_hold'), revision, suggestionId: z.uuid(),
    amountCents: z.literal(visitBookingHoldPolicy.amountCents), holdTermsVersion: z.literal(visitBookingHoldPolicy.version),
    acceptTestBookingHold: z.literal(true), renewAfterExpiry: z.literal(true) }).strict(),
  z.object({ action: z.literal('start_ordinary_stripe_test_booking_hold'), revision, suggestionId: z.uuid() }).strict(),
  z.object({ action: z.literal('read_ordinary_stripe_test_booking_hold'), revision, suggestionId: z.uuid() }).strict(),
  z.object({ action: z.literal('renew_ordinary_stripe_test_booking_hold'), revision, suggestionId: z.uuid(),
    expiredGeneration: revision.positive() }).strict(),
  z.object({ action: z.literal('start_ordinary_stripe_test_hold_bank_verification'), revision, suggestionId: z.uuid() }).strict(),
  z.object({ action: z.literal('decline'), revision, suggestionId: z.uuid(), alternate: alternateTime.optional() }).strict(),
]);

const savedRoute = z.object({ neighborId: z.uuid(), start: z.iso.datetime({ offset: true }),
  end: z.iso.datetime({ offset: true }), driveMinutes: z.number().int().min(0).max(MAX_DRIVE_MINUTES) }).strict().nullable();

export function readOperationalBookingContext(context: unknown) {
  const parsed = z.object({ kind: z.literal('visit_request'), requestMode: z.literal(operationalVisitMode),
    workflow: workflowSchema, goals: z.string().min(3).max(1000), estimatedMinutes: z.number().int().positive(),
    customerBookedSuggestionId: z.undefined().optional(), meteredBillingOffer: z.undefined().optional(),
    meteredBillingConsentHistory: z.undefined().optional(), billingApprovalRevision: z.undefined().optional(),
    operationalVisitClock: z.undefined().optional() }).passthrough().safeParse(context);
  if (!parsed.success || !revision.safeParse(parsed.data.workflow.revision).success
    || !['received', 'under_review'].includes(parsed.data.workflow.state)
    || parsed.data.workflow.startedAt || parsed.data.workflow.endedAt
    || parsed.data.workflow.simulatedArrivalCents !== undefined || parsed.data.workflow.simulatedFinalCents !== undefined) return null;
  return parsed.data;
}

type BookingContext = NonNullable<ReturnType<typeof readOperationalBookingContext>>;
const savedAlternate = alternateTime.extend({ suggestionId: z.uuid(), revision }).strict();

// A customer preference is private and is not a reservation. Ignore any
// stale value once its proposal has been replaced or its revision has moved.
export function readOperationalBookingAlternate(context: {
  workflow: { state: unknown; revision: unknown };
  operationalBookingOffer?: unknown;
  operationalBookingAlternate?: unknown;
  timeSuggestion?: unknown;
}): { date: string; time: string } | null {
  if (context.workflow.state !== 'under_review' || context.operationalBookingOffer !== null) return null;
  const alternate = savedAlternate.safeParse(context.operationalBookingAlternate);
  const suggestion = readTimeSuggestion(context.timeSuggestion);
  if (!alternate.success || suggestion?.reply !== 'different' || suggestion.id !== alternate.data.suggestionId
    || context.workflow.revision !== alternate.data.revision) return null;
  const { date, time } = alternate.data;
  return { date, time };
}

type ProposalInput = Extract<z.infer<typeof operationalBookingInput>, { action: 'propose' }>;

export function planOperationalProposal(context: BookingContext, input: ProposalInput, id: string, ownerId: string, now: number) {
  if (context.workflow.revision !== input.revision) return null;
  // Reserve the whole proposed work cap, not just the estimate.
  const window = buildVisitWindow(input.date, input.time, Math.max(MIN_VISIT_RESERVATION_MINUTES, input.caps.work), now);
  if (!window || bookingTimeIssue(input.date, window, now)) return null;
  const estimateMinutes = { travel: input.quotedTravelMinutes, work: context.estimatedMinutes };
  const suggestion = buildVisitTimeSuggestion({ id, date: input.date, time: input.time, ...window,
    ...(input.driveMinutes === undefined ? {} : { driveMinutes: input.driveMinutes }) }, estimateMinutes);
  const offer = prepareTestMeteredOffer({ estimateMinutes, capMinutes: input.caps },
    { revision: input.revision + 1, scope: context.goals, ...window });
  if (!suggestion || !offer) return null;
  const state = 'under_review' as const;
  const workflow = { ...context.workflow, state, revision: input.revision + 1,
    events: [...context.workflow.events, { state, at: new Date(now).toISOString(), actor: ownerId }] };
  return { suggestion, offer, workflow };
}

export function readOperationalProposal(context: BookingContext, now: number) {
  const suggestion = readTimeSuggestion(context.timeSuggestion);
  const draft = z.object({ offer: z.unknown(), routeCheck: savedRoute }).strict().safeParse(context.operationalBookingOffer);
  if (!draft.success || context.workflow.state !== 'under_review' || !suggestion?.priceEstimate || suggestion.reply
    || suggestion.priceEstimate.workMinutes !== context.estimatedMinutes) return null;
  const offer = readTestMeteredOffer({ kind: context.kind, goals: context.goals,
    billingApprovalRevision: context.workflow.revision, meteredBillingOffer: draft.data.offer }, suggestion.start, suggestion.end);
  if (!offer) return null;
  const window = buildVisitWindow(suggestion.date, suggestion.time, Math.max(MIN_VISIT_RESERVATION_MINUTES, offer.capMinutes.work), now);
  if (!window || suggestion.start !== window.start || suggestion.end !== window.end
    || bookingTimeIssue(suggestion.date, window, now) || offer.estimateMinutes.work !== context.estimatedMinutes
    || suggestion.priceEstimate.rateVersion !== offer.rates.version
    || suggestion.priceEstimate.travelMinutes !== offer.estimateMinutes.travel
    || suggestion.priceEstimate.travelCents !== offer.estimateMinutes.travel * offer.rates.travelRateCentsPerMinute
    || suggestion.priceEstimate.workCents !== offer.estimateMinutes.work * offer.rates.workRateCentsPerMinute) return null;
  return { suggestion, offer, routeCheck: draft.data.routeCheck };
}

export function sameOperationalBookingRoute(saved: z.infer<typeof savedRoute>, current: z.infer<typeof savedRoute>) {
  if (!saved || !current) return saved === current;
  return saved.neighborId === current.neighborId && saved.driveMinutes === current.driveMinutes
    && Date.parse(saved.start) === Date.parse(current.start) && Date.parse(saved.end) === Date.parse(current.end);
}

export function operationalBookingAgreement(offer: NonNullable<ReturnType<typeof prepareTestMeteredOffer>>, id: string, customerId: string, now: number) {
  return snapshotTestMeteredConsent(offer, { agreementId: id, userId: customerId, consentedAt: new Date(now).toISOString() });
}
