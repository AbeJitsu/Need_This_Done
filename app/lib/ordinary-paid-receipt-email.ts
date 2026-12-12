import 'server-only';

import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { ordinaryVisitReceiptPageSettings } from '@/lib/operational-visit-booking';
import { receiptRow } from '@/lib/operational-visit-receipt';
import { ordinaryLiveHoldPaidWitnessKey, readOrdinaryLiveHoldPaidTipBase } from '@/lib/ordinary-stripe-live-booking-hold';
import { ordinaryPaidWitness, type OrdinaryPaidWitness } from '@/lib/ordinary-live-paid-witness';
import { configuredVisitEmailLinks } from '@/lib/visit-email-content';
import { prepareLedgerBackedVisitEmail } from '@/lib/visit-lifecycle-delivery';
import { readOrdinaryPaidCheckoutScope, readSavedOrdinaryPaidCheckout } from '@/lib/ordinary-paid-checkout-evidence';

type CheckoutKey = Pick<OrdinaryPaidWitness, 'stripeAccountId' | 'intentId' | 'stageDigest'>;
const email = z.email();
const disabled = { outcome: 'disabled' } as const;
const reviewNeeded = { outcome: 'needs_review' } as const;

export function readPaidReceiptEmailDeliveryScope(savedRow: unknown, ownerId: string, origin: string, now: number) {
  const parsed = receiptRow.safeParse(savedRow);
  if (!parsed.success || parsed.data.user_id === ownerId) return null;
  const row = parsed.data;
  if (Object.prototype.hasOwnProperty.call(row.intake_context, ordinaryLiveHoldPaidWitnessKey)) {
    const proof = readOrdinaryLiveHoldPaidTipBase(row, ownerId, origin, now);
    return proof ? { mode: 'hold' as const, row, ...proof } : null;
  }
  const scope = readOrdinaryPaidCheckoutScope(row, ownerId, now);
  const proof = scope && readSavedOrdinaryPaidCheckout(scope, now);
  return scope && proof ? { mode: 'direct' as const, row, revision: scope.consent.revision, scope, ...proof } : null;
}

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
  const parsedRow = receiptRow.safeParse(input.savedRow);
  if (!parsedRow.success || parsedRow.data.user_id !== input.linkedAccount.id) return reviewNeeded;
  const row = parsedRow.data;
  const address = input.linkedAccount.verifiedEmail.trim().toLowerCase();
  if (!email.safeParse(address).success || address.endsWith('.invalid') || row.email.trim().toLowerCase() !== address) return reviewNeeded;
  const operationKeyFor = (account: string, intent: string, binding: string) => {
    const digest = createHash('sha256').update(JSON.stringify([account, intent, binding])).digest('hex');
    return 'visit-v2:' + row.id + ':paid-receipt:' + digest + ':customer';
  };
  try {
    let operationKey: string;
    if (Object.prototype.hasOwnProperty.call(row.intake_context, ordinaryLiveHoldPaidWitnessKey)) {
      const hold = readOrdinaryLiveHoldPaidTipBase(row, input.ownerId, input.origin, Date.now());
      if (!hold) return reviewNeeded;
      const { stripeAccountId, intentId, bindingDigest } = hold.witness;
      operationKey = operationKeyFor(stripeAccountId, intentId, bindingDigest);
    } else {
      const scope = readOrdinaryPaidCheckoutScope(row, input.ownerId, Date.now());
      if (!scope) return reviewNeeded;
      const { card, authorization } = scope;
      const { intentId, stageDigest, authorizedAt, totalCents, currency } = authorization;
      const binding = { intentId, stageDigest, stripeAccountId: card.stripeAccountId };
      const paid = ordinaryPaidWitness.safeParse(await ports.readPaidWitness(binding));
      if (!isDeepStrictEqual(gate(), settings)) return disabled;
      if (!paid.success || paid.data.intentId !== intentId || paid.data.stageDigest !== stageDigest
        || paid.data.stripeAccountId !== card.stripeAccountId || paid.data.authorizedAt !== authorizedAt
        || paid.data.totalCents !== totalCents || paid.data.currency !== currency
        || Date.parse(paid.data.verifiedAt) < Date.parse(authorizedAt) || Date.parse(paid.data.verifiedAt) > Date.now()) return reviewNeeded;
      operationKey = operationKeyFor(card.stripeAccountId, intentId, stageDigest);
    }
    const receipt = configuredVisitEmailLinks(input.origin, row.id).receipt;
    if (!receipt || !isDeepStrictEqual(gate(), settings)) return disabled;
    const staged = await prepareLedgerBackedVisitEmail(row.id, address, operationKey, 'customer_receipt', { portal: receipt }, ports.readDeliveryLedger);
    return isDeepStrictEqual(gate(), settings) ? staged : disabled;
  } catch {
    return isDeepStrictEqual(gate(), settings) ? reviewNeeded : disabled;
  }
}
