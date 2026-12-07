import 'server-only';
import { z } from 'zod';
import type { snapshotTestMeteredConsent } from '@/lib/visit-billing-consent';
import type { readVisitMeter } from '@/lib/visit-meter';
import { readTestMeteredCheckout } from '@/lib/visit-test-receipt';

type Agreement = NonNullable<ReturnType<typeof snapshotTestMeteredConsent>>;
type Meter = ReturnType<typeof readVisitMeter>;
const pendingCheckout = z.object({
  kind: z.literal('visit_v2_checkout_handoff'),
  status: z.literal('not_collected'),
  agreementId: z.uuid(),
  bookingId: z.uuid(),
  approvalRevision: z.number().int().positive(),
  checkoutRevision: z.number().int().positive(),
  rateVersion: z.string().min(1),
  endedAtMs: z.number().int().nonnegative(),
}).strict();

type Input = {
  bookingId: string; checkoutRevision: number; agreement: Agreement; meter: Meter; checkout: unknown;
};

function verifiedCheckout(input: Input) {
  if (input.meter?.stage !== 'checked_out') return null;
  return readTestMeteredCheckout(input.checkout, input.agreement, input.meter);
}

function handoffForVerifiedCheckout(input: Input, checkout: NonNullable<ReturnType<typeof verifiedCheckout>>) {
  // The existing immutable checkout preview remains the only source of amounts.
  const record = pendingCheckout.safeParse({
    kind: 'visit_v2_checkout_handoff', status: 'not_collected',
    agreementId: input.agreement.agreementId, bookingId: input.bookingId,
    approvalRevision: input.agreement.approvalRevision, checkoutRevision: input.checkoutRevision,
    rateVersion: input.agreement.rates.version, endedAtMs: checkout.endedAtMs,
  });
  return record.success ? record.data : null;
}

export function prepareVisitV2CheckoutHandoff(input: Input) {
  const checkout = verifiedCheckout(input);
  return checkout ? handoffForVerifiedCheckout(input, checkout) : null;
}

// Re-read using the server's saved checkout revision, not a client value.
// The resulting summary is no proof of payment; it cannot generate a receipt.
export function readVisitV2CheckoutHandoff(saved: unknown, input: Input) {
  const record = pendingCheckout.safeParse(saved);
  const checkout = verifiedCheckout(input);
  if (!record.success || !checkout) return null;
  const expected = handoffForVerifiedCheckout(input, checkout);
  if (!expected) return null;
  const fields = Object.keys(expected) as Array<keyof typeof expected>;
  return fields.every(field => record.data[field] === expected[field])
    ? { ...record.data, currency: 'usd' as const, travelCents: checkout.travelCents,
      workCents: checkout.onSiteCents, totalCents: checkout.totalCents }
    : null;
}
