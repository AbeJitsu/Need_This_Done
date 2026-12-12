import 'server-only';
import { z } from 'zod';
import { operationalVisitMode } from '@/lib/operational-visit-access';
import { requestedVisitHelpers } from '@/lib/visit-helper-preference';

export function isOperationalVisitHelperPreferenceEnabled(env = process.env) {
  return env.CALMER_OPERATIONAL_VISIT_HELPER_PREFERENCE_ENABLED === 'true';
}

const ownerPreference = z.object({
  requestMode: z.literal(operationalVisitMode),
  providerPreference: z.object({ version: z.literal(1), helper: z.enum(requestedVisitHelpers) }).strict(),
});

export function readOperationalVisitHelperPreference(context: unknown) {
  if (!isOperationalVisitHelperPreferenceEnabled()) return null;
  const parsed = ownerPreference.safeParse(context);
  return parsed.success ? parsed.data.providerPreference.helper : null;
}
