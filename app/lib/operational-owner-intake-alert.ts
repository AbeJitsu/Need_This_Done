import 'server-only';

import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { TIMEOUT_LIMITS, withTimeout } from '@/lib/api-timeout';
import { readOperationalLifecycleLedger } from '@/lib/operational-lifecycle-ledger';
import { operationalOwnerIntakeAlertSettings } from '@/lib/operational-owner-intake-alert-settings';
import { operationalVisitMode, verifiedOperationalVisitEmail } from '@/lib/operational-visit-access';
import { getSupabaseAdmin } from '@/lib/supabase';
import { sendDurableTransactionalEmail } from '@/lib/transactional-email-service';
import { prepareOperationalOwnerRequestAlert } from '@/lib/visit-notifications';
import { readVisitEmailLedgerStatus } from '@/lib/visit-lifecycle-delivery';
import { workflowSchema } from '@/lib/visit-workflow';

const recoveryGraceMs = 2 * 60_000;

export async function dispatchOperationalOwnerIntakeAlert(reference: string, options?: { recovery: true }) {
  const settings = operationalOwnerIntakeAlertSettings();
  if (!settings || !z.uuid().safeParse(reference).success
    || (options?.recovery && process.env.CALMER_OPERATIONAL_INTAKE_NOTICE_RECOVERY_ENABLED !== 'true')) return 'disabled';
  try {
    const db = getSupabaseAdmin();
    const scoped = () => db.from('projects').select('id,updated_at,intake_context')
      .eq('id', reference).eq('service', 'visit-request').eq('status', 'submitted')
      .eq('intake_context->>requestMode', operationalVisitMode);
    const mailbox = async () => {
      const linked = await withTimeout(db.auth.admin.getUserById(settings.ownerId), TIMEOUT_LIMITS.DATABASE, 'Verify owner alert mailbox');
      return !linked.error && linked.data.user?.id === settings.ownerId ? verifiedOperationalVisitEmail(linked.data.user) : null;
    };
    const saved = await withTimeout(Promise.resolve(scoped().maybeSingle()), TIMEOUT_LIMITS.DATABASE, 'Read saved request for owner alert');
    if (saved.error || saved.data?.id !== reference || !saved.data.updated_at) return 'needs_review';
    const verifiedOwnerEmail = await mailbox();
    if (!verifiedOwnerEmail) return 'needs_review';
    const envelope = await prepareOperationalOwnerRequestAlert({
      reference, savedContext: saved.data.intake_context, verifiedOwnerEmail, configuredOwnerEmail: settings.mailbox,
    }, settings.origin);
    if (!envelope) return 'needs_review';

    const ledgerStatus = (accepted?: string) => readVisitEmailLedgerStatus(envelope.to, envelope.operationKey, envelope.subject,
      key => readOperationalLifecycleLedger(db, key, accepted));
    const prior = await ledgerStatus();
    if (prior !== 'missing') return prior;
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
    // Re-read the same request and mailbox after the claim. An owner might
    // have already reviewed the request or changed the recipient in parallel.
    if (await mailbox() !== verifiedOwnerEmail) return 'needs_review';
    const fresh = await withTimeout(Promise.resolve(scoped().eq('updated_at', saved.data.updated_at)
      .eq('intake_context', JSON.stringify(saved.data.intake_context)).maybeSingle()), TIMEOUT_LIMITS.DATABASE, 'Recheck owner alert before delivery');
    if (fresh.error || !isDeepStrictEqual(fresh.data, saved.data)
      || !isDeepStrictEqual(operationalOwnerIntakeAlertSettings(), settings)
      || (options?.recovery && process.env.CALMER_OPERATIONAL_INTAKE_NOTICE_RECOVERY_ENABLED !== 'true')) return 'needs_review';
    const accepted = await sendDurableTransactionalEmail({ ...envelope, redactProviderFailure: true });
    if (!accepted) return 'needs_review';
    return await ledgerStatus(accepted) === 'already_accepted' ? 'provider_accepted' : 'needs_review';
  } catch {
    return 'needs_review';
  }
}
