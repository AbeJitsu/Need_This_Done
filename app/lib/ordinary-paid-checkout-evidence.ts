import 'server-only';

import { isDeepStrictEqual } from 'node:util';
import { receiptRow } from '@/lib/operational-visit-receipt';
import { readOrdinaryBookedLiveCard } from '@/lib/ordinary-booked-live-card';
import { planOrdinaryFinalPaymentAuthorization } from '@/lib/ordinary-final-payment-authorization';
import { confirmationDispatch, confirmationDispatchKey, ordinaryPaidWitness, ordinaryPaidWitnessKey } from '@/lib/ordinary-live-paid-witness';
import { ordinaryVisitPaymentReview } from '@/lib/ordinary-visit-payment-approval';

export function readOrdinaryPaidCheckoutScope(savedRow: unknown, ownerId: string, now: number) {
  const parsed = receiptRow.safeParse(savedRow);
  if (!parsed.success || parsed.data.user_id === ownerId) return null;
  const row = parsed.data;
  const review = ordinaryVisitPaymentReview(row, ownerId, now);
  if (!review || review.view.approval !== 'approved') return null;
  const consent = { action: 'authorize_prepared_visit_payment', authorizeExactCharge: true,
    revision: review.view.revision, totalCents: review.basis.totalCents } as const;
  const authorized = planOrdinaryFinalPaymentAuthorization(row, ownerId, now, consent);
  const card = readOrdinaryBookedLiveCard(row.intake_context, review.terms);
  if (authorized?.state !== 'unchanged' || !card) return null;
  return { row, card, consent, authorization: authorized.record, basis: review.basis };
}

/** Validate the independently committed dispatch and witnessed payment. The
 * caller still freshly verifies the same charge before allowing a first send. */
export function readSavedOrdinaryPaidCheckout(scope: NonNullable<ReturnType<typeof readOrdinaryPaidCheckoutScope>>, now: number) {
  const { row, card, authorization } = scope;
  const parsed = confirmationDispatch.safeParse(row.intake_context[confirmationDispatchKey]);
  const paid = ordinaryPaidWitness.safeParse(row.intake_context[ordinaryPaidWitnessKey]);
  if (!parsed.success || !paid.success) return null;
  const { intentId, stageDigest, authorizedAt, totalCents, currency } = authorization;
  const { startedAt, ...dispatch } = parsed.data;
  if (!isDeepStrictEqual(dispatch, { kind: 'ordinary_live_confirmation_dispatch_v1', intentId, stageDigest, authorizedAt })
    || Date.parse(startedAt) < Date.parse(authorizedAt) || Date.parse(startedAt) > now
    || paid.data.intentId !== intentId || paid.data.stageDigest !== stageDigest || paid.data.stripeAccountId !== card.stripeAccountId
    || paid.data.authorizedAt !== authorizedAt || paid.data.totalCents !== totalCents || paid.data.currency !== currency
    || Date.parse(paid.data.verifiedAt) < Date.parse(startedAt) || Date.parse(paid.data.verifiedAt) > now) return null;
  return { witness: paid.data, startedAt };
}
