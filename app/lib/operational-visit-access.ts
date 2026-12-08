import 'server-only';
import { z } from 'zod';
import { visitRequestPilotSettings } from '@/lib/visit-request-pilot';

// Distinct from request-only and disposable rows. No existing writer assigns
// this marker; ordinary invitation issuance is a separate rollout decision.
export const operationalVisitMode = 'operational_visit_v1';

export function operationalVisitAccessSettings(env = process.env) {
  if (env.CALMER_OPERATIONAL_VISIT_ACCESS_ENABLED !== 'true' || env.SKIP_CACHE === 'true' || !env.REDIS_URL) return null;
  return visitRequestPilotSettings(env);
}

export function verifiedOperationalVisitEmail(user: { email?: string; email_confirmed_at?: string; is_anonymous?: boolean }) {
  if (user.is_anonymous || !user.email_confirmed_at) return null;
  const email = z.email().safeParse(user.email?.trim().toLowerCase());
  return email.success && !email.data.endsWith('.invalid') ? email.data : null;
}
