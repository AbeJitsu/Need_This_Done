import 'server-only';

import { createHash } from 'node:crypto';
import { z } from 'zod';
import { TIMEOUT_LIMITS, withTimeout } from '@/lib/api-timeout';
import { readOperationalLifecycleLedger } from '@/lib/operational-lifecycle-ledger';
import { operationalOwnerIntakeAlertSettings } from '@/lib/operational-owner-intake-alert-settings';
import { operationalVisitMode, verifiedOperationalVisitEmail } from '@/lib/operational-visit-access';
import { getSupabaseAdmin } from '@/lib/supabase';
import { sendDurableTransactionalEmail } from '@/lib/transactional-email-service';
import { prepareOperationalOwnerRequestAlert } from '@/lib/visit-notifications';
import { workflowSchema } from '@/lib/visit-workflow';

const evidence = z.object({ domain_reference: z.string(), recipient_hash: z.string(), subject: z.string() });

const recoveryGraceMs = 2 * 60_000;

export async function dispatchOperationalOwnerIntakeAlert(reference: string, options?: { recovery: true }) {
  const settings = operationalOwnerIntakeAlertSettings();
  if (!settings || !z.uuid().safeParse(reference).success
    || (options?.recovery && process.env.CALMER_OPERATIONAL_INTAKE_NOTICE_RECOVERY_ENABLED !== 'true')) return 'disabled';
  try {
    const db = getSupabaseAdmin();
    const saved = await withTimeout(Promise.resolve(db.from('projects').select('id,intake_context')
      .eq('id', reference).eq('service', 'visit-request').eq('status', 'submitted')
      .eq('intake_context->>requestMode', operationalVisitMode).maybeSingle()),
    TIMEOUT_LIMITS.DATABASE, 'Read saved request for owner alert');
    if (saved.error || saved.data?.id !== reference) return 'needs_review';
    const linked = await withTimeout(db.auth.admin.getUserById(settings.ownerId), TIMEOUT_LIMITS.DATABASE, 'Verify owner alert mailbox');
    if (linked.error || linked.data.user?.id !== settings.ownerId) return 'needs_review';
    const verifiedOwnerEmail = verifiedOperationalVisitEmail(linked.data.user);
    if (!verifiedOwnerEmail) return 'needs_review';
    const envelope = await prepareOperationalOwnerRequestAlert({
      reference, savedContext: saved.data.intake_context, verifiedOwnerEmail, configuredOwnerEmail: settings.mailbox,
    }, settings.origin);
    if (!envelope) return 'needs_review';

    const matches = (row: Awaited<ReturnType<typeof readOperationalLifecycleLedger>>[number]) => {
      const meta = evidence.safeParse(row.request_metadata);
      return row.idempotency_key === envelope.operationKey && ['succeeded', 'reconciled'].includes(row.status)
        && meta.success && meta.data.domain_reference === envelope.operationKey && meta.data.subject === envelope.subject
        && meta.data.recipient_hash === createHash('sha256').update(envelope.to).digest('hex');
    };
    const prior = await readOperationalLifecycleLedger(db, envelope.operationKey);
    if (prior.length) return prior.length === 1 && matches(prior[0]) ? 'already_accepted' : 'needs_review';
    if (options?.recovery) {
      const workflow = workflowSchema.safeParse(saved.data.intake_context?.workflow);
      const createdAt = workflow.success ? Date.parse(workflow.data.events[0]?.at ?? '') : NaN;
      if (!Number.isFinite(createdAt) || Date.now() - createdAt < recoveryGraceMs) return 'needs_review';
    }

    // Auto dispatch and explicit recovery race through the same UNIQUE
    // (provider, idempotency_key) constraint. Only the insert winner may
    // enter the existing email service; a lost/uncertain insert is never
    // retried. The provider also receives this exact same idempotency key.
    const claim = await withTimeout(Promise.resolve(db.from('provider_operations').insert({
      provider: 'resend_transactional', operation_type: 'send_email',
      idempotency_key: envelope.operationKey, status: 'pending', attempted_at: new Date().toISOString(),
      request_metadata: {
        domain_reference: envelope.operationKey, subject: envelope.subject,
        recipient_hash: createHash('sha256').update(envelope.to).digest('hex'),
      },
    }).select('id').single()), TIMEOUT_LIMITS.DATABASE, 'Claim first owner alert send');
    if (claim.error || !claim.data?.id) return 'needs_review';
    const accepted = await sendDurableTransactionalEmail({ ...envelope, redactProviderFailure: true });
    if (!accepted) return 'needs_review';
    const recorded = await readOperationalLifecycleLedger(db, envelope.operationKey, accepted);
    return matches(recorded[0]) ? 'provider_accepted' : 'needs_review';
  } catch {
    return 'needs_review';
  }
}
