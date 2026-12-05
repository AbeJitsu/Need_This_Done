import { pathToFileURL } from 'node:url';

// This is a settings check only. It does not load secrets, contact a service,
// approve a deployment, or set the application's request-only switch.
const projectRef = /^[a-z0-9]{20}$/;
const previewHost = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.vercel\.app$/;
const providerSettings = [
  'TRANSACTIONAL_RESEND_PROVIDER', 'PROSPECTING_RESEND_PROVIDER',
  'STRIPE_INVOICE_PROVIDER', 'CALENDAR_PROVIDER',
];
const disallowedSecrets = [
  'RESEND_API_KEY', 'PROSPECTING_RESEND_API_KEY', 'STRIPE_SECRET_KEY',
  'STRIPE_WEBHOOK_SECRET', 'NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY', 'GOOGLE_CLIENT_SECRET',
];
const disabledTestFlags = [
  'VISIT_REQUEST_TEST_MODE', 'VISIT_REQUEST_ONLY_REHEARSAL',
  'VISIT_BILLING_CONSENT_TEST_MODE', 'VISIT_METERED_CONSENT_TEST_MODE',
];

export function requestOnlyStagingConfigIssues(env) {
  const issues = new Set();
  const staging = env.CALMER_STAGING_SUPABASE_REF ?? '';
  const production = env.CALMER_PRODUCTION_SUPABASE_REF ?? '';
  const host = env.VERCEL_URL ?? '';

  if (env.VERCEL_ENV !== 'preview') issues.add('VERCEL_ENV');
  if (!previewHost.test(host)) issues.add('VERCEL_URL');
  if (!previewHost.test(host) || env.NEXT_PUBLIC_SITE_URL !== 'https://' + host) issues.add('NEXT_PUBLIC_SITE_URL');
  if (!projectRef.test(staging) || staging === production) issues.add('CALMER_STAGING_SUPABASE_REF');
  if (!projectRef.test(production) || staging === production) issues.add('CALMER_PRODUCTION_SUPABASE_REF');
  if (!projectRef.test(staging) || staging === production
    || env.NEXT_PUBLIC_SUPABASE_URL !== 'https://' + staging + '.supabase.co') issues.add('NEXT_PUBLIC_SUPABASE_URL');

  for (const key of providerSettings) if (env[key] !== 'disabled') issues.add(key);
  if (env.SKIP_EMAILS !== 'true') issues.add('SKIP_EMAILS');
  for (const key of disallowedSecrets) if (env[key]?.trim()) issues.add(key);
  for (const key of disabledTestFlags) if (env[key] && env[key] !== 'false') issues.add(key);
  return [...issues];
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const issues = requestOnlyStagingConfigIssues(process.env);
  if (issues.length) {
    console.error('Request-only staging configuration failed: ' + issues.join(', '));
    process.exitCode = 1;
  } else {
    console.log('Request-only staging configuration passed. No services were contacted. Preview access, project identity and any write still require separate verification and approval.');
  }
}
