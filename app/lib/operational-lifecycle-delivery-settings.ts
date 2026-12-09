import 'server-only';
import { z } from 'zod';
import { operationalVisitBookingSettings } from '@/lib/operational-visit-booking';
import { operationalVisitAccessSettings } from '@/lib/operational-visit-access';

export function operationalLifecycleDeliverySettings(env = process.env) {
  if (env.CALMER_OPERATIONAL_VISIT_LIFECYCLE_DELIVERY_ENABLED !== 'true'
    || env.SKIP_EMAILS !== 'false' || env.TRANSACTIONAL_RESEND_PROVIDER !== 'live'
    || env.OFFLINE_ASSEMBLY_PROOF === 'true' || !env.RESEND_API_KEY?.trim()
    || !z.email().safeParse(env.RESEND_FROM_EMAIL).success) return null;
  return operationalVisitAccessSettings(env);
}

export function arrivalLifecyclePortalEnabled(env = process.env) {
  return env.CALMER_OPERATIONAL_VISIT_ARRIVAL_STATUS_ENABLED === 'true' && Boolean(operationalVisitBookingSettings(env));
}
