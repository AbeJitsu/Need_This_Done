import 'server-only';

import { createHash } from 'node:crypto';
import { z } from 'zod';
import { TIMEOUT_LIMITS, withTimeout } from '@/lib/api-timeout';
import { readOperationalLifecycleLedger } from '@/lib/operational-lifecycle-ledger';
import { operationalVisitMode, verifiedOperationalVisitEmail } from '@/lib/operational-visit-access';
import { operationalOwnerInboxSettings } from '@/lib/owner-visit-request-queue';
import { getSupabaseAdmin } from '@/lib/supabase';
import { describeVisitEmail } from '@/lib/visit-email-content';
import { savedRequestNoticeKey } from '@/lib/visit-notifications';
import { workflowSchema } from '@/lib/visit-workflow';

const intakeNotice = z.object({
  kind: z.literal('visit_request'),
  requestMode: z.literal(operationalVisitMode),
  workflow: workflowSchema,
  operationalRequestNotice: z.object({
    version: z.literal(1), revision: z.literal(0), event: z.literal('request_received'),
    delivery: z.literal('disabled'), audiences: z.tuple([z.literal('customer'), z.literal('owner')]),
  }).strict(),
}).refine(({ workflow }) => workflow.events[0]?.state === 'received' && workflow.events[0]?.actor === 'intake');
const evidence = z.object({ domain_reference: z.string(), recipient_hash: z.string(), subject: z.string() });

type AlertReview = 'hidden' | 'not_sent' | 'provider_accepted' | 'needs_review';

// The page has already verified the operator and loaded the scoped request.
// This reader returns only a status, never an address or provider reference.
export async function reviewOwnerIntakeAlert(input: {
  ownerId: string; reference: string; savedContext: unknown;
}): Promise<AlertReview> {
  const settings = operationalOwnerInboxSettings();
  if (settings?.ownerId !== input.ownerId || !z.uuid().safeParse(input.reference).success
    || !intakeNotice.safeParse(input.savedContext).success) return 'hidden';
  const key = savedRequestNoticeKey(input.reference, 'owner');
  try {
    const db = getSupabaseAdmin();
    const rows = await readOperationalLifecycleLedger(db, key);
    if (rows.length === 0) return 'not_sent';
    if (rows.length !== 1) return 'needs_review';
    const row = rows[0];
    const meta = evidence.safeParse(row.request_metadata);
    if (row.idempotency_key !== key || !['succeeded', 'reconciled'].includes(row.status) || !meta.success
      || meta.data.domain_reference !== key || meta.data.subject !== describeVisitEmail('owner_request', {}, false).title) {
      return 'needs_review';
    }

    const configured = z.email().safeParse(process.env.RESEND_ADMIN_EMAIL?.trim().toLowerCase());
    if (!configured.success || configured.data.endsWith('.invalid')) return 'needs_review';
    const linked = await withTimeout(db.auth.admin.getUserById(settings.ownerId), TIMEOUT_LIMITS.DATABASE, 'Verify owner alert recipient');
    if (linked.error || linked.data.user?.id !== settings.ownerId
      || verifiedOperationalVisitEmail(linked.data.user) !== configured.data
      || meta.data.recipient_hash !== createHash('sha256').update(configured.data).digest('hex')) return 'needs_review';
    return 'provider_accepted';
  } catch {
    return 'needs_review';
  }
}
