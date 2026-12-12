import 'server-only';
import { z } from 'zod';
import { operationalVisitBookingSettings, ordinaryVisitReceiptPageSettings } from '@/lib/operational-visit-booking';
import { operationalVisitChangeSettings } from '@/lib/operational-visit-change';
import { isOperationalClockNotice, type OperationalLifecycleNoticeKind } from '@/lib/operational-lifecycle-notice-kind';
import { workflowSchema } from '@/lib/visit-workflow';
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

const declinedNoticeRow = z.object({ id: z.uuid(), user_id: z.uuid(),
  visit_scheduled_start: z.null(), visit_scheduled_end: z.null(), visit_change_request: z.null(),
  intake_context: z.object({ workflow: workflowSchema,
    operationalHostedCardTestFixture: z.unknown().optional(), operationalOrdinaryCardTestEligible: z.unknown().optional() }),
});

export function operationalDeclineNoticeReadable(raw: unknown, reference: string, ownerId: string, revision: number) {
  const saved = declinedNoticeRow.safeParse(raw);
  if (!saved.success || saved.data.id !== reference || saved.data.user_id === ownerId) return false;
  const context = saved.data.intake_context;
  const workflow = context.workflow;
  const last = workflow.events.at(-1);
  return context.operationalHostedCardTestFixture !== true && context.operationalOrdinaryCardTestEligible !== true
    && workflow.revision === revision && workflow.state === 'declined'
    && last?.state === 'declined' && last.action === 'decline' && last.actor === ownerId && Number.isFinite(Date.parse(last.at));
}

export function operationalLifecycleDeliverySettings(env = process.env) {
  if (env.CALMER_OPERATIONAL_VISIT_LIFECYCLE_DELIVERY_ENABLED !== 'true'
    || env.SKIP_EMAILS !== 'false' || env.TRANSACTIONAL_RESEND_PROVIDER !== 'live'
    || env.OFFLINE_ASSEMBLY_PROOF === 'true' || !env.RESEND_API_KEY?.trim()
    || !z.email().safeParse(env.RESEND_FROM_EMAIL).success) return null;
  return operationalVisitAccessSettings(env);
}

export function operationalArrivalLinkDeliveryEnabled(env = process.env) {
  return env.CALMER_OPERATIONAL_ARRIVAL_LINK_DELIVERY_ENABLED === 'true'
    && env.CALMER_OPERATIONAL_VISIT_CLOCK_ENABLED === 'true'
    && env.CALMER_OPERATIONAL_VISIT_ARRIVAL_STATUS_ENABLED === 'true'
    && env.CALMER_STATUS_EMAIL_CLICK_TRACKING_VERIFIED_OFF === 'true'
    && Boolean(operationalVisitBookingSettings(env));
}

export function operationalLifecycleDestinationEnabled(event: OperationalLifecycleNoticeKind, env = process.env) {
  if (event === 'arrival_link') return operationalArrivalLinkDeliveryEnabled(env);
  if (event === 'paid_receipt') return env.CALMER_ORDINARY_PAID_RECEIPT_EMAIL_ENABLED === 'true'
    && Boolean(ordinaryVisitReceiptPageSettings(env));
  if (event === 'checkout') return Boolean(ordinaryVisitReceiptPageSettings(env));
  if (!operationalVisitBookingSettings(env)) return false;
  if (isOperationalClockNotice(event)) {
    return env.CALMER_OPERATIONAL_VISIT_ARRIVAL_STATUS_ENABLED === 'true';
  }
  if (event === 'replacement_offered') return Boolean(operationalVisitChangeSettings(env));
  return true;
}
