// This is a settings check only. It does not load secrets, contact a service,
// approve a deployment, or set the application's request-only switch.
export const APPROVED_CLOUD_SUPABASE_URL = 'https://oxhjtmozsdstbokwtnwa.supabase.co';
const commitSha = /^[a-f0-9]{40}$/;
const pilotBranch = /^feature\/[a-z0-9][a-z0-9-]{1,80}$/;
const projectRef = /^[a-z0-9]{20}$/;
const uuidV4 = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const previewHost = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.vercel\.app$/;
const providerSettings = [
  'TRANSACTIONAL_RESEND_PROVIDER', 'PROSPECTING_RESEND_PROVIDER',
  'STRIPE_INVOICE_PROVIDER', 'CALENDAR_PROVIDER',
];
const disallowedSecrets = [
  'RESEND_API_KEY', 'PROSPECTING_RESEND_API_KEY', 'STRIPE_SECRET_KEY',
  'STRIPE_WEBHOOK_SECRET', 'VISIT_STRIPE_SANDBOX_SECRET_KEY', 'REDIS_URL', 'NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY', 'GOOGLE_CLIENT_SECRET',
];
const disabledTestFlags = [
  'VISIT_REQUEST_TEST_MODE', 'VISIT_REQUEST_ONLY_REHEARSAL',
  'VISIT_BILLING_CONSENT_TEST_MODE', 'VISIT_METERED_CONSENT_TEST_MODE',
];

/** @param {Record<string, string | undefined>} env */
export function requestOnlyStagingConfigIssues(env) {
  /** @type {Set<string>} */
  const issues = new Set();
  const staging = env.CALMER_STAGING_SUPABASE_REF ?? '';
  const production = env.CALMER_PRODUCTION_SUPABASE_REF ?? '';
  const host = env.VERCEL_BRANCH_URL ?? '';
  const branch = env.CALMER_STAGING_GIT_REF ?? '';
  const approvedSha = env.CALMER_STAGING_GIT_SHA ?? '';

  if (env.VERCEL_ENV !== 'preview') issues.add('VERCEL_ENV');
  if (!previewHost.test(env.VERCEL_URL ?? '')) issues.add('VERCEL_URL');
  if (!previewHost.test(host) || !host.includes('-git-') || host === env.VERCEL_PROJECT_PRODUCTION_URL) {
    issues.add('VERCEL_BRANCH_URL');
  }
  if (!previewHost.test(host) || env.NEXT_PUBLIC_SITE_URL !== 'https://' + host) issues.add('NEXT_PUBLIC_SITE_URL');
  if (!pilotBranch.test(branch)) issues.add('CALMER_STAGING_GIT_REF');
  if (!branch || env.VERCEL_GIT_COMMIT_REF !== branch) issues.add('VERCEL_GIT_COMMIT_REF');
  if (!commitSha.test(approvedSha)) issues.add('CALMER_STAGING_GIT_SHA');
  if (!approvedSha || env.VERCEL_GIT_COMMIT_SHA !== approvedSha) issues.add('VERCEL_GIT_COMMIT_SHA');
  if (!projectRef.test(staging) || staging === production) issues.add('CALMER_STAGING_SUPABASE_REF');
  if (!projectRef.test(production) || staging === production) issues.add('CALMER_PRODUCTION_SUPABASE_REF');
  if (!projectRef.test(staging) || staging === production
    || env.NEXT_PUBLIC_SUPABASE_URL !== 'https://' + staging + '.supabase.co') issues.add('NEXT_PUBLIC_SUPABASE_URL');

  if (env.NEXT_PUBLIC_SUPABASE_URL === APPROVED_CLOUD_SUPABASE_URL) issues.add('NEXT_PUBLIC_SUPABASE_URL');

  for (const key of disabledRehearsalProviderIssues(env)) issues.add(key);
  return [...issues];
}

// Shared fail-closed provider checks for offline rehearsal configuration review.
/** @param {Record<string, string | undefined>} env */
export function disabledRehearsalProviderIssues(env) {
  /** @type {Set<string>} */
  const issues = new Set();
  for (const key of providerSettings) if (env[key] !== 'disabled') issues.add(key);
  if (env.SKIP_EMAILS !== 'true') issues.add('SKIP_EMAILS');
  if (env.SKIP_CACHE !== 'true') issues.add('SKIP_CACHE');
  for (const key of disallowedSecrets) if (env[key]?.trim()) issues.add(key);
  for (const key of disabledTestFlags) if (env[key] && env[key] !== 'false') issues.add(key);
  return [...issues];
}

// A single preselected fixture ID makes repeat runs idempotent. Scoping the
// write to a preselected user does not replace the app's admin role check.
/** @param {Record<string, string | undefined>} env */
export function requestOnlyStagingFixture(env) {
  const ownerId = env.CALMER_STAGING_OWNER_ID ?? '';
  const requestId = env.CALMER_STAGING_REQUEST_ID ?? '';
  if (env.ENV_TARGET !== 'staging' || env.CALMER_REQUEST_ONLY_STAGING !== 'true'
    || requestOnlyStagingConfigIssues(env).length !== 0
    || !uuidV4.test(ownerId) || !uuidV4.test(requestId) || ownerId === requestId) return null;
  return { ownerId, requestId };
}

// This proves only the configuration and same-origin request envelope. It is
// not a permission check, cannot prove Vercel protection and opens no routes.
// A future caller must independently verify the owner's authenticated session.
/**
 * @param {Record<string, string | undefined>} env
 * @param {Request} request
 */
export function matchesRequestOnlyStagingPost(env, request) {
  if (!requestOnlyStagingFixture(env) || request.method !== 'POST') return false;
  const expectedOrigin = env.NEXT_PUBLIC_SITE_URL;
  return new URL(request.url).origin === expectedOrigin && request.headers.get('origin') === expectedOrigin;
}

/**
 * Same-origin browser GETs normally omit Origin. Do not accept a conflicting
 * Origin or a browser request explicitly marked as cross-origin.
 * @param {Record<string, string | undefined>} env
 * @param {Request} request
 */
export function matchesRequestOnlyStagingRead(env, request) {
  if (!requestOnlyStagingFixture(env) || request.method !== 'GET') return false;
  const origin = request.headers.get('origin');
  const fetchSite = request.headers.get('sec-fetch-site');
  const expectedOrigin = env.NEXT_PUBLIC_SITE_URL;
  return new URL(request.url).origin === expectedOrigin
    && (origin === null || origin === expectedOrigin)
    && (fetchSite === null || fetchSite === 'same-origin' || fetchSite === 'none');
}
