import 'server-only';
import type { z } from 'zod';
import {
  hostedStripeTestPreBookingCardSettings, operationalBookedStripeTestCardKey, readHostedPreviewBookedStripeTestCard,
} from '@/lib/operational-pre-booking-stripe-test';
import { projectOperationalOwnerClock, type operationalClockRow } from '@/lib/operational-visit-clock';
import { readOperationalReceipt } from '@/lib/operational-visit-receipt';
import { matchingTestMeteredConsent, readTestMeteredOffer, savedTestVisitMeter } from '@/lib/visit-billing-consent';
import { readVisitMeter } from '@/lib/visit-meter';
import { readTimeSuggestion } from '@/lib/visit-time-suggestion';

export function hostedOperationalOwnerClockSettings() {
  return process.env.CALMER_HOSTED_PRE_BOOKING_STRIPE_TEST_OWNER_CLOCK_ENABLED === 'true'
    ? hostedStripeTestPreBookingCardSettings() : null;
}

type Settings = NonNullable<ReturnType<typeof hostedOperationalOwnerClockSettings>>;
type ClockRow = z.infer<typeof operationalClockRow>;

/** Read only the saved test-card association. No Stripe operations. */
export function matchesHostedOperationalOwnerClockFixture(row: ClockRow, settings: Settings) {
  const context = row.intake_context;
  if (row.id !== settings.visitId || row.user_id !== settings.userId
    || context.operationalHostedCardTestFixture !== true || context.operationalBookingPaymentMode !== 'no_charge') return false;
  const offer = readTestMeteredOffer(context, row.visit_scheduled_start, row.visit_scheduled_end);
  const agreement = offer && matchingTestMeteredConsent(context.meteredBillingConsentHistory, row.user_id, offer);
  const booking = readTimeSuggestion(context.timeSuggestion);
  if (!agreement || !booking || booking.reply !== 'works' || context.customerBookedSuggestionId !== booking.id
    || booking.start !== agreement.startsAt || booking.end !== agreement.endsAt) return false;
  return readHostedPreviewBookedStripeTestCard({
    visitId: row.id, userId: row.user_id, bookingId: booking.id, agreementId: agreement.agreementId,
    approvalRevision: agreement.approvalRevision, rateVersion: agreement.rates.version,
  }, context[operationalBookedStripeTestCardKey]) !== null;
}

export function projectHostedOperationalOwnerClock(row: ClockRow, settings: Settings, now: number) {
  if (!matchesHostedOperationalOwnerClockFixture(row, settings)) return null;
  const active = projectOperationalOwnerClock(row, settings.ownerId, now);
  if (active) return { ...active, payment: 'disabled' as const };

  // A completed clock remains visible on refresh, but cannot be restarted.
  // Reuse receipt evidence to validate the same booking, actor and end time.
  const receipt = readOperationalReceipt(row, settings.ownerId, now);
  const clock = savedTestVisitMeter.loose().safeParse(row.intake_context.operationalVisitClock);
  const meter = clock.success && readVisitMeter(clock.data.events, now);
  if (!receipt || !meter || (meter.stage !== 'checked_out' && meter.stage !== 'no_answer')) return null;
  return { revision: receipt.revision, actions: [], stage: meter.stage, paused: meter.paused,
    elapsedSeconds: meter.elapsedSeconds, payment: 'disabled' as const };
}
