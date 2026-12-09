import 'server-only';

import { z } from 'zod';
import { APPROVED_CLOUD_SUPABASE_URL } from './request-only-staging-profile.mjs';

// Use the existing site/project configuration; the owner pin scopes the
// private inbox and does not give an account any new privileges.
export function visitRequestPilotSettings(env = process.env) {
  if (env.ENV_TARGET !== 'cloud' || env.VERCEL_ENV !== 'production'
    || env.NEXT_PUBLIC_SUPABASE_URL !== APPROVED_CLOUD_SUPABASE_URL) return null;
  const owner = z.uuid().safeParse(env.CALMER_REQUEST_PILOT_OWNER_ID);
  if (!owner.success) return null;
  try {
    const url = new URL(env.NEXT_PUBLIC_SITE_URL ?? '');
    if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) return null;
    return { origin: url.origin, ownerId: owner.data };
  } catch { return null; }
}

export function visitRequestPilotOpen(env = process.env) {
  return env.CALMER_REQUEST_PILOT_ENABLED === 'true' && env.SKIP_CACHE !== 'true' && Boolean(env.REDIS_URL)
    && Boolean(visitRequestPilotSettings(env));
}

export function operationalVisitIntakeSettings(env = process.env) {
  if (env.CALMER_OPERATIONAL_VISIT_INTAKE_ENABLED !== 'true' || env.SKIP_CACHE === 'true' || !env.REDIS_URL) return null;
  return visitRequestPilotSettings(env);
}

export function matchesVisitRequestPilotOrigin(request: Request, origin: string, method: 'POST' | 'PATCH' = 'POST') {
  const url = new URL(request.url);
  const source = request.headers.get('sec-fetch-site');
  return request.method === method && url.origin === origin && !url.search
    && request.headers.get('origin') === origin && (source === null || source === 'same-origin');
}

// No geolocation or address lookup: the owner supplies an explicit list of
// ZIP codes they serve. Blank configuration leaves manual review available,
// while malformed configuration is never interpreted as an open service area.
export function pilotServiceAreaDecision(zip: string, env = process.env): 'eligible' | 'outside' | 'manual_review' | 'unavailable' {
  const configured = env.CALMER_SERVICE_ZIPS?.trim();
  if (!configured) return 'manual_review';
  const values = configured.split(',').map(value => value.trim());
  if (values.some(value => !/^\d{5}$/.test(value))) return 'unavailable';
  return values.includes(zip) ? 'eligible' : 'outside';
}
