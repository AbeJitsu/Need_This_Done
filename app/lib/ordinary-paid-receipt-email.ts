import 'server-only';

import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { ordinaryVisitReceiptPageSettings } from '@/lib/operational-visit-booking';
import { ordinaryPaidWitness, type OrdinaryPaidWitness } from '@/lib/ordinary-live-paid-witness';
import { configuredVisitEmailLinks } from '@/lib/visit-email-content';
import { prepareLedgerBackedVisitEmail } from '@/lib/visit-lifecycle-delivery';
import { readOrdinaryPaidCheckoutScope } from '@/lib/ordinary-paid-checkout-evidence';
export { readOrdinaryPaidCheckoutScope as readOrdinaryPaidReceiptEmailScope,
  readSavedOrdinaryPaidCheckout as readSavedOrdinaryPaidReceiptEmail } from '@/lib/ordinary-paid-checkout-evidence';

type CheckoutKey = Pick<OrdinaryPaidWitness, 'stripeAccountId' | 'intentId' | 'stageDigest'>;
const email = z.email();
const disabled = { outcome: 'disabled' } as const;
const reviewNeeded = { outcome: 'needs_review' } as const;

/**
 * Read-only preparation for ordinary paid mail. It makes no provider calls.
 * An owner-confirmed caller must supply independently persisted verified
 * payment, never a browser status or approval/dispatch marker, and freshly
 * verify the exact charge before dispatch.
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
  const scope = readOrdinaryPaidCheckoutScope(input.savedRow, input.ownerId, Date.now());
  if (!scope || scope.row.user_id !== input.linkedAccount.id) return reviewNeeded;
  const { row, card, authorization } = scope;
  const address = input.linkedAccount.verifiedEmail.trim().toLowerCase();
  if (!email.safeParse(address).success || address.endsWith('.invalid') || row.email.trim().toLowerCase() !== address) return reviewNeeded;
  const { intentId, stageDigest, authorizedAt, totalCents, currency } = authorization;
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
