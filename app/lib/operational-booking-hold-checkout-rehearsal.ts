import 'server-only';

import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { localOperationalClockNoticeSettings } from '@/lib/operational-visit-clock';
import { readFrozenOperationalVisitCheckout, type ReceiptRow } from '@/lib/operational-visit-receipt';
import { ordinaryBookingHoldAttempt, ordinaryBookingHoldAttemptKey, ordinaryBookingHoldConsentKey,
  planOrdinaryBookingHoldCheckout, readOrdinaryBookingHoldConsent } from '@/lib/ordinary-visit-booking-hold';
import { visitOptionalTipChoices, visitTipPercent } from '@/lib/visit-feedback';
import { visitBookingHoldPolicy as policy } from '@/lib/visit-pricing';

const cents = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
export const bookingHoldCheckoutRehearsalInput = z.object({
  action: z.literal('simulate_booking_hold_checkout'),
  revision: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER - 1),
  totalCents: cents, approveExactTestTotal: z.literal(true),
}).strict();

export const bookingHoldTipRehearsalInput = bookingHoldCheckoutRehearsalInput.omit({ approveExactTestTotal: true }).extend({
  action: z.literal('simulate_booking_hold_tip'),
  confirmExactTestTip: z.literal(true),
  percent: visitTipPercent,
  tipCents: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
}).strict();

export const bookingHoldCheckoutRehearsalKey = 'operationalBookingHoldCheckoutRehearsal';
export function localBookingHoldCheckoutRehearsalSettings() {
  return process.env.CALMER_OPERATIONAL_VISIT_RECEIPT_ENABLED === 'true'
    && process.env.CALMER_BOOKING_HOLD_CHECKOUT_REHEARSAL_ENABLED === 'true'
    && process.env.VISIT_STRIPE_SANDBOX_MODE !== 'approved-test'
    ? localOperationalClockNoticeSettings() : null;
}

type Pin = NonNullable<ReturnType<typeof localBookingHoldCheckoutRehearsalSettings>>;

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
  if (!stored.success || !consent || card?.mode !== 'test'
    || card.stripeAccountId !== 'acct_Fictional' || card.stripeCustomerId !== 'cus_Fictional'
    || card.paymentMethodId !== 'pm_Fictional' || !stored.data.intentId?.startsWith('pi_Fictional')
    || stored.data.captureBeforeMs === null) return null;
  const { agreement, booking, checkout, end } = current;
  const currentBooking = { visitId: row.id, userId: row.user_id, proposalId: booking.id,
    quoteRevision: agreement.approvalRevision, startsAtMs: Date.parse(booking.start), card };
  const { travelMinutes, onSiteMinutes, travelCents, onSiteCents, totalCents } = checkout;
  const saved = stored.data;
  const plan = planOrdinaryBookingHoldCheckout({
    currentBooking, savedConsent: consent, savedAttempt: saved, now,
    providerHold: { bindingDigest: saved.bindingDigest, generation: saved.generation, intentId: saved.intentId, card, readAtMs: now,
      captureMethod: 'manual', amountCents: policy.amountCents, currency: policy.currency, status: 'requires_capture',
      captureBeforeMs: saved.captureBeforeMs, amountCapturable: policy.amountCents, amountReceived: 0, cancellationReason: null, canceledAtMs: null },
    checkout: { approvedAtMs: now, authorizedTotalCents: input.totalCents, settlementState: 'none',
      approvedBasis: { visitId: row.id, userId: row.user_id, bookingId: booking.id, agreementId: agreement.agreementId,
        approvalRevision: agreement.approvalRevision, rateVersion: agreement.rates.version, endedAtMs: end, currency: policy.currency,
        travelMinutes, onSiteMinutes, travelCents, onSiteCents, totalCents } },
  });
  if (plan.outcome === 'needs_review') return null;
  if (plan.outcome === 'authorize_replacement') {
    if (Object.prototype.hasOwnProperty.call(context, bookingHoldCheckoutRehearsalKey)) return null;
    return { state: 'replacement_required', view: { outcome: 'test_hold_replacement_required', revision: current.revision,
      totalCents, charge: 'disabled' } } as const;
  }
  const record = { kind: 'fictional_hold_checkout_v1', revision: current.revision, ...plan } as const;
  const view = { outcome: 'test_hold_capture_simulated', revision: current.revision, totalCents,
    releasedCents: plan.releaseRemainderCents, charge: 'disabled' } as const;
  if (Object.prototype.hasOwnProperty.call(context, bookingHoldCheckoutRehearsalKey)) {
    return isDeepStrictEqual(context[bookingHoldCheckoutRehearsalKey], record) ? { state: 'unchanged', view } as const : null;
  }
  return { state: 'new', view, next: { ...context, [bookingHoldCheckoutRehearsalKey]: record } } as const;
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
export function readBookingHoldCheckoutRehearsal(row: ReceiptRow, pin: Pin, now: number) {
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
    return { ...status, stage: base.state === 'replacement_required' ? 'replacement_required' : 'review_total' } as const;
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
