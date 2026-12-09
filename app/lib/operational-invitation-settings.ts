import 'server-only';
import { z } from 'zod';
import { operationalVisitAccessSettings } from '@/lib/operational-visit-access';

export function operationalInvitationDeliverySettings(env = process.env) {
  if (env.CALMER_OPERATIONAL_VISIT_INVITATION_ENABLED !== 'true'
    || env.CALMER_OPERATIONAL_VISIT_INVITATION_DELIVERY_ENABLED !== 'true'
    || env.SKIP_EMAILS !== 'false' || env.TRANSACTIONAL_RESEND_PROVIDER !== 'live'
    || env.OFFLINE_ASSEMBLY_PROOF === 'true' || !env.RESEND_API_KEY?.trim()
    || !z.email().safeParse(env.RESEND_FROM_EMAIL).success) return null;
  return operationalVisitAccessSettings(env);
}
