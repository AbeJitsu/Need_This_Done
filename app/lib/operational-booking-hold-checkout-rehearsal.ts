import 'server-only';

import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { localOperationalClockNoticeSettings } from '@/lib/operational-visit-clock';
import { readFrozenOperationalVisitCheckout, type ReceiptRow } from '@/lib/operational-visit-receipt';
import { ordinaryBookingHoldAttempt, ordinaryBookingHoldAttemptKey, ordinaryBookingHoldConsentKey,
  createOrdinaryBookingHoldConsent, planOrdinaryVisitBookingHold, planOrdinaryBookingHoldCheckout, readOrdinaryBookingHoldConsent } from '@/lib/ordinary-visit-booking-hold';
import { visitOptionalTipChoices, visitTipPercent } from '@/lib/visit-feedback';
import { visitPreferenceDateAllowed } from '@/lib/visit-scheduling';
import { visitBookingHoldPolicy as policy } from '@/lib/visit-pricing';

const cents = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
export const bookingHoldCheckoutRehearsalInput = z.object({
  action: z.literal('simulate_booking_hold_checkout'),
  revision: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER - 1),
  totalCents: cents, approveExactTestTotal: z.literal(true),
  acknowledgeTemporaryOverlap: z.literal(true).optional(),
}).strict();

export const bookingHoldTipRehearsalInput = bookingHoldCheckoutRehearsalInput.omit({ approveExactTestTotal: true, acknowledgeTemporaryOverlap: true }).extend({
  action: z.literal('simulate_booking_hold_tip'),
  confirmExactTestTip: z.literal(true),
  percent: visitTipPercent,
  tipCents: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
}).strict();

const nextVisitChoice = z.discriminatedUnion('choice', [
  z.object({ choice: z.literal('not_now') }).strict(),
  z.object({ choice: z.literal('preferred_date'), date: z.iso.date() }).strict(),
]);
export const bookingHoldNextVisitRehearsalInput = bookingHoldCheckoutRehearsalInput.omit({ approveExactTestTotal: true, acknowledgeTemporaryOverlap: true }).extend({
  action: z.literal('save_fictional_next_visit'), nextVisit: nextVisitChoice,
}).strict();
export const bookingHoldNextVisitRehearsalKey = 'operationalBookingHoldNextVisitRehearsal';

export const bookingHoldCheckoutRehearsalKey = 'operationalBookingHoldCheckoutRehearsal';
export function localBookingHoldCheckoutRehearsalSettings() {
  return process.env.CALMER_OPERATIONAL_VISIT_RECEIPT_ENABLED === 'true'
    && process.env.CALMER_BOOKING_HOLD_CHECKOUT_REHEARSAL_ENABLED === 'true'
    && process.env.VISIT_STRIPE_SANDBOX_MODE !== 'approved-test'
    ? localOperationalClockNoticeSettings() : null;
}

type Pin = NonNullable<ReturnType<typeof localBookingHoldCheckoutRehearsalSettings>>;

const fictionalHoldCard = { mode: 'test', stripeAccountId: 'acct_Fictional', stripeCustomerId: 'cus_Fictional',
  paymentMethodId: 'pm_Fictional' } as const;

export function planFictionalBookingHold(booking: {
  visitId: string; userId: string; proposalId: string; quoteRevision: number; startsAtMs: number;
}, endsAtMs: number, now: number) {
  const currentBooking = { ...booking, card: fictionalHoldCard };
  const consent = createOrdinaryBookingHoldConsent(currentBooking, now);
  if (!consent || !Number.isSafeInteger(endsAtMs) || endsAtMs <= currentBooking.startsAtMs) return null;
  const draft = planOrdinaryVisitBookingHold({ currentBooking, savedConsent: consent, now,
    bookingState: 'pending', savedAttempt: undefined, providerHold: undefined });
  if (draft.outcome !== 'claim_authorization') return null;
  const attempt = { ...draft.next, intentId: 'pi_Fictional' + draft.next.bindingDigest,
    captureBeforeMs: endsAtMs + 60 * 60 * 1000 };
  const hold = planOrdinaryVisitBookingHold({ currentBooking, savedConsent: consent, now,
    bookingState: 'pending', savedAttempt: attempt,
    providerHold: { intentId: attempt.intentId, bindingDigest: attempt.bindingDigest, generation: attempt.generation,
      card: fictionalHoldCard, readAtMs: now, amountCents: policy.amountCents, currency: policy.currency,
      status: 'requires_capture', captureMethod: 'manual', captureBeforeMs: attempt.captureBeforeMs,
      amountCapturable: policy.amountCents, amountReceived: 0, cancellationReason: null, canceledAtMs: null },
  });
  return hold.outcome === 'held' ? { [ordinaryBookingHoldConsentKey]: consent, [ordinaryBookingHoldAttemptKey]: attempt } : null;
}


