import 'server-only';

import { z } from 'zod';
import { isVerifiedAttachedSetupCard, verifiedSetupMethod } from '@/lib/visit-card-setup';

const ordinaryScope = z.object({
  visitId: z.uuid(), userId: z.uuid(), suggestionId: z.uuid(),
  revision: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
}).strict();
const expectedEvidence = ordinaryScope.extend({
  customerId: z.string().regex(/^cus_[A-Za-z0-9]+$/),
  intentId: z.string().regex(/^seti_[A-Za-z0-9]+$/),
  mode: z.enum(['test', 'live']),
}).strict();

export type OrdinaryBookingCardScope = z.infer<typeof ordinaryScope>;
export type OrdinaryBookingCardEvidenceBinding = z.infer<typeof expectedEvidence>;

function tags({ visitId, userId, suggestionId, revision }: OrdinaryBookingCardScope) {
  return { visit_id: visitId, visit_customer_account_id: userId, visit_proposal_id: suggestionId,
    visit_approval_revision: String(revision), visit_payment_purpose: 'ordinary_booking_card_setup_v1' };
}

export function ordinaryBookingCardSetupMetadata(binding: unknown) {
  const parsed = ordinaryScope.safeParse(binding);
  return parsed.success ? tags(parsed.data) : null;
}

/**
 * Pure verification only. The binding must come from the saved quote/customer
 * association and the evidence from trusted server retrievals; never use
 * browser-supplied provider objects or raw payment/card data. This witness
 * records setup readiness, not authorization to initiate any payment.
 */
export function verifyOrdinaryBookingCardSetup(binding: unknown, trustedIntent: unknown, trustedMethod: unknown, nowMs: number) {
  const parsed = expectedEvidence.safeParse(binding);
  if (!parsed.success) return null;
  const { customerId, intentId, mode, ...scope } = parsed.data;
  const methodId = verifiedSetupMethod({ customerId, expectedIntent: intentId, tags: tags(scope), mode, exactTags: true }, trustedIntent);
  if (!methodId || !isVerifiedAttachedSetupCard({ customerId, methodId, mode }, trustedMethod, nowMs)) return null;
  return { kind: 'ordinary_booking_card_ready_v1', ...scope, mode } as const;
}
