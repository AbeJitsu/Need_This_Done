import 'server-only';
import { z } from 'zod';
import { matchingTestMeteredConsent, readTestMeteredOffer, savedTestVisitMeter } from '@/lib/visit-billing-consent';
import { readVisitMeter, visitCustomerMeterStatus } from '@/lib/visit-meter';
import { readTimeSuggestion } from '@/lib/visit-time-suggestion';
import type { VisitState } from '@/lib/visit-workflow';

// This distinct operational clock must be written by a trusted owner workflow.
// The rehearsal clock is never a fallback for an ordinary visit.
const operationalClockSchema = savedTestVisitMeter.extend({
  version: z.literal(1),
  bookingId: z.uuid(),
  approvalRevision: z.number().int().positive(),
}).strict();

export function projectOperationalVisitArrival(context: Record<string, unknown>, row: {
  user_id: unknown;
  visit_scheduled_start: unknown;
  visit_scheduled_end: unknown;
}, state: VisitState, now: number) {
  if (typeof row.user_id !== 'string' || !['accepted', 'card_ready', 'in_progress', 'completed'].includes(state)) return null;
  const offer = readTestMeteredOffer(context, row.visit_scheduled_start, row.visit_scheduled_end);
  const agreement = offer && matchingTestMeteredConsent(context.meteredBillingConsentHistory, row.user_id, offer);
  const booking = readTimeSuggestion(context.timeSuggestion);
  const clock = operationalClockSchema.safeParse(context.operationalVisitClock);
  if (!agreement || !booking || booking.reply !== 'works' || context.customerBookedSuggestionId !== booking.id
    || booking.start !== agreement.startsAt || booking.end !== agreement.endsAt
    || !clock.success || clock.data.bookingId !== booking.id || clock.data.agreementId !== agreement.agreementId
    || clock.data.approvalRevision !== agreement.approvalRevision
    || !clock.data.events.some(event => event.action === 'arrive')
    || clock.data.events.some(event => event.atMs < Date.parse(agreement.consentedAt))) return null;
  const meter = readVisitMeter(clock.data.events, now);
  const status = visitCustomerMeterStatus(meter);
  if (!meter || !status || (state === 'completed' && meter.stage !== 'checked_out' && meter.stage !== 'no_answer')) return null;
  return { status, elapsedMinutes: Math.floor(meter.elapsedSeconds / 60), testMode: false as const };
}
