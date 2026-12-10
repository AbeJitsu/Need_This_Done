import 'server-only';

import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { TIMEOUT_LIMITS, withTimeout } from '@/lib/api-timeout';
import { operationalVisitMode } from '@/lib/operational-visit-access';
import { localOperationalClockNoticeSettings } from '@/lib/operational-visit-clock';
import { simulateOperationalVisitLifecycleNotice } from '@/lib/operational-visit-lifecycle-simulation';
import { protectedVisitNoticeAtRevision } from '@/lib/protected-visit-notice-intents';
import { getSupabaseAdmin } from '@/lib/supabase';
import { sendDurableTransactionalEmail } from '@/lib/transactional-email-service';
import { visitTestCanSimulateEmail } from '@/lib/visit-notifications';

const contextSchema = z.object({
  kind: z.literal('visit_request'), requestMode: z.literal(operationalVisitMode),
  workflow: z.object({ revision: z.number().int().nonnegative() }),
});
const inputSchema = z.object({
  reference: z.uuid(), userId: z.uuid(), ownerId: z.uuid(), revision: z.number().int().nonnegative(),
  event: z.enum(['depart', 'arrive', 'checkout', 'no_answer']),
});
const inboxSchema = z.email();

export async function simulateSavedOperationalClockNotice(input: z.infer<typeof inputSchema>):
  Promise<'disabled' | 'needs_review' | 'simulated' | 'already_simulated'> {
  const settings = localOperationalClockNoticeSettings();
  const parsed = inputSchema.safeParse(input);
  if (!settings || !visitTestCanSimulateEmail('test@example.invalid') || !parsed.success
    || input.reference !== settings.visitId || input.userId !== settings.userId
    || input.ownerId !== settings.ownerId || input.userId === input.ownerId) return 'disabled';

  try {
    const db = getSupabaseAdmin();
    const readCurrent = async () => {
      const row = await withTimeout(Promise.resolve(db.from('projects')
        .select('id,user_id,email,updated_at,intake_context').eq('id', input.reference).eq('user_id', input.userId)
        .eq('service', 'visit-request').eq('intake_context->>requestMode', operationalVisitMode)
        .maybeSingle()), TIMEOUT_LIMITS.DATABASE, 'Verify local clock notice snapshot');
      if (row.error) throw new Error('Clock notice snapshot unavailable');
      if (row.data?.id !== input.reference || row.data.user_id !== input.userId
        || !row.data.updated_at || !Number.isFinite(Date.parse(row.data.updated_at))) return null;
      const context = contextSchema.safeParse(row.data.intake_context);
      const recipient = inboxSchema.safeParse(row.data.email?.trim().toLowerCase());
      if (!context.success || context.data.workflow.revision !== input.revision || !recipient.success
        || !visitTestCanSimulateEmail(recipient.data)
        || protectedVisitNoticeAtRevision(row.data.intake_context, input.revision)?.event !== input.event) return null;
      const account = await withTimeout(db.auth.admin.getUserById(input.userId), TIMEOUT_LIMITS.DATABASE, 'Verify local clock notice account');
      if (account.error) throw new Error('Clock notice account unavailable');
      const user = account.data.user;
      if (user?.id !== input.userId || !user.email_confirmed_at || user.is_anonymous
        || user.email?.trim().toLowerCase() !== recipient.data) return null;
      return { context: row.data.intake_context, email: recipient.data, savedEmail: row.data.email, updatedAt: row.data.updated_at };
    };
    const current = await readCurrent();
    if (!current) return 'needs_review';
    return await simulateOperationalVisitLifecycleNotice({
      reference: input.reference,
      context: current.context,
      savedEmail: current.email,
      accountEmail: current.email,
      siteUrl: settings.origin,
      clockMilestone: input.event,
    }, {
      readLedger: async key => {
        const ledger = await withTimeout(Promise.resolve(db.from('provider_operations')
          .select('idempotency_key,status,provider_reference,request_metadata')
          .eq('provider', 'resend_transactional').eq('operation_type', 'send_email')
          .eq('idempotency_key', key).limit(2)), TIMEOUT_LIMITS.DATABASE, 'Verify simulated clock delivery ledger');
        if (ledger.error || !ledger.data) throw new Error('Clock notice ledger unavailable');
        return ledger.data;
      },
      sendFake: async message => {
        // Rendering can take time. Refuse a superseded revision or changed
        // account immediately before fake adapter handoff.
        const latest = await readCurrent();
        if (!latest || latest.savedEmail !== current.savedEmail || latest.updatedAt !== current.updatedAt
          || message.to !== current.email
          || !isDeepStrictEqual(latest.context, current.context)
          || !isDeepStrictEqual(localOperationalClockNoticeSettings(), settings) || !visitTestCanSimulateEmail(message.to)) return null;
        return sendDurableTransactionalEmail(message);
      },
    });
  } catch {
    return 'needs_review';
  }
}
