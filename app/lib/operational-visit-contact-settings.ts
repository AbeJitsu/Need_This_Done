import 'server-only';

// This is additive to the ordinary intake/access gates, not a way to open intake.
export function isOperationalVisitContactEnabled(env = process.env): boolean {
  return env.CALMER_OPERATIONAL_VISIT_CONTACT_ENABLED === 'true';
}

export { operationalVisitTextConsentVersion } from '@/lib/visit-request';
