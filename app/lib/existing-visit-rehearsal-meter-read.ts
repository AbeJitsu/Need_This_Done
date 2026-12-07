import { matchingTestMeteredConsent, readTestMeteredOffer, savedTestVisitMeter } from '@/lib/visit-billing-consent';
import { readVisitMeter, visitCustomerMeterStatus } from '@/lib/visit-meter';
import { readSavedTestVisitTip, readVisitRating } from '@/lib/visit-feedback';
import { readTestMeteredCheckout } from '@/lib/visit-test-receipt';
import { calculateMeteredVisit } from '@/lib/visit-pricing';

// Use the recorded departure plus the accepted manual drive estimate. Do
// not echo the departure timestamp, prior stop, or any location to the customer.
const arrivalRoundingMs = 5 * 60_000;
function estimatedArrival(events: readonly { action: string; atMs: number }[], driveMinutes: number, now: number) {
  const departure = events.find(event => event.action === 'depart');
  if (!departure) return null;
  let pauseStarted: number | undefined;
  let pausedMs = 0;
  for (const event of events) {
    if (event.action === 'pause') pauseStarted = event.atMs;
    if (event.action === 'resume' && pauseStarted !== undefined) {
      pausedMs += event.atMs - pauseStarted;
      pauseStarted = undefined;
    }
  }
  const expectedMs = departure.atMs + driveMinutes * 60_000 + pausedMs;
  const roundedMs = Math.ceil(expectedMs / arrivalRoundingMs) * arrivalRoundingMs;
  if (!Number.isSafeInteger(roundedMs) || roundedMs > 8.64e15) return null;
  return { around: new Date(roundedMs).toISOString(), past: now > roundedMs };
}

export function projectExistingRehearsalMeter(row: {
  offer?: unknown; approvalRevision?: unknown; consentHistory?: unknown; scheduledStart?: unknown; scheduledEnd?: unknown;
  user_id: string; clock?: unknown; checkout?: unknown; feedback?: unknown; tip?: unknown;
}, now: number, owner: boolean) {
  const scope = row.offer && typeof row.offer === 'object' && 'scope' in row.offer ? row.offer.scope : undefined;
  const offer = readTestMeteredOffer({ kind: 'visit_request', goals: scope, billingApprovalRevision: row.approvalRevision,
    meteredBillingOffer: row.offer }, row.scheduledStart, row.scheduledEnd);
  const agreement = offer && matchingTestMeteredConsent(row.consentHistory, row.user_id, offer);
  if (!agreement) return null;
  const saved = savedTestVisitMeter.safeParse(row.clock);
  if (row.clock != null && (!saved.success || saved.data.agreementId !== agreement.agreementId)) return null;
  const meter = readVisitMeter(saved.success ? saved.data.events : [], now);
  if (!meter) return null;
  const checkout = readTestMeteredCheckout(row.checkout, agreement, meter);
  const tip = checkout && meter.stage === 'checked_out' ? readSavedTestVisitTip(row.tip, checkout.onSiteCents) : null;
  const eta = meter.stage === 'travel' && !meter.paused && saved.success
    ? estimatedArrival(saved.data.events, agreement.estimateMinutes.travel, now) : null;
  const active = meter.stage === 'travel' || meter.stage === 'waiting' || meter.stage === 'with_customer';
  const running = active ? calculateMeteredVisit(agreement.rates, agreement.capMinutes, {
    travelSeconds: meter.travelSeconds, workSeconds: meter.onSiteSeconds,
  }) : null;
  return {
    status: visitCustomerMeterStatus(meter),
    ...(eta ? { eta } : {}),
    ...(running ? { runningEstimate: {
      travelCents: running.travelCents, onSiteCents: running.workCents, totalCents: running.totalCents,
      travelAtLimit: meter.travelSeconds >= agreement.capMinutes.travel * 60,
      onSiteAtLimit: meter.stage !== 'travel' && meter.onSiteSeconds >= agreement.capMinutes.work * 60,
    } } : {}),
    elapsedSeconds: meter.elapsedSeconds,
    ...(owner ? { operator: { ...meter, sampledAtMs: now } } : {}),
    ...(checkout && meter.stage === 'checked_out' ? { rating: readVisitRating(row.feedback) } : {}),
    ...(tip ? { tip } : {}),
    ...(checkout ? { checkout: { ...(checkout.outcome ? { outcome: checkout.outcome } : {}),
      travelMinutes: checkout.travelMinutes, onSiteMinutes: checkout.onSiteMinutes,
      travelCents: checkout.travelCents, onSiteCents: checkout.onSiteCents, totalCents: checkout.totalCents } } : {}),
  };
}
