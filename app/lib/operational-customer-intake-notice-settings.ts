import 'server-only';

import { z } from 'zod';
import { operationalVisitAccessSettings } from '@/lib/operational-visit-access';
import { operationalVisitIntakeSettings } from '@/lib/visit-request-pilot';

// Explicit operator attestation before mailing token-bearing URLs; a
// checked setting is not a programmatic verification of the provider.
export function operationalCustomerIntakeNoticeSettings(env = process.env) {
  if (env.CALMER_OPERATIONAL_VISIT_CUSTOMER_NOTICE_ENABLED !== 'true'
    || env.CALMER_STATUS_EMAIL_CLICK_TRACKING_VERIFIED_OFF !== 'true'
    || env.SKIP_EMAILS !== 'false' || env.TRANSACTIONAL_RESEND_PROVIDER !== 'live'
    || env.OFFLINE_ASSEMBLY_PROOF === 'true' || !env.RESEND_API_KEY?.trim()
    || !z.email().safeParse(env.RESEND_FROM_EMAIL).success) return null;
  const intake = operationalVisitIntakeSettings(env);
  const access = operationalVisitAccessSettings(env);
  return intake && access && access.origin === intake.origin && access.ownerId === intake.ownerId ? intake : null;
}

export function operationalCustomerIntakeNoticeRecoverySettings(env = process.env) {
  return env.CALMER_OPERATIONAL_INTAKE_NOTICE_RECOVERY_ENABLED === 'true'
    ? operationalCustomerIntakeNoticeSettings(env) : null;
}

export const CUSTOMER_INTAKE_NOTICE_RECOVERY_GRACE_MS = 120_000;
const savedIntakeClock = z.object({ workflow: z.object({ events: z.array(z.object({
  state: z.string(), actor: z.string(), at: z.iso.datetime({ offset: true }),
})).min(1) }) });

export function customerIntakeNoticeRecoveryGraceElapsed(savedContext: unknown, now = Date.now()) {
  const saved = savedIntakeClock.safeParse(savedContext);
  if (!saved.success || !Number.isFinite(now)) return false;
  const first = saved.data.workflow.events[0];
  return first.state === 'received' && first.actor === 'intake'
    && now - Date.parse(first.at) >= CUSTOMER_INTAKE_NOTICE_RECOVERY_GRACE_MS;
}
