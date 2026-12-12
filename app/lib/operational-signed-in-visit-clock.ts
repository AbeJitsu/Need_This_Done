import 'server-only';

import { z } from 'zod';
import { operationalVisitMode } from '@/lib/operational-visit-access';
import { projectOperationalVisitArrival } from '@/lib/operational-visit-arrival';
import { matchingTestMeteredConsent, readTestMeteredOffer, savedTestVisitMeter } from '@/lib/visit-billing-consent';
import { readVisitMeter, visitCustomerMeterStatus } from '@/lib/visit-meter';
import { readTimeSuggestion } from '@/lib/visit-time-suggestion';
import { calculateMeteredVisit } from '@/lib/visit-pricing';
import { customerApprovedCheckoutMode } from '@/lib/visit-payment-review';
import { workflowSchema } from '@/lib/visit-workflow';

const operationalClock = savedTestVisitMeter.extend({
  version: z.literal(1), bookingId: z.uuid(), approvalRevision: z.number().int().positive(),
}).strict();

type SignedInClock = NonNullable<ReturnType<typeof projectOperationalVisitArrival>> & {
  cancellationPreview?: { travelMinutes: number; travelCents: number };
};

// Only the linked, signed-in page uses this projection. The guest status and
// separate arrival-token contracts still require their existing capabilities.
export function projectOperationalSignedInVisitClock(context: Record<string, unknown>, row: {
  user_id: unknown; visit_scheduled_start: unknown; visit_scheduled_end: unknown;
}, customerId: string, ownerId: string, now: number, options?: { arrivalOnly?: boolean; cancellationPreview?: boolean; allowCustomerApprovedCancellationPreview?: boolean }): SignedInClock | null {
  if (row.user_id !== customerId || customerId === ownerId || context.requestMode !== operationalVisitMode
    || context.kind !== 'visit_request') return null;
  const workflow = workflowSchema.safeParse(context.workflow);
  if (!workflow.success) return null;

  // Require a clock written by the pinned owner at every milestone, including after arrival.
  const clock = operationalClock.safeParse(context.operationalVisitClock);
  if (!clock.success || clock.data.events[0].action !== 'depart'
    || clock.data.events[0].atMs !== Date.parse(workflow.data.startedAt ?? '')
    || clock.data.events.some(event => event.actorId !== ownerId)) return null;

  const arrival = projectOperationalVisitArrival(context, row, workflow.data.state, now);
  if (arrival || options?.arrivalOnly) return arrival;

  if (workflow.data.state !== 'in_progress' || workflow.data.endedAt !== undefined) return null;

  const offer = readTestMeteredOffer(context, row.visit_scheduled_start, row.visit_scheduled_end);
  const agreement = offer && matchingTestMeteredConsent(context.meteredBillingConsentHistory, customerId, offer);
  const booking = readTimeSuggestion(context.timeSuggestion);
  if (!agreement || !booking || booking.reply !== 'works'
    || context.customerBookedSuggestionId !== booking.id || booking.id !== clock.data.bookingId
    || booking.start !== agreement.startsAt || booking.end !== agreement.endsAt
    || clock.data.agreementId !== agreement.agreementId || clock.data.approvalRevision !== agreement.approvalRevision
    || clock.data.events.some(event => event.atMs < Date.parse(agreement.consentedAt))) return null;

  const meter = readVisitMeter(clock.data.events, now);
  if (!meter || meter.stage !== 'travel') return null;
  const status = visitCustomerMeterStatus(meter);
  if (!status) return null;
  // Preview only: read completed travel from the owner's clock and cap it
  // against the saved quote. No guessed remaining travel, work or charge.
  const canPreview = context.operationalBookingPaymentMode === 'no_charge'
    || (options?.allowCustomerApprovedCancellationPreview === true
      && context.operationalBookingPaymentMode === customerApprovedCheckoutMode);
  const estimate = options?.cancellationPreview && canPreview
    && context.operationalHostedCardTestFixture !== true && context.operationalOrdinaryCardTestEligible !== true
    ? calculateMeteredVisit(agreement.rates, agreement.capMinutes, { travelSeconds: meter.travelSeconds, workSeconds: 0 })
    : null;
  return { status, elapsedMinutes: Math.floor(meter.elapsedSeconds / 60), testMode: false as const,
    ...(estimate ? { cancellationPreview: { travelMinutes: estimate.minutes.travel, travelCents: estimate.travelCents } } : {}),
  };
}
