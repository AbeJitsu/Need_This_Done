import 'server-only';

import { createHash } from 'node:crypto';
import { z } from 'zod';
import { customerIntakeNoticeRecoveryGraceElapsed } from '@/lib/operational-customer-intake-notice-settings';
import { readOperationalLifecycleLedger } from '@/lib/operational-lifecycle-ledger';
import { getSupabaseAdmin } from '@/lib/supabase';
import { describeVisitEmail } from '@/lib/visit-email-content';
import { savedRequestNoticeKey } from '@/lib/visit-notifications';
import { workflowSchema } from '@/lib/visit-workflow';

const schema = z.object({
  kind: z.literal('visit_request'), requestMode: z.literal('operational_visit_v1'), workflow: workflowSchema,
  operationalRequestNotice: z.object({
    version: z.literal(1), revision: z.literal(0), event: z.literal('request_received'),
    delivery: z.literal('disabled'), audiences: z.tuple([z.literal('customer'), z.literal('owner')]),
  }),
  tracking: z.unknown().optional(), arrivalTracking: z.unknown().optional(),
});
const meta = z.object({ domain_reference: z.string(), recipient_hash: z.string(), subject: z.string() });

export function intakeNoticeRecoveryVisible(context: unknown, now = Date.now()) {
  const saved = schema.safeParse(context);
  if (!saved.success) return false;
  const { workflow } = saved.data;
  return workflow.state === 'received' && workflow.revision === 0 && customerIntakeNoticeRecoveryGraceElapsed(context, now);
}

export async function reviewCustomerFirstNotice(reference: string, email: unknown, context: unknown) {
  const saved = schema.safeParse(context);
  const recipient = z.email().safeParse(email);
  if (!saved.success || !recipient.success || recipient.data.endsWith('.invalid')
    || !z.uuid().safeParse(reference).success) return 'hidden';
  const key = savedRequestNoticeKey(reference, 'customer');
  try {
    const operations = await readOperationalLifecycleLedger(getSupabaseAdmin(), key);
    if (!operations.length) {
      return saved.data.tracking === undefined && saved.data.arrivalTracking === undefined ? 'not_started' : 'needs_review';
    }
    const operation = operations[0];
    const details = meta.safeParse(operation.request_metadata);
    return operations.length === 1 && operation.idempotency_key === key
      && ['succeeded', 'reconciled'].includes(operation.status) && details.success
      && details.data.domain_reference === key
      && details.data.recipient_hash === createHash('sha256').update(recipient.data).digest('hex')
      && details.data.subject === describeVisitEmail('customer_received', {}, false).title ? 'accepted' : 'needs_review';
  } catch {
    return 'needs_review';
  }
}
