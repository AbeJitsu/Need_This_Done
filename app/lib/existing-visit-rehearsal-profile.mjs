// Offline configuration review only. No route or live feature consumes this module.
import {
  APPROVED_CLOUD_SUPABASE_URL,
  disabledRehearsalProviderIssues,
} from './request-only-staging-profile.mjs';

const uuidV4 = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const previewHost = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.vercel\.app$/;
const sha = /^[a-f0-9]{40}$/;
const branch = 'feature/calmer-home-services-2026-12-04';

/** @param {Record<string, string | undefined>} env */
export function existingVisitRehearsalConfigIssues(env) {
  const issues = new Set(disabledRehearsalProviderIssues(env));
  const candidate = env.CALMER_EXISTING_REHEARSAL_GIT_SHA ?? '';
  const host = env.CALMER_EXISTING_REHEARSAL_PREVIEW_HOST ?? '';
  const owner = env.CALMER_EXISTING_REHEARSAL_OWNER_ID ?? '';
  const visit = env.CALMER_EXISTING_REHEARSAL_VISIT_ID ?? '';
  const customer = env.CALMER_EXISTING_REHEARSAL_CUSTOMER_ID ?? '';

  if (env.VERCEL_ENV !== 'preview') issues.add('VERCEL_ENV');
  if (env.VERCEL_GIT_COMMIT_REF !== branch) issues.add('VERCEL_GIT_COMMIT_REF');
  if (!sha.test(candidate) || env.VERCEL_GIT_COMMIT_SHA !== candidate) issues.add('CALMER_EXISTING_REHEARSAL_GIT_SHA');
  // Pin the immutable deployment host, not the moving branch alias.
  if (!previewHost.test(host) || host === env.VERCEL_BRANCH_URL || host === env.VERCEL_PROJECT_PRODUCTION_URL
    || env.VERCEL_URL !== host || env.NEXT_PUBLIC_SITE_URL !== 'https://' + host) {
    issues.add('CALMER_EXISTING_REHEARSAL_PREVIEW_HOST');
  }
  if (env.NEXT_PUBLIC_SUPABASE_URL !== APPROVED_CLOUD_SUPABASE_URL) issues.add('NEXT_PUBLIC_SUPABASE_URL');
  if (!uuidV4.test(owner)) issues.add('CALMER_EXISTING_REHEARSAL_OWNER_ID');
  if (!uuidV4.test(visit) || owner === visit) issues.add('CALMER_EXISTING_REHEARSAL_VISIT_ID');
  if (!uuidV4.test(customer) || customer === owner || customer === visit) {
    issues.add('CALMER_EXISTING_REHEARSAL_CUSTOMER_ID');
  }
  if (env.CALMER_REQUEST_ONLY_STAGING && env.CALMER_REQUEST_ONLY_STAGING !== 'false') {
    issues.add('CALMER_REQUEST_ONLY_STAGING');
  }
  for (const key of ['VISIT_STRIPE_SANDBOX_MODE', 'VISIT_STRIPE_SANDBOX_SETTLEMENT_MODE']) {
    if (env[key] && env[key] !== 'disabled') issues.add(key);
  }
  return [...issues];
}