/** Connect the real frozen meter calculation to a fictional hold on a pinned
 * loopback fixture. This module cannot contact a payment provider. */
export function planBookingHoldCheckoutRehearsal(row: ReceiptRow, pin: Pin, now: number,
  input: z.infer<typeof bookingHoldCheckoutRehearsalInput>) {
  const context = row.intake_context;
  if (!isDeepStrictEqual(pin, localBookingHoldCheckoutRehearsalSettings())
    || row.id !== pin.visitId || row.user_id !== pin.userId || !row.email.endsWith('.invalid')
    || context.operationalBookingHoldCheckoutFixture !== true) return null;
  const current = readFrozenOperationalVisitCheckout(row, pin.ownerId, now, 'no_charge');
  if (!current || current.checkout.outcome === 'no_answer' || current.revision !== input.revision
    || current.checkout.totalCents !== input.totalCents || input.approveExactTestTotal !== true) return null;
  const stored = ordinaryBookingHoldAttempt.safeParse(context[ordinaryBookingHoldAttemptKey]);
  const consent = readOrdinaryBookingHoldConsent(context[ordinaryBookingHoldConsentKey]);
  const card = consent?.booking.card;
  if (!stored.success || !consent || !card || !isDeepStrictEqual(card, fictionalHoldCard)
    || !stored.data.intentId?.startsWith('pi_Fictional') || stored.data.captureBeforeMs === null) return null;
  const { agreement, booking, checkout, end } = current;
  const currentBooking = { visitId: row.id, userId: row.user_id, proposalId: booking.id,
    quoteRevision: agreement.approvalRevision, startsAtMs: Date.parse(booking.start), card };
  const { travelMinutes, onSiteMinutes, travelCents, onSiteCents, totalCents } = checkout;
  const saved = stored.data;
  const hasSavedCheckout = Object.prototype.hasOwnProperty.call(context, bookingHoldCheckoutRehearsalKey);
  const old = context[bookingHoldCheckoutRehearsalKey];
  const hasRecordedTime = old !== null && typeof old === 'object' && Object.prototype.hasOwnProperty.call(old, 'simulatedAtMs');
  const recorded = z.object({ simulatedAtMs: z.number().int().positive().max(Number.MAX_SAFE_INTEGER) }).safeParse(old);
  if (hasRecordedTime && (!recorded.success || recorded.data.simulatedAtMs < end || recorded.data.simulatedAtMs > now)) return null;
  // The provider is a fixture, but the original active window is still
  // enforced. On replay validate the frozen record at the time it was
  // settled, not against the current time when a held amount may have expired.
  const checkedAt = recorded.success ? recorded.data.simulatedAtMs : now;
  const plan = planOrdinaryBookingHoldCheckout({
    currentBooking, savedConsent: consent, savedAttempt: saved, now: checkedAt,
    providerHold: { bindingDigest: saved.bindingDigest, generation: saved.generation, intentId: saved.intentId, card, readAtMs: checkedAt,
      captureMethod: 'manual', amountCents: policy.amountCents, currency: policy.currency, status: 'requires_capture',
      captureBeforeMs: saved.captureBeforeMs, amountCapturable: policy.amountCents, amountReceived: 0, cancellationReason: null, canceledAtMs: null },
    checkout: { approvedAtMs: checkedAt, authorizedTotalCents: input.totalCents, settlementState: 'none',
      approvedBasis: { visitId: row.id, userId: row.user_id, bookingId: booking.id, agreementId: agreement.agreementId,
        approvalRevision: agreement.approvalRevision, rateVersion: agreement.rates.version, endedAtMs: end, currency: policy.currency,
        travelMinutes, onSiteMinutes, travelCents, onSiteCents, totalCents } },
  });
  if (plan.outcome === 'needs_review') return null;
  const replacing = plan.outcome === 'authorize_replacement';
  if (!replacing && input.acknowledgeTemporaryOverlap) return null;
  if (replacing && !hasSavedCheckout && !input.acknowledgeTemporaryOverlap) {
    return { state: 'replacement_required', view: { outcome: 'test_hold_replacement_required', revision: current.revision,
      totalCents, charge: 'disabled' } } as const;
  }
  // One local compare-and-swap records the completed simulation. No step
  // can contact a provider, take a partial payment, or leave a second hold.
  const record = replacing
    ? { kind: 'fictional_hold_replacement_checkout_v1', revision: current.revision, ...plan,
      acknowledgedTemporaryOverlap: true, original: 'released_without_payment', replacement: 'full_amount_settled' } as const
    : { kind: 'fictional_hold_checkout_v1', revision: current.revision, ...plan } as const;
  const persistedRecord = { ...record, simulatedAtMs: checkedAt };
  const view = replacing
    ? { outcome: 'test_hold_replacement_checkout_simulated', revision: current.revision, totalCents, charge: 'disabled' } as const
    : { outcome: 'test_hold_capture_simulated', revision: current.revision, totalCents,
      releasedCents: plan.releaseRemainderCents, charge: 'disabled' } as const;
  if (hasSavedCheckout) {
    return isDeepStrictEqual(old, hasRecordedTime ? persistedRecord : record) ? { state: 'unchanged', view } as const : null;
  }
  return { state: 'new', view, next: { ...context, [bookingHoldCheckoutRehearsalKey]: persistedRecord } } as const;
}


