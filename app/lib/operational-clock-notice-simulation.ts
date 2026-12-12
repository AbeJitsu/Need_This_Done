import 'server-only';

import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { TIMEOUT_LIMITS, withTimeout } from '@/lib/api-timeout';
import { operationalVisitMode } from '@/lib/operational-visit-access';
import { localOperationalClockNoticeSettings } from '@/lib/operational-visit-clock';
import { readOperationalReceipt, receiptRow } from '@/lib/operational-visit-receipt';
import { simulateOperationalVisitLifecycleNotice } from '@/lib/operational-visit-lifecycle-simulation';
import { protectedVisitNoticeAtRevision } from '@/lib/protected-visit-notice-intents';
import { getSupabaseAdmin } from '@/lib/supabase';
import { sendDurableTransactionalEmail } from '@/lib/transactional-email-service';
import { visitTestCanSimulateEmail } from '@/lib/visit-notifications';

const contextSchema = z.object({
  kind: z.literal('visit_request'), requestMode: z.literal(operationalVisitMode),
  workflow: z.object({ revision: z.number().int().nonnegative() }),
});
const noticeInput = z.object({
  reference: z.uuid(), userId: z.uuid(), ownerId: z.uuid(), revision: z.number().int().nonnegative(),
  event: z.enum(['depart', 'arrive', 'checkout', 'no_answer', 'quote_ready', 'booked', 'replacement_offered', 'rescheduled', 'canceled']),
});
const inboxSchema = z.email();

type NoticeInput = z.infer<typeof noticeInput>;
type Outcome = 'disabled' | 'needs_review' | 'simulated' | 'already_simulated';

export function localOperationalBookingNoticeSettings() {
  return process.env.CALMER_OPERATIONAL_VISIT_BOOKING_NOTICE_SIMULATION_ENABLED === 'true'
    ? localOperationalClockNoticeSettings() : null;
}

export function localOperationalChangeNoticeSettings() {
  return process.env.CALMER_OPERATIONAL_VISIT_CHANGE_ENABLED === 'true'
    && process.env.CALMER_OPERATIONAL_VISIT_CHANGE_NOTICE_SIMULATION_ENABLED === 'true'
    ? localOperationalClockNoticeSettings() : null;
}

export function simulateSavedOperationalClockNotice(
  input: Omit<NoticeInput, 'event'> & { event: 'depart' | 'arrive' | 'checkout' | 'no_answer' },
): Promise<Outcome> {
  return simulateSavedNotice(input, 'clock');
}

export function simulateSavedOperationalBookingNotice(
  input: Omit<NoticeInput, 'event'> & { event: 'quote_ready' | 'booked' },
): Promise<Outcome> {
  return simulateSavedNotice(input, 'booking');
}

export function simulateSavedOperationalChangeNotice(
  input: Omit<NoticeInput, 'event'> & { event: 'replacement_offered' | 'rescheduled' | 'canceled' },
): Promise<Outcome> {
  return simulateSavedNotice(input, 'change');
}

async function simulateSavedNotice(input: NoticeInput, lane: 'clock' | 'booking' | 'change'): Promise<Outcome> {
  const readSettings = lane === 'clock' ? localOperationalClockNoticeSettings
    : lane === 'booking' ? localOperationalBookingNoticeSettings : localOperationalChangeNoticeSettings;
  const settings = readSettings();
  const parsed = noticeInput.safeParse(input);
  if (!settings || !visitTestCanSimulateEmail('test@example.invalid') || !parsed.success
    || input.reference !== settings.visitId || input.userId !== settings.userId
    || input.ownerId !== settings.ownerId || input.userId === input.ownerId) return 'disabled';

  try {
    const db = getSupabaseAdmin();
    const readCurrent = async () => {
      const projects = db.from('projects');
      const selected = input.event === 'checkout'
        ? projects.select('id,user_id,email,updated_at,intake_context,visit_scheduled_start,visit_scheduled_end,visit_change_request')
        : projects.select('id,user_id,email,updated_at,intake_context');
      const row = await withTimeout(Promise.resolve(selected.eq('id', input.reference).eq('user_id', input.userId)
        .eq('service', 'visit-request').eq('intake_context->>requestMode', operationalVisitMode)
        .maybeSingle()), TIMEOUT_LIMITS.DATABASE, 'Verify local visit notice snapshot');
      if (row.error) throw new Error('Visit notice snapshot unavailable');
      if (row.data?.id !== input.reference || row.data.user_id !== input.userId
        || !row.data.updated_at || !Number.isFinite(Date.parse(row.data.updated_at))) return null;
      const context = contextSchema.safeParse(row.data.intake_context);
      const recipient = inboxSchema.safeParse(row.data.email?.trim().toLowerCase());
      if (!context.success || context.data.workflow.revision !== input.revision || !recipient.success
        || !visitTestCanSimulateEmail(recipient.data)
        || protectedVisitNoticeAtRevision(row.data.intake_context, input.revision)?.event !== input.event) return null;
      // A completed timer and a staged notice alone do not prove that the
      // exact signed-in customer can open the promised visit summary.
      if (input.event === 'checkout') {
        const receiptSource = receiptRow.safeParse(row.data);
        if (!receiptSource.success || receiptSource.data.intake_context.operationalHostedCardTestFixture === true
          || receiptSource.data.intake_context.operationalOrdinaryCardTestEligible === true) return null;
        const receipt = readOperationalReceipt(receiptSource.data, settings.ownerId, Date.now());
        if (receipt?.outcome !== 'completed' || receipt.revision !== input.revision) return null;
      }
      const account = await withTimeout(db.auth.admin.getUserById(input.userId), TIMEOUT_LIMITS.DATABASE, 'Verify local visit notice account');
      if (account.error) throw new Error('Visit notice account unavailable');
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
      expectedEvent: input.event,
      ...(input.event === 'depart' || input.event === 'arrive' || input.event === 'checkout' || input.event === 'no_answer'
        ? { clockMilestone: input.event } : {}),
    }, {
      readLedger: async key => {
        const ledger = await withTimeout(Promise.resolve(db.from('provider_operations')
          .select('idempotency_key,status,provider_reference,request_metadata')
          .eq('provider', 'resend_transactional').eq('operation_type', 'send_email')
          .eq('idempotency_key', key).limit(2)), TIMEOUT_LIMITS.DATABASE, 'Verify simulated visit delivery ledger');
        if (ledger.error || !ledger.data) throw new Error('Visit notice ledger unavailable');
        return ledger.data;
      },
      sendFake: async message => {
        // Rendering can take time. Refuse a superseded revision or changed
        // account immediately before fake adapter handoff.
        const latest = await readCurrent();
        if (!latest || latest.savedEmail !== current.savedEmail || latest.updatedAt !== current.updatedAt
          || message.to !== current.email
          || !isDeepStrictEqual(latest.context, current.context)
          || !isDeepStrictEqual(readSettings(), settings) || !visitTestCanSimulateEmail(message.to)) return null;
        return sendDurableTransactionalEmail(message);
      },
    });
  } catch {
    return 'needs_review';
  }
}
