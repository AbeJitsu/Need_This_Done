import { matchingTestMeteredConsent, readTestMeteredOffer, savedTestVisitMeter } from '@/lib/visit-billing-consent';
import { readVisitMeter, visitCustomerMeterStatus } from '@/lib/visit-meter';
import { readSavedTestVisitTip, readVisitRating } from '@/lib/visit-feedback';
import { readTestMeteredCheckout } from '@/lib/visit-test-receipt';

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
  return {
    status: visitCustomerMeterStatus(meter),
    elapsedSeconds: meter.elapsedSeconds,
    ...(owner ? { operator: { ...meter, sampledAtMs: now } } : {}),
    ...(checkout && meter.stage === 'checked_out' ? { rating: readVisitRating(row.feedback) } : {}),
    ...(tip ? { tip } : {}),
    ...(checkout ? { checkout: { ...(checkout.outcome ? { outcome: checkout.outcome } : {}),
      travelMinutes: checkout.travelMinutes, onSiteMinutes: checkout.onSiteMinutes,
      travelCents: checkout.travelCents, onSiteCents: checkout.onSiteCents, totalCents: checkout.totalCents } } : {}),
  };
}