export const bookingHoldTipRehearsalKey = 'operationalBookingHoldTipRehearsal';

/** Record a fictional outcome on the same protected checkout row. This
 * consumes only an already recorded base rehearsal, not a provider result. */
export function planBookingHoldTipRehearsal(row: ReceiptRow, pin: Pin, now: number,
  input: z.infer<typeof bookingHoldTipRehearsalInput>) {
  if (input.confirmExactTestTip !== true) return null;
  const base = planBookingHoldCheckoutRehearsal(row, pin, now, {
    action: 'simulate_booking_hold_checkout', revision: input.revision, totalCents: input.totalCents, approveExactTestTotal: true,
  });
  if (base?.state !== 'unchanged') return null;
  const current = readFrozenOperationalVisitCheckout(row, pin.ownerId, now, 'no_charge');
  if (!current || current.checkout.outcome === 'no_answer') return null;
  const selected = visitOptionalTipChoices(current.checkout.onSiteCents)
    .find(choice => choice.percent === input.percent && choice.cents === input.tipCents);
  if (!selected) return null;
  const context = row.intake_context;
  const record = { kind: 'fictional_hold_tip_v1', revision: input.revision, totalCents: input.totalCents,
    agreementId: current.agreement.agreementId, bookingId: current.booking.id, endedAtMs: current.end,
    laborCents: current.checkout.onSiteCents, ...selected } as const;
  const view = { outcome: selected.percent === 0 ? 'test_hold_no_tip' : 'test_hold_tip_simulated',
    revision: input.revision, totalCents: input.totalCents, percent: selected.percent, tipCents: selected.cents, charge: 'disabled' } as const;
  if (Object.prototype.hasOwnProperty.call(context, bookingHoldTipRehearsalKey)) {
    return isDeepStrictEqual(context[bookingHoldTipRehearsalKey], record) ? { state: 'unchanged', view } as const : null;
  }
  return { state: 'new', view, next: { ...context, [bookingHoldTipRehearsalKey]: record } } as const;
}

/** Restore the protected checkout at its saved step. Validate through the
 * same planners used by POST and return no raw booking or payment identifiers. */
