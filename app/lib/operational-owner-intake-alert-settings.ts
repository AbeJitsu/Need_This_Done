import 'server-only';

import { z } from 'zod';
import { operationalOwnerInboxSettings } from '@/lib/owner-visit-request-queue';
import { operationalVisitIntakeSettings } from '@/lib/visit-request-pilot';

export function operationalOwnerIntakeAlertSettings(env = process.env) {
  if (env.CALMER_OPERATIONAL_VISIT_OWNER_ALERT_ENABLED !== 'true'
    || env.SKIP_EMAILS !== 'false' || env.TRANSACTIONAL_RESEND_PROVIDER !== 'live'
    || env.OFFLINE_ASSEMBLY_PROOF === 'true' || !env.RESEND_API_KEY?.trim()
    || !z.email().safeParse(env.RESEND_FROM_EMAIL).success) return null;
  const mailbox = z.email().safeParse(env.RESEND_ADMIN_EMAIL?.trim().toLowerCase());
  const intake = operationalVisitIntakeSettings(env);
  if (!mailbox.success || mailbox.data.endsWith('.invalid') || !intake
    || operationalOwnerInboxSettings(env)?.ownerId !== intake.ownerId) return null;
  return { ...intake, mailbox: mailbox.data };
}
