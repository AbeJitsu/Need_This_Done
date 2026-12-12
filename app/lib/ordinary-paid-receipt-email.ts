import 'server-only';

import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { ordinaryVisitReceiptPageSettings } from '@/lib/operational-visit-booking';
import { receiptRow } from '@/lib/operational-visit-receipt';
import { readOrdinaryBookedLiveCard } from '@/lib/ordinary-booked-live-card';
import { planOrdinaryFinalPaymentAuthorization } from '@/lib/ordinary-final-payment-authorization';
import { ordinaryPaidWitness, type OrdinaryPaidWitness } from '@/lib/ordinary-live-paid-witness';
import { ordinaryVisitPaymentReview } from '@/lib/ordinary-visit-payment-approval';
import { configuredVisitEmailLinks } from '@/lib/visit-email-content';
import { prepareLedgerBackedVisitEmail } from '@/lib/visit-lifecycle-delivery';

type CheckoutKey = Pick<OrdinaryPaidWitness, 'stripeAccountId' | 'intentId' | 'stageDigest'>;
const email = z.email();
const disabled = { outcome: 'disabled' } as const;
const reviewNeeded = { outcome: 'needs_review' } as const;

/**
 * Read-only preparation seam for ordinary paid mail. There is intentionally no
 * route. An owner-confirmed caller must supply an independently persisted
 * verified paid witness from a server-only reader, never a
 * browser status or approval/dispatch marker, and recheck before dispatch.
 */
export async function prepareOrdinaryPaidReceiptEmail(input: {
  savedRow: unknown;
  ownerId: string;
  origin: string;
  linkedAccount: { id: string; verifiedEmail: string };
}, ports: {
  readPaidWitness: (binding: CheckoutKey) => Promise<unknown>;
  readDeliveryLedger: Parameters<typeof prepareLedgerBackedVisitEmail>[5];
}) {
  const gate = () => process.env.CALMER_ORDINARY_PAID_RECEIPT_EMAIL_ENABLED === 'true' ? ordinaryVisitReceiptPageSettings() : null;
  const settings = gate();
  if (settings?.ownerId !== input.ownerId || settings.origin !== input.origin) return disabled;
  const parsed = receiptRow.safeParse(input.savedRow);
  if (!parsed.success || parsed.data.user_id === input.ownerId || parsed.data.user_id !== input.linkedAccount.id) return reviewNeeded;
  const row = parsed.data;
  const address = input.linkedAccount.verifiedEmail.trim().toLowerCase();
  if (!email.safeParse(address).success || address.endsWith('.invalid') || row.email.trim().toLowerCase() !== address) return reviewNeeded;
  const now = Date.now();
  const review = ordinaryVisitPaymentReview(row, input.ownerId, now);
  if (!review || review.view.approval !== 'approved') return reviewNeeded;
  const authorized = planOrdinaryFinalPaymentAuthorization(row, input.ownerId, now, {
    action: 'authorize_prepared_visit_payment', authorizeExactCharge: true, revision: review.view.revision, totalCents: review.basis.totalCents,
  });
  const card = readOrdinaryBookedLiveCard(row.intake_context, review.terms);
  if (authorized?.state !== 'unchanged' || !card) return reviewNeeded;
  const { intentId, stageDigest, authorizedAt, totalCents, currency } = authorized.record;
  const binding = { intentId, stageDigest, stripeAccountId: card.stripeAccountId };
  try {
    const paid = ordinaryPaidWitness.safeParse(await ports.readPaidWitness(binding));
    if (!isDeepStrictEqual(gate(), settings)) return disabled;
    if (!paid.success || paid.data.intentId !== intentId || paid.data.stageDigest !== stageDigest
      || paid.data.stripeAccountId !== card.stripeAccountId || paid.data.authorizedAt !== authorizedAt
      || paid.data.totalCents !== totalCents || paid.data.currency !== currency
      || Date.parse(paid.data.verifiedAt) < Date.parse(authorizedAt) || Date.parse(paid.data.verifiedAt) > Date.now()) return reviewNeeded;
    const receipt = configuredVisitEmailLinks(input.origin, row.id).receipt;
    if (!receipt) return disabled;
    const digest = createHash('sha256').update(JSON.stringify([card.stripeAccountId, intentId, stageDigest])).digest('hex');
    const operationKey = 'visit-v2:' + row.id + ':paid-receipt:' + digest + ':customer';
    const staged = await prepareLedgerBackedVisitEmail(row.id, address, operationKey, 'customer_receipt', { portal: receipt }, ports.readDeliveryLedger);
    return isDeepStrictEqual(gate(), settings) ? staged : disabled;
  } catch {
    return isDeepStrictEqual(gate(), settings) ? reviewNeeded : disabled;
  }
}
