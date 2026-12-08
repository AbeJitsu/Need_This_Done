import 'server-only';

import { z } from 'zod';
import { existingVisitRehearsalMode } from '@/lib/existing-visit-rehearsal-guard.mjs';
import { matchingTestMeteredConsent, readTestMeteredOffer, savedTestVisitMeter } from '@/lib/visit-billing-consent';
import { readVisitMeter } from '@/lib/visit-meter';
import { readTestMeteredCheckout } from '@/lib/visit-test-receipt';
import { readTimeSuggestion } from '@/lib/visit-time-suggestion';
import { prepareDisabledVisitV2Settlement } from '@/lib/visit-v2-settlement-handoff';

type SavedWindow = {
  id: string;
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
  if (meter?.stage !== 'checked_out') return null;
  // The rehearsal card marker is not verified provider setup evidence.
  const settlement = prepareDisabledVisitV2Settlement({
    visitId: row.id,
    context: {
      workflow: { revision: current.data }, protectedCheckoutHandoff: row.handoff,
      meteredCheckoutPreview: row.checkout, meteredVisitClock: row.clock,
    },
    checkout: { bookingId: booked.id, checkoutRevision: handoff.data.checkoutRevision, agreement, meter, checkout: row.checkout },
  });
  if (settlement.outcome === 'nothing_due') return { outcome: 'nothing_due' } as const;
  if (settlement.outcome !== 'setup_unverified') return null;
  const { travelCents, workCents, totalCents } = settlement.summary;
  return { outcome: 'not_collected', travelCents, workCents, totalCents } as const;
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
