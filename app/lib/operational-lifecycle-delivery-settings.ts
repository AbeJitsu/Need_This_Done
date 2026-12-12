import 'server-only';
import { z } from 'zod';
import { operationalVisitBookingSettings, ordinaryVisitReceiptPageSettings } from '@/lib/operational-visit-booking';
import { operationalVisitChangeSettings } from '@/lib/operational-visit-change';
import { isOperationalClockNotice, type OperationalLifecycleNoticeKind } from '@/lib/operational-lifecycle-notice-kind';
import { operationalVisitAccessSettings } from '@/lib/operational-visit-access';

import { ordinaryVisitPaymentApprovalSettings, ordinaryVisitPaymentReview } from '@/lib/ordinary-visit-payment-approval';
import { readOperationalReceipt, receiptRow } from '@/lib/operational-visit-receipt';

export const operationalLifecycleNoticeFields = 'id,user_id,email,intake_context,updated_at,visit_scheduled_start,visit_scheduled_end,visit_change_request';

export function operationalCheckoutNoticeReadable(raw: unknown, reference: string, ownerId: string, now: number) {
  const parsed = receiptRow.safeParse(raw);
  if (!parsed.success) return false;
  const row = parsed.data;
  if (row.id !== reference || row.user_id === ownerId || row.intake_context.operationalHostedCardTestFixture === true
    || row.intake_context.operationalOrdinaryCardTestEligible === true) return false;
  return readOperationalReceipt(row, ownerId, now)?.outcome === 'completed'
    || (ordinaryVisitPaymentApprovalSettings()?.ownerId === ownerId && !!ordinaryVisitPaymentReview(row, ownerId, now));
}

export function operationalLifecycleDeliverySettings(env = process.env) {
  if (env.CALMER_OPERATIONAL_VISIT_LIFECYCLE_DELIVERY_ENABLED !== 'true'
    || env.SKIP_EMAILS !== 'false' || env.TRANSACTIONAL_RESEND_PROVIDER !== 'live'
    || env.OFFLINE_ASSEMBLY_PROOF === 'true' || !env.RESEND_API_KEY?.trim()
    || !z.email().safeParse(env.RESEND_FROM_EMAIL).success) return null;
  return operationalVisitAccessSettings(env);
}

export function operationalLifecycleDestinationEnabled(event: OperationalLifecycleNoticeKind, env = process.env) {
  if (event === 'checkout') return Boolean(ordinaryVisitReceiptPageSettings(env));
  if (!operationalVisitBookingSettings(env)) return false;
  if (isOperationalClockNotice(event)) {
    return env.CALMER_OPERATIONAL_VISIT_ARRIVAL_STATUS_ENABLED === 'true';
  }
  if (event === 'replacement_offered') return Boolean(operationalVisitChangeSettings(env));
  return true;
}
