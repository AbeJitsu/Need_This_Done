// Candidate pricing only. No clock, database, or payment operations.
export const visitMeteredRateVersion = 'visit-travel-work-v2';

// Older fixtures become metered only when a quote or assent has been stored.
export function isMeteredVisitRecord(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  return record.rateVersion === visitMeteredRateVersion
    || record.meteredBillingOffer !== undefined || record.meteredBillingConsentHistory !== undefined;
}
export const visitMeteredRates = Object.freeze({
  version: visitMeteredRateVersion,
  travelRateCentsPerMinute: 100,
  workRateCentsPerMinute: 100,
});
// Card authorization only: not a deposit, billable minimum, or cancellation fee.
export const visitBookingHoldPolicy = Object.freeze({
  version: 'visit_booking_hold_v1',
  amountCents: 5_000,
  currency: 'usd',
  timing: 'at_booking',
  renewal: 'after_verified_expiration',
} as const);

type Rates = { version: string; travelRateCentsPerMinute: number; workRateCentsPerMinute: number };
type Minutes = { travel: number; work: number };
const wholeCount = (value: number) => Number.isSafeInteger(value) && value >= 0;

export function completedVisitMinutes(seconds: number) {
  return wholeCount(seconds) ? Math.floor(seconds / 60) : null;
}

// Use the rates captured for this agreement, not current defaults, at settlement.
export function estimateMeteredVisit(rates: Rates, minutes: Minutes) {
  if (rates.version !== visitMeteredRateVersion
    || !wholeCount(rates.travelRateCentsPerMinute) || !wholeCount(rates.workRateCentsPerMinute)
    || !wholeCount(minutes.travel) || !wholeCount(minutes.work)) return null;
  const travelCents = minutes.travel * rates.travelRateCentsPerMinute;
  const workCents = minutes.work * rates.workRateCentsPerMinute;
  const totalCents = travelCents + workCents;
  return wholeCount(totalCents) ? { travelCents, workCents, totalCents } : null;
}

export function calculateMeteredVisit(rates: Rates, approved: Minutes, eligibleSeconds: { travelSeconds: number; workSeconds: number }) {
  const actualTravel = completedVisitMinutes(eligibleSeconds.travelSeconds);
  const actualWork = completedVisitMinutes(eligibleSeconds.workSeconds);
  if (actualTravel === null || actualWork === null || !estimateMeteredVisit(rates, approved)) return null;
  const minutes = { travel: Math.min(actualTravel, approved.travel), work: Math.min(actualWork, approved.work) };
  const price = estimateMeteredVisit(rates, minutes);
  if (!price) return null;
  return { ...price, minutes, travelOverCap: actualTravel > approved.travel, workOverCap: actualWork > approved.work };
}

// Preview inputs are illustrative, not an ETA, availability check or approval.
export const visitEstimateSettings = Object.freeze({
  defaultWorkMinutes: 30,
  defaultTravelMinutes: 20,
  maxWorkMinutes: 480,
  maxTravelMinutes: 180,
  quickWorkMinutes: [20, 30, 45, 60] as readonly number[],
});
export const formatVisitPrice = (cents: number) => new Intl.NumberFormat('en-US', {
  style: 'currency', currency: 'USD', minimumFractionDigits: 0, maximumFractionDigits: 2,
}).format(cents / 100);
export const visitTravelRateLabel = formatVisitPrice(visitMeteredRates.travelRateCentsPerMinute) + ' per minute of travel';
export const visitWorkRateLabel = formatVisitPrice(visitMeteredRates.workRateCentsPerMinute) + ' per minute of work';
