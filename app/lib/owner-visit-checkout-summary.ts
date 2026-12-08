import 'server-only';

import { z } from 'zod';
import { existingVisitRehearsalMode } from '@/lib/existing-visit-rehearsal-guard.mjs';
import { matchingTestMeteredConsent, readTestMeteredOffer, savedTestVisitMeter } from '@/lib/visit-billing-consent';
import { readVisitMeter } from '@/lib/visit-meter';
import { readTestMeteredCheckout } from '@/lib/visit-test-receipt';
import { readTimeSuggestion } from '@/lib/visit-time-suggestion';
import { readVisitV2CheckoutHandoff } from '@/lib/visit-v2-checkout-handoff';

type SavedWindow = {
  user_id: string | null;
  visit_scheduled_start: string;
  visit_scheduled_end: string;
  request_mode: unknown;
  kind: unknown;
  goals: unknown;
  approval_revision: unknown;
  offer: unknown;
  booking_id: unknown;
  suggestion: unknown;
  consent_history: unknown;
  clock: unknown;
  checkout: unknown;
  handoff: unknown;
  workflow_revision: unknown;
};

const positiveRevision = z.number().int().positive();

function verifiedFictionalCheckout(row: SavedWindow, now: number) {
  if (row.request_mode !== existingVisitRehearsalMode || !row.user_id) return null;
  const offer = readTestMeteredOffer({
    kind: row.kind, goals: row.goals, billingApprovalRevision: row.approval_revision, meteredBillingOffer: row.offer,
  }, row.visit_scheduled_start, row.visit_scheduled_end);
  const booked = readTimeSuggestion(row.suggestion);
  if (!offer || !booked?.priceEstimate || booked.reply !== 'works' || row.booking_id !== booked.id
    || booked.start !== offer.startsAt || booked.end !== offer.endsAt) return null;
  const agreement = matchingTestMeteredConsent(row.consent_history, row.user_id, offer);
  const clock = savedTestVisitMeter.safeParse(row.clock);
  if (!agreement || !clock.success || clock.data.agreementId !== agreement.agreementId) return null;
  const meter = readVisitMeter(clock.data.events, now);
  if (meter?.stage === 'no_answer' && row.handoff == null && readTestMeteredCheckout(row.checkout, agreement, meter)) {
    return { outcome: 'no_answer' } as const;
  }

  const current = positiveRevision.safeParse(row.workflow_revision);
  const handoff = z.object({ checkoutRevision: positiveRevision }).safeParse(row.handoff);
  if (!current.success || !handoff.success || handoff.data.checkoutRevision > current.data) return null;
  const summary = readVisitV2CheckoutHandoff(row.handoff, {
    bookingId: booked.id, checkoutRevision: handoff.data.checkoutRevision, agreement, meter, checkout: row.checkout,
  });
  return summary ? { outcome: summary.totalCents === 0 ? 'nothing_due' : 'not_collected',
    travelCents: summary.travelCents, workCents: summary.workCents, totalCents: summary.totalCents } as const : null;
}

/** This is a schedule-day rehearsal summary, never an accounting report. No
 * live settlement verifier exists yet; amounts below cannot become revenue. */
export function summarizeOwnerVisitCheckouts(windows: readonly SavedWindow[], now: number) {
  const summary = { notCollected: 0, nothingDue: 0, noAnswer: 0, needsReview: 0, travelCents: 0, workCents: 0, totalCents: 0 };
  for (const row of windows) {
    if (row.checkout == null && row.handoff == null) continue;
    const checkout = verifiedFictionalCheckout(row, now);
    if (!checkout) summary.needsReview += 1;
    else if (checkout.outcome === 'no_answer') summary.noAnswer += 1;
    else if (checkout.outcome === 'nothing_due') summary.nothingDue += 1;
    else {
      summary.notCollected += 1;
      summary.travelCents += checkout.travelCents;
      summary.workCents += checkout.workCents;
      summary.totalCents += checkout.totalCents;
    }
  }
  return summary;
}
