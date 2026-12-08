import 'server-only';
import { z } from 'zod';
import { matchingTestMeteredConsent, readTestMeteredOffer, readTestVisitCustomerMeter } from '@/lib/visit-billing-consent';
import { readVisitV2CheckoutHandoff } from '@/lib/visit-v2-checkout-handoff';
import { readVisitV2SimulatedReceipt } from '@/lib/visit-v2-disposable-settlement-ledger';
import { visitMeteredConsentTestEnabled } from '@/lib/visit-request-test-mode';

export type PaymentStatus = 'not_collected' | 'nothing_due' | 'unavailable' | 'needs_review' | 'simulated_receipt';
const savedIdentity = z.object({ id: z.uuid(), user_id: z.uuid(), bookedSuggestionId: z.uuid(),
  revision: z.number().int().positive(), checkoutHandoff: z.object({ checkoutRevision: z.number().int().positive() }) });

export async function readProtectedCustomerPayment(row: {
  id: string; user_id: string; state: unknown; revision: unknown; bookedSuggestionId?: unknown;
  goal?: unknown; offer?: unknown; approvalRevision?: unknown; consentHistory?: unknown; clock?: unknown;
  scheduledStart?: unknown; scheduledEnd?: unknown; checkout?: unknown; checkoutHandoff?: unknown;
}, now: number): Promise<PaymentStatus> {
  const context = {
    kind: 'visit_request', goals: row.goal, billingApprovalRevision: row.approvalRevision,
    meteredBillingOffer: row.offer, meteredBillingConsentHistory: row.consentHistory,
    meteredVisitClock: row.clock, meteredCheckoutPreview: row.checkout,
    protectedCheckoutHandoff: row.checkoutHandoff, customerBookedSuggestionId: row.bookedSuggestionId,
    workflow: { state: row.state, revision: row.revision },
  };
  const offer = readTestMeteredOffer(context, row.scheduledStart, row.scheduledEnd);
  const agreement = matchingTestMeteredConsent(row.consentHistory, row.user_id, offer);
  const meter = readTestVisitCustomerMeter(context, row.user_id, offer, now);
  // A verified no-answer summary cannot enter checkout settlement.
  if (meter?.stage === 'no_answer') return 'not_collected';
  const identity = savedIdentity.safeParse(row);
  if (!identity.success || !agreement || meter?.stage !== 'checked_out') return 'unavailable';
  const { id, user_id: userId, revision, bookedSuggestionId: bookingId, checkoutHandoff: { checkoutRevision } } = identity.data;
  const checkout = { bookingId, checkoutRevision, agreement, meter, checkout: row.checkout };
  const handoff = readVisitV2CheckoutHandoff(row.checkoutHandoff, checkout);
  if (!handoff || checkoutRevision > revision) return 'unavailable';
  // Outside disposable proof, no payment provider or operations lookup is used.
  if (handoff.totalCents === 0) return 'nothing_due';
  if (!visitMeteredConsentTestEnabled()) return 'not_collected';
  const evidence = await readVisitV2SimulatedReceipt({
    setup: { visitId: id, userId, customerId: 'cus_FakeV2' + userId.replace(/-/g, ''),
      context, scheduledStart: row.scheduledStart, scheduledEnd: row.scheduledEnd,
      siteUrl: process.env.NEXT_PUBLIC_SITE_URL ?? '' },
    handoff: row.checkoutHandoff, checkout,
  });
  switch (evidence.outcome) {
    case 'not_recorded': return 'not_collected';
    case 'nothing_due': return 'nothing_due';
    case 'needs_review': return 'needs_review';
    case 'simulated': return 'simulated_receipt';
    case 'unverified': return 'unavailable';
  }
}
