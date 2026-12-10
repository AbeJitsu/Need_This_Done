import 'server-only';

import { createHash } from 'node:crypto';
import { z } from 'zod';
import { TIMEOUT_LIMITS, withTimeout } from '@/lib/api-timeout';
import { customerIntakeNoticeRecoveryGraceElapsed, operationalCustomerIntakeNoticeRecoverySettings, operationalCustomerIntakeNoticeSettings } from '@/lib/operational-customer-intake-notice-settings';
import { readOperationalLifecycleLedger } from '@/lib/operational-lifecycle-ledger';
import { operationalVisitMode } from '@/lib/operational-visit-access';
import { checkRateLimit } from '@/lib/rate-limit';
import { getSupabaseAdmin } from '@/lib/supabase';
import { sendDurableTransactionalEmail } from '@/lib/transactional-email-service';
import { describeVisitEmail, renderVisitEmail } from '@/lib/visit-email-content';
import { commitPreparedRequestStatus, savedRequestNoticeKey } from '@/lib/visit-notifications';

const evidence = z.object({ domain_reference: z.string(), recipient_hash: z.string(), subject: z.string() });
const contextRecord = z.record(z.string(), z.unknown());
const confirmationMailLimit = { maxAttempts: 3, windowSeconds: 86_400 };

export async function dispatchOperationalCustomerIntakeNotice(reference: string, source: 'new_intake' | 'owner_recovery' = 'new_intake') {
  const readSettings = source === 'owner_recovery' ? operationalCustomerIntakeNoticeRecoverySettings : operationalCustomerIntakeNoticeSettings;
  const settings = readSettings();
  if (!settings || !z.uuid().safeParse(reference).success) return 'disabled';
  try {
    const db = getSupabaseAdmin();
    const scope = { id: reference, service: 'visit-request', status: 'submitted', 'intake_context->>requestMode': operationalVisitMode };
    const saved = await withTimeout(Promise.resolve(db.from('projects')
      .select('id,email,updated_at,intake_context').match(scope).is('user_id', null).maybeSingle()),
    TIMEOUT_LIMITS.DATABASE, 'Read saved request for customer confirmation');
    if (saved.error || saved.data?.id !== reference || !saved.data.updated_at) return 'needs_review';
    const row = saved.data;
    const version = saved.data.updated_at;
    const email = z.email().safeParse(row.email);
    if (!email.success || email.data !== email.data.trim().toLowerCase() || email.data.endsWith('.invalid')) return 'needs_review';
    const key = savedRequestNoticeKey(reference, 'customer');
    const recipientHash = createHash('sha256').update(email.data).digest('hex');
    const subject = describeVisitEmail('customer_received', {}, false).title;
    const matches = (entry: Awaited<ReturnType<typeof readOperationalLifecycleLedger>>[number]) => {
      const meta = evidence.safeParse(entry.request_metadata);
      return entry.idempotency_key === key && ['succeeded', 'reconciled'].includes(entry.status)
        && meta.success && meta.data.domain_reference === key && meta.data.subject === subject && meta.data.recipient_hash === recipientHash;
    };

    const prior = await readOperationalLifecycleLedger(db, key);
    if (prior.length) return prior.length === 1 && matches(prior[0]) ? 'already_accepted' : 'needs_review';
    // A saved digest (even expired or invalid), or any existing ledger row,
    // means issuance was attempted. Recovery cannot rotate or resend it.
    const context = contextRecord.safeParse(row.intake_context);
    if (!context.success || context.data.tracking !== undefined || context.data.arrivalTracking !== undefined) return 'needs_review';
    if (source === 'owner_recovery' && !customerIntakeNoticeRecoveryGraceElapsed(context.data)) return 'needs_review';
    // Public intake has its own shared quota. This additional mailbox quota
    // prevents repeated fresh request IDs targeting the same recipient.
    const quota = await checkRateLimit('operational-customer-intake-notice:' + recipientHash,
      confirmationMailLimit, 'visit confirmation email', { denyWhenUnavailable: true });
    if (!quota.allowed || quota.unavailable) return 'needs_review';

    const plan = await commitPreparedRequestStatus({ reference, savedContext: row.intake_context, rowVersion: version },
      settings.origin, async change => {
        // Both the post-intake callback and operator recovery use this CAS.
        // If either saved the digest or the request changed, the other cannot
        // persist its token, and only a verified readback permits dispatch.
        const current = readSettings();
        if (current?.origin !== settings.origin || current.ownerId !== settings.ownerId) return null;
        const context = contextRecord.safeParse(change.expectedContext);
        if (!context.success) return null;
        const result = await withTimeout(Promise.resolve(db.from('projects')
          .update({ intake_context: { ...context.data, ...change.patch }, updated_at: new Date().toISOString() })
          .match(scope).is('user_id', null).eq('email', email.data)
          .eq('updated_at', change.expectedRowVersion).eq('intake_context', JSON.stringify(change.expectedContext))
          .select('id,email,intake_context').maybeSingle()), TIMEOUT_LIMITS.DATABASE, 'Save first private visit status digest');
        if (result.error || !result.data || result.data.email !== email.data) return null;
        return { reference: result.data.id, savedContext: result.data.intake_context };
      }, 'configured', operationalVisitMode);
    if (!plan || plan.operationKey !== key) return 'needs_review';

    const message = await renderVisitEmail(plan.template, plan.links, false);
    const current = readSettings();
    if (current?.origin !== settings.origin || current.ownerId !== settings.ownerId) return 'needs_review';
    const accepted = await sendDurableTransactionalEmail({ ...message, to: email.data, projectId: reference,
      operationKey: key, domainReference: key, redactProviderFailure: true });
    if (!accepted) return 'needs_review';
    const recorded = await readOperationalLifecycleLedger(db, key, accepted);
    return matches(recorded[0]) ? 'provider_accepted' : 'needs_review';
  } catch {
    // A digest may have been saved already. Never log the token, mailbox,
    // provider payload, or automatically rotate a pending/uncertain link.
    return 'needs_review';
  }
}