function readFictionalCheckoutStage(row: ReceiptRow, pin: Pin, now: number) {
  const current = readFrozenOperationalVisitCheckout(row, pin.ownerId, now, 'no_charge');
  if (!current || current.checkout.outcome === 'no_answer') return null;
  const { revision, checkout: { totalCents } } = current;
  const base = planBookingHoldCheckoutRehearsal(row, pin, now, {
    action: 'simulate_booking_hold_checkout', revision, totalCents, approveExactTestTotal: true,
  });
  if (!base) return null;
  const context = row.intake_context;
  const status = { revision, totalCents, charge: 'disabled' } as const;
  if (!Object.prototype.hasOwnProperty.call(context, bookingHoldTipRehearsalKey)) {
    if (base.state === 'unchanged') return { ...status, stage: 'choose_tip' } as const;
    return base.state === 'replacement_required' ? { ...status, stage: 'replacement_required' } as const
      : { ...status, stage: 'review_total' } as const;
  }
  if (base.state !== 'unchanged') return null;
  const choice = z.object({ percent: visitTipPercent, cents: bookingHoldTipRehearsalInput.shape.tipCents })
    .safeParse(context[bookingHoldTipRehearsalKey]);
  if (!choice.success) return null;
  const tip = planBookingHoldTipRehearsal(row, pin, now, {
    action: 'simulate_booking_hold_tip', revision, totalCents, confirmExactTestTip: true,
    percent: choice.data.percent, tipCents: choice.data.cents,
  });
  return tip?.state === 'unchanged' ? { ...status, stage: 'tip_saved', tip: choice.data } as const : null;
}

function readFictionalNextVisit(row: ReceiptRow, checkout: Extract<NonNullable<ReturnType<typeof readFictionalCheckoutStage>>, { stage: 'tip_saved' }>) {
  if (!Object.prototype.hasOwnProperty.call(row.intake_context, bookingHoldNextVisitRehearsalKey)) return null;
  const record = z.object({ kind: z.literal('fictional_hold_next_visit_v1'), revision: z.number().int(),
    totalCents: cents, tip: z.object({ percent: visitTipPercent, cents: bookingHoldTipRehearsalInput.shape.tipCents }).strict(),
    nextVisit: nextVisitChoice }).strict().safeParse(row.intake_context[bookingHoldNextVisitRehearsalKey]);
  return record.success && record.data.revision === checkout.revision && record.data.totalCents === checkout.totalCents
    && isDeepStrictEqual(record.data.tip, checkout.tip) ? record.data.nextVisit : undefined;
}

export function readBookingHoldCheckoutRehearsal(row: ReceiptRow, pin: Pin, now: number) {
  const checkout = readFictionalCheckoutStage(row, pin, now);
  if (checkout?.stage !== 'tip_saved') return checkout;
  const nextVisit = readFictionalNextVisit(row, checkout);
  return nextVisit === undefined ? null : { ...checkout, nextVisit };
}

/** Save a preference only. This never creates an appointment or a new request. */
export function planBookingHoldNextVisitRehearsal(row: ReceiptRow, pin: Pin, now: number,
  input: z.infer<typeof bookingHoldNextVisitRehearsalInput>) {
  const checkout = readBookingHoldCheckoutRehearsal(row, pin, now);
  if (checkout?.stage !== 'tip_saved' || checkout.revision !== input.revision || checkout.totalCents !== input.totalCents) return null;
  const { nextVisit } = input;
  const view = { outcome: 'fictional_next_visit_saved', revision: input.revision, totalCents: input.totalCents,
    nextVisit, reserved: false, charge: 'disabled' } as const;
  if (checkout.nextVisit) return isDeepStrictEqual(checkout.nextVisit, nextVisit) ? { state: 'unchanged', view } as const : null;
  if (nextVisit.choice === 'preferred_date' && !visitPreferenceDateAllowed(nextVisit.date, now)) return null;
  const record = { kind: 'fictional_hold_next_visit_v1', revision: checkout.revision, totalCents: checkout.totalCents,
    tip: checkout.tip, nextVisit } as const;
  return { state: 'new', view, next: { ...row.intake_context, [bookingHoldNextVisitRehearsalKey]: record } } as const;
}
