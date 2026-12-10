import 'server-only';

import { z } from 'zod';
import { readOperationalReceipt, receiptRow, type ReceiptRow } from '@/lib/operational-visit-receipt';
import { matchingTestMeteredConsent, readTestMeteredOffer } from '@/lib/visit-billing-consent';
import { readTimeSuggestion } from '@/lib/visit-time-suggestion';

const recordedTestSetup = z.object({
  visitId: z.uuid(),
  userId: z.uuid(),
  bookingId: z.uuid(),
  agreementId: z.uuid(),
  approvalRevision: z.number().int().positive(),
  rateVersion: z.string().min(1).max(64),
  mode: z.literal('test_setup_only'),
}).strict();

/**
 * Internal offline-only read of the same saved checkout as the customer
 * receipt. Pass only a marker from server-side test setup verification, never
 * a browser response or saved customer input. This has no settlement action.
 */
export function projectOperationalVisitTestSettlement(
  row: ReceiptRow,
  ownerId: string,
  now: number,
  setup?: unknown,
) {
  if (process.env.OFFLINE_ASSEMBLY_PROOF !== 'true' || process.env.STRIPE_INVOICE_PROVIDER !== 'disabled'
    || !z.uuid().safeParse(ownerId).success || !Number.isSafeInteger(now)) {
    return { outcome: 'unverified' } as const;
  }

  const saved = receiptRow.safeParse(row);
  if (!saved.success || saved.data.user_id === ownerId) return { outcome: 'unverified' } as const;
  const visit = saved.data;
  const receipt = readOperationalReceipt(visit, ownerId, now);
  if (!receipt) return { outcome: 'unverified' } as const;
  if (receipt.outcome === 'no_answer') return { outcome: 'no_answer', payment: receipt.payment } as const;
  if (receipt.totalCents === 0) {
    return { outcome: 'nothing_due', payment: receipt.payment, totalCents: 0 } as const;
  }

  // The receipt already binds these reads to the closed owner clock and
  // reserved slot. Check the setup against that exact saved booking, not the
  // mutable receipt revision (rating and review changes can advance it).
  const context = visit.intake_context;
  const offer = readTestMeteredOffer(context, visit.visit_scheduled_start, visit.visit_scheduled_end);
  const agreement = offer && matchingTestMeteredConsent(context.meteredBillingConsentHistory, visit.user_id, offer);
  const booking = readTimeSuggestion(context.timeSuggestion);
  const marker = recordedTestSetup.safeParse(setup);
  const matchesSetup = agreement && booking && marker.success
    && marker.data.visitId === visit.id && marker.data.userId === visit.user_id
    && marker.data.bookingId === booking.id && marker.data.agreementId === agreement.agreementId
    && marker.data.approvalRevision === agreement.approvalRevision
    && marker.data.rateVersion === agreement.rates.version;
  const totals = {
    payment: receipt.payment,
    travelCents: receipt.travelCents,
    onSiteCents: receipt.onSiteCents,
    totalCents: receipt.totalCents,
  };
  return matchesSetup
    ? { outcome: 'test_setup_verified', ...totals } as const
    : { outcome: 'setup_unverified', ...totals } as const;
}
